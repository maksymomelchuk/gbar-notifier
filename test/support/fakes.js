const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const ece = require(require.resolve('http_ece', { paths: [require.resolve('web-push')] }));

const SALARY_MONTHS = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * Stands in for pro.gbar.com.ua. `days` holds the bookings, `logins` counts what the account owner
 * would be told. `asked` and `detailsAsked` hold what was read, `unexpected` everything else.
 * A booking with `done` is marked as a finished visit.
 * `page(date)` and `details(id)` may return 500, 'drip' for an answer that never ends, 'login', or changed parts:
 * { text, title, end } of a page, or the whole JSON of the details.
 * `salary` holds the rows of the "Зарплата" page, `salaryAsked` the dates it was read for, and
 * `salaryPage()` may return the same special answers, or { total, paid, balance } to replace GBar's own sums.
 */
async function fakeGBar() {
  const gbar = { days: {}, logins: 0, password: 'right', sessions: new Set(['good']), page: undefined, asked: [], details: undefined, detailsAsked: [], unexpected: [], salary: [], salaryPage: undefined, balanceBefore: 0, salaryAsked: [], title: 'Записи до мене  - Test Studio' };

  const table = date => `<table><thead><tr><th>ID</th><th>Дата час</th><th>Клієнт</th><th></th><th></th></tr></thead><tbody>${
    (gbar.days[date] ?? []).map((b, i) => `<tr class="${b.done ? 'visit-completed' : '0'} sub-account-${i % 2}" id="issue-${b.id}"><td><a class="indicate" data-issue-id="${b.id}" href="#">${b.id}</a></td>
      <td>${date} <br> ${b.time}</td><td>${b.client}</td><td><button>Змінити</button></td><td><button>Скасувати</button></td></tr>`).join('')
  }</tbody></table>`;

  // What a tap on a booking number loads.
  const details = id => {
    const { client, service } = Object.values(gbar.days).flat().find(b => b.id === id) ?? {};
    const rows = (service?.split(', ') ?? []).map((name, i) => `<tr><td>${70 + i}</td><td> ${name}\n</td><td>1</td><td>40.00</td><td></td></tr>`);
    return { success: true, data: `<h4>${client}</h4><form action="/issue/cancel/${id}" method="post"><button>Скасувати</button></form>
      <table class="table"><tr><th>ID</th><th>Назва</th></tr><tr><td>5</td><td>Ціна 900 грн</td></tr></table>
      <table class="table table-master-issue"><thead><tr><th>ID</th><th>Назва</th><th>Кількість</th><th>хв</th><th></th></tr></thead>
      <tbody>${rows.join('')}<tr><td></td><td>Сумарна тривалість</td><td></td><td>80.00</td><td></td></tr></tbody></table>` };
  };

  // { date, service, category, pay, quantity } is a service; `product`, `payout` and
  // `label` with `rowClass` make the other kinds of rows. `when` replaces the date.
  const salary = (from, to, { total, paid, balance } = {}) => {
    const shown = gbar.salary.filter(row => row.date >= from && row.date <= to);
    const sum = kind => shown.filter(kind).reduce((all, row) => all + row.pay, 0);
    // Everything up to the end, whatever the beginning is.
    const left = gbar.salary.filter(row => row.date <= to).reduce((all, row) => all + (row.payout ? -row.pay : row.pay), 0);
    const rows = shown.map(({ date, service, category = 'Макіяж', pay, quantity = 1, product, payout, label, rowClass, when }, i) => {
      const [year, month, day] = date.split('-');
      const named = `${Number(day)} ${SALARY_MONTHS[month - 1]} ${year} 13:30`;
      const [kind, shownDate, name] = label ? [rowClass, named, `<div>${label}</div><div>PID: 78</div>`]
        : product ? ['worker-balance-salaryroll', named, `<div>Процент от продаж</div><div>${product} []</div>`]
        : payout ? ['worker-balance-salary-paid', named, '<div>Выплата</div><div>PID: 77</div>']
          : [rowClass, `<span class="salary_date_accrued">${day}.${month}.${year} 13:30:00</span>`, `<div class="service_name">${service}\n <span>${category}</span></div>`];
      return `<tr${kind ? ` class="${kind}"` : ''}><td>${9000 + i}</td><td>${when ?? shownDate}</td><td><span class="salary_value">${pay}</span></td>
        <td>${quantity}</td><td>${name}</td><td>Клієнтка Таємна</td><td>Test Studio</td><td>${pay * 2} (50%)</td></tr>`;
    });
    return { success: true, data: `<table class="table table-stripped"><tr><th>Дата</th><th>Години</th></tr><tr><td>${to}</td><td>8</td></tr></table>
      <table class="table table-stripped"><thead><tr>${['ID', 'Дата', 'Заробітна плата', 'Кільк.', 'Назва', 'Клієнт', 'G.Bar', 'Сума'].map(t => `<th>${t}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody></table>
      <div>Нараховано <b class="salary-amount-assessment">${total ?? sum(row => !row.payout)}</b></div>
      <div>Виплачено <b class="salary-amount-paid">${paid ?? sum(row => row.payout)}</b></div>
      <div class="salary-amount-saldo">Залишок <span class="salary-common-value">${balance ?? gbar.balanceBefore + left}</span> грн</div>` };
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://gbar');
    const html = (text, title = 'GBar', end = '</body></html>') => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(`<!doctype html><html><head><title>${title}</title></head><body>${text}${end}`);

    if (url.pathname === '/login') {
      const form = '<form method="post" action="/login"><input name="login"><input name="password"><input type="submit" value="Увійти"></form>';
      if (req.method !== 'POST') return html(form);
      gbar.logins++;
      const password = new URLSearchParams((await body(req)).toString()).get('password');
      if (password !== gbar.password) return html(form);
      const session = `s${gbar.logins}`;
      gbar.sessions.add(session);
      return res.writeHead(302, { Location: '/issue/master', 'Set-Cookie': `gbar_session=${session}` }).end();
    }
    const detailsId = url.pathname.match(/^\/issue\/details\/(\d+)$/)?.[1];
    const isSalary = url.pathname === '/worker-schedule-salary';
    const isPart = detailsId || isSalary;
    const known = isPart ? req.headers['x-requested-with'] === 'XMLHttpRequest' : url.pathname === '/issue/master';
    if (!known || req.method !== 'GET') {
      gbar.unexpected.push(`${req.method} ${req.url}`);
      return res.writeHead(404).end();
    }
    if (detailsId) gbar.detailsAsked.push(detailsId);
    const [from, to] = ['start', 'end'].map(end => url.searchParams.get(`worker_salary_date_${end}`));
    if (isSalary) gbar.salaryAsked.push(`${from} ${to}`);

    const session = req.headers.cookie?.match(/gbar_session=(\w+)/)?.[1];
    // A session that looks fine in the login browser and is refused afterwards.
    const refused = gbar.uselessSessions && !req.headers['sec-fetch-mode'];
    if (refused || !gbar.sessions.has(session)) return res.writeHead(302, { Location: '/login' }).end();
    const date = url.searchParams.get('date');
    if (date && !isSalary) gbar.asked.push(date);
    const custom = isSalary ? gbar.salaryPage?.(from, to) : detailsId ? gbar.details?.(detailsId) : gbar.page?.(date);
    if (custom === 500) return res.writeHead(500).end();
    if (custom === 'login') return res.writeHead(302, { Location: '/login' }).end();
    if (custom === 'drip') {
      const timer = setInterval(() => res.write(' '), 100);
      return res.on('close', () => clearInterval(timer));
    }
    const part = isSalary && (!custom || ['total', 'paid', 'balance'].some(name => custom[name] !== undefined)) ? salary(from, to, custom) : custom ?? (detailsId && details(detailsId));
    if (isPart) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(part));
    const { text = table(date), title = gbar.title, end } = custom ?? {};
    html(text, title, end);
  });
  gbar.url = `http://127.0.0.1:${await listen(server)}`;
  gbar.close = () => server.closeAllConnections() ?? server.close();
  return gbar;
}

async function fakeTelegram() {
  const telegram = { messages: [], down: false, hangs: false };
  const server = http.createServer(async (req, res) => {
    if (telegram.hangs) return;
    if (telegram.down) return res.writeHead(500).end('{}');
    if (req.url.endsWith('/sendMessage')) telegram.messages.push(JSON.parse((await body(req)).toString()));
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true,"result":{"username":"fake"}}');
  });
  telegram.url = `http://127.0.0.1:${await listen(server)}`;
  telegram.to = chat => telegram.messages.filter(m => m.chat_id === chat).map(m => m.text);
  telegram.close = () => server.closeAllConnections() ?? server.close();
  return telegram;
}

/** Stands in for Apple's push service and for the phone that decrypts the message. */
async function fakePush() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-cert-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map(name => path.join(dir, name));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });

  const push = { received: [], status: 201, attempts: 0, certificate: cert };
  const phones = new Map();
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
    const data = await body(req);
    push.attempts++;
    if (push.status !== 201) return res.writeHead(push.status).end();
    const { ecdh, auth } = phones.get(req.url);
    const text = ece.decrypt(data, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') });
    const message = JSON.parse(text.toString());
    push.received.push({ ...message, phone: req.url });
    push.onMessage?.(message);
    res.writeHead(201).end();
  });
  const port = await listen(server);
  push.subscribe = () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    const url = `/${crypto.randomUUID()}`;
    phones.set(url, { ecdh, auth });
    return {
      endpoint: `https://localhost:${port}${url}`,
      keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') },
    };
  };
  push.close = () => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true });
  };
  return push;
}

module.exports = { fakeGBar, fakeTelegram, fakePush, listen };
