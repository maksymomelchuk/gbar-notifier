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
 * would be told. `page(date)` may return 500, 'drip' for an answer that never ends, or { text, title, end } to change parts of a page.
 */
async function fakeGBar() {
  const gbar = { days: {}, logins: 0, password: 'right', sessions: new Set(['good']), page: undefined, asked: [], title: 'Записи до мене  - Test Studio' };

  const table = date => `<table><thead><tr><th>№</th><th>Дата</th><th>Клієнт</th><th>Послуги</th></tr></thead><tbody>${
    (gbar.days[date] ?? []).map(b => `<tr><td><a href="/issue/${b.id}">${b.id}</a></td>
      <td>${date} <br> ${b.time}</td><td>${b.client}</td><td>${b.service ?? ''}</td></tr>`).join('')
  }</tbody></table>`;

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
    if (url.pathname !== '/issue/master') return res.writeHead(404).end();

    const session = req.headers.cookie?.match(/gbar_session=(\w+)/)?.[1];
    // A session that looks fine in the login browser and is refused afterwards.
    const refused = gbar.uselessSessions && !req.headers['sec-fetch-mode'];
    if (refused || !gbar.sessions.has(session)) return res.writeHead(302, { Location: '/login' }).end();
    const date = url.searchParams.get('date');
    if (date) gbar.asked.push(date);
    const custom = gbar.page?.(date);
    if (custom === 500) return res.writeHead(500).end();
    if (custom === 'drip') {
      const timer = setInterval(() => res.write(' '), 100);
      return res.on('close', () => clearInterval(timer));
    }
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
