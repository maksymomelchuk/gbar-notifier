const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { fakeGBar, fakeTelegram, fakePush, listen } = require('./fakes');

const ROOT = path.join(__dirname, '..', '..');
const PRELOAD = path.join(__dirname, 'preload.js');
const CHROME = process.env.PUPPETEER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, what, timeout = 25_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${typeof what === 'function' ? what() : what}`);
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}

/**
 * A copy of the built project in its own folder, with its own data/ and no .env, plus the
 * fakes. Runs the real notifier and the real app as separate processes, as pm2 does.
 */
async function createBox({ now, signedIn = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbar-box-'));
  for (const name of ['dist', 'public', 'widget']) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  const data = name => path.join(dir, 'data', name);
  fs.mkdirSync(data(''));
  if (signedIn) fs.writeFileSync(data('session.json'), '{"cookieString":"gbar_session=good"}');

  const [gbar, telegram, push] = await Promise.all([fakeGBar(), fakeTelegram(), fakePush()]);
  const children = new Set();
  let clock = now;

  function run(script, env = {}) {
    const child = spawn(process.execPath, ['--require', PRELOAD, path.join(dir, 'dist', script)], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'UTC',
        FAKE_NOW: clock, FAKE_TELEGRAM: telegram.url, NODE_EXTRA_CA_CERTS: push.certificate,
        GBAR_BASE_URL: gbar.url, GBAR_LOGIN: 'login', GBAR_PASSWORD: 'right', PUPPETEER_EXECUTABLE_PATH: CHROME,
        TELEGRAM_BOT_TOKEN: 'token', TELEGRAM_CHAT_ID: 'hers', TEST_TELEGRAM_CHAT_ID: 'maksym',
        ...env,
      },
    });
    children.add(child);
    child.log = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (child.log += chunk));
    child.stop = () => new Promise(resolve => {
      children.delete(child);
      if (child.exitCode !== null || child.signalCode) return resolve();
      child.once('exit', resolve);
      child.kill('SIGKILL');
    });
    return child;
  }

  const box = {
    dir, data, gbar, telegram, push, run,
    require: file => require(path.join(dir, 'dist', file)),
    readData: name => JSON.parse(fs.readFileSync(data(name), 'utf-8')),

    setClock(iso) {
      clock = iso;
      for (const child of children) child.send({ now: iso });
    },

    async startNotifier(env) {
      const child = run('index.js', env);
      await until(() => child.log.includes('Notifier is running'), () => `the notifier to start:\n${child.log}`);
      return child;
    },

    /** Moves the clock to just before a polling minute and waits until that check is done. */
    async poll(child, iso, done = /No changes detected|Found \d+|Error:|Login backoff/) {
      const from = child.log.length;
      box.setClock(new Date(Date.parse(iso) - 1200).toISOString());
      await until(() => done.test(child.log.slice(from)), () => `a poll at ${iso}:\n${child.log.slice(from)}`);
      await sleep(400);
      return child.log.slice(from);
    },

    /** One tick of the notifier's clock, without waiting for the real one. Resolves when everything it started is done.
     *  Without a time it only waits until the notifier has nothing left to do. */
    async tick(child, iso) {
      if (iso) clock = iso;
      const done = new Promise(resolve => child.once('message', resolve));
      child.send({ settle: true, tick: iso });
      let timer;
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`The tick at ${iso} never ended:\n${child.log.slice(-2000)}`)), 20_000);
      });
      await Promise.race([done, limit]).finally(() => clearTimeout(timer));
    },

    async startApp(env) {
      const port = env?.APP_PORT ?? await freePort();
      const child = run('app/index.js', { APP_PORT: String(port), ...env });
      await until(() => child.log.includes('Schedule app:'), () => `the app to start:\n${child.log}`);
      child.url = `http://127.0.0.1:${port}`;
      return child;
    },

    phones: (...args) => execFileSync(process.execPath, [path.join(dir, 'dist/app/phones.js'), ...args], { encoding: 'utf-8' }),

    addPhone(name) {
      return box.phones('add', name).match(/: (\S+)/)[1];
    },

    async close() {
      await Promise.all([...children].map(child => child.stop()));
      for (const fake of [gbar, telegram, push]) fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return box;
}

/** A phone as the server sees it: remembers its cookie. */
function createPhone(app, address = '10.0.0.1') {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(app.url + path, {
      method,
      headers: { cookie, 'cf-connecting-ip': address, ...headers },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, set, cacheControl: res.headers.get('cache-control'), text, json: text.startsWith('{') ? JSON.parse(text) : undefined };
  };
  return {
    get: (path, headers) => call('GET', path, undefined, headers),
    post: (path, body, headers) => call('POST', path, body, headers),
    signIn: password => call('POST', '/api/sign-in', { password }),
  };
}

async function signedInPhone(box, app, name = 'iPhone', address) {
  const phone = createPhone(app, address);
  assert.equal((await phone.signIn(box.addPhone(name))).status, 200);
  return phone;
}

module.exports = { CHROME, createBox, createPhone, signedInPhone, until, sleep };
