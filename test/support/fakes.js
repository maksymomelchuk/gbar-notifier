const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const ece = require(require.resolve('http_ece', { paths: [require.resolve('web-push')] }));

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * Stands in for pro.gbar.com.ua. `days` holds the bookings, `logins` counts what the account owner
 * would be told. `asked` and `detailsAsked` hold what was read, `unexpected` everything else.
 * `page(date)` and `details(id)` may return 500, 'drip' for an answer that never ends, 'login' (details only), or changed parts:
 * { text, title, end } of a page, or the whole JSON of the details.
 */
async function fakeGBar() {
  const gbar = { days: {}, logins: 0, password: 'right', sessions: new Set(['good']), page: undefined, asked: [], details: undefined, detailsAsked: [], unexpected: [], title: 'Записи до мене  - Test Studio' };

  const table = date => `<table><thead><tr><th>ID</th><th>Дата час</th><th>Клієнт</th><th></th><th></th></tr></thead><tbody>${
    (gbar.days[date] ?? []).map(b => `<tr><td><a class="indicate" data-issue-id="${b.id}" href="#">${b.id}</a></td>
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
  const drip = res => {
    const timer = setInterval(() => res.write(' '), 100);
    res.on('close', () => clearInterval(timer));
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
    const known = detailsId ? req.headers['x-requested-with'] === 'XMLHttpRequest' : url.pathname === '/issue/master';
    if (!known || req.method !== 'GET') {
      gbar.unexpected.push(`${req.method} ${req.url}`);
      return res.writeHead(404).end();
    }
    if (detailsId) gbar.detailsAsked.push(detailsId);

    const session = req.headers.cookie?.match(/gbar_session=(\w+)/)?.[1];
    // A session that looks fine in the login browser and is refused afterwards.
    const refused = gbar.uselessSessions && !req.headers['sec-fetch-mode'];
    if (refused || !gbar.sessions.has(session)) return res.writeHead(302, { Location: '/login' }).end();
    if (detailsId) {
      const custom = gbar.details?.(detailsId);
      if (custom === 500) return res.writeHead(500).end();
      if (custom === 'drip') return drip(res);
      if (custom === 'login') return res.writeHead(302, { Location: '/login' }).end();
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(custom ?? details(detailsId)));
    }
    const date = url.searchParams.get('date');
    if (date) gbar.asked.push(date);
    const custom = gbar.page?.(date);
    if (custom === 500) return res.writeHead(500).end();
    if (custom === 'drip') return drip(res);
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
