// Her tips: the real gbar-app process, and the phone's own module talking to it. The tips are nowhere else, so most of
// this is about not losing them.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createBox, createPhone, signedInPhone, sleep } = require('./support/box');

const NOW = '2026-12-25T10:00:00Z';
const FILE = 'tips.json';
const copyOf = date => `tips-copies/tips-${date}.json`;
const add = (id, pay = 100, date = '2026-12-25') => ({ id: `tip-${String(id).padStart(4, '0')}`, date, pay });

function check(name, run, now = NOW) {
  it(name, async () => {
    const box = await createBox({ now });
    box.at = async iso => {
      box.setClock(iso);
      await sleep(200);
    };
    /** The sums the server answers with, or its status. */
    box.pays = async (phone, month) => {
      const { status, json } = await phone.get(`/api/tips${month ? `?month=${month}` : ''}`);
      return status === 200 ? json.tips.map(tip => tip.pay) : status;
    };
    try {
      await run(box, await box.startApp());
    } finally {
      await box.close();
    }
  });
}

/** public/tips-store.js as it runs on this phone. `line.answers` false: the request arrives and its answer is lost. */
async function storeOn(phone) {
  const { createTips } = await import('../public/tips-store.js');
  const line = { up: true, answers: true };
  const store = createTips(async (method, url, body) => {
    if (!line.up) throw new Error('offline');
    const answer = method === 'GET' ? await phone.get(url) : await phone.post(url, body);
    await line.before?.();
    if (!line.answers) throw new Error('timeout');
    return answer;
  });
  return { store, line, pays: () => store.list().map(tip => tip.pay) };
}

describe('tips', { concurrency: 6 }, () => {
  check('add, fix, delete and take the deletion back, in a file for the owner only', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const read = await phone.get('/api/tips');
    assert.deepEqual([read.status, read.json, read.cacheControl], [200, { from: '2026-11-01', to: '2026-12-31', tips: [] }, 'no-store']);
    assert.ok(!fs.existsSync(box.data(FILE)));

    const one = add(1);
    assert.deepEqual((await phone.post('/api/tips', one)).json, { tip: one });
    assert.equal((await phone.post('/api/tips', add(2, 50, '2026-11-30'))).status, 200);
    assert.equal((await phone.post('/api/tips', add(3, 70, '2026-10-31'))).status, 200);
    assert.equal(fs.statSync(box.data(FILE)).mode & 0o777, 0o600);
    assert.equal(box.readData(FILE).tips[0].addedAt.slice(0, 16), '2026-12-25T10:00');
    assert.deepEqual([await box.pays(phone), await box.pays(phone, '2026-10'), await box.pays(phone, '2026-09')], [[100, 50], [70], []]);

    assert.deepEqual((await phone.post('/api/tips/fix', { id: one.id, pay: 130, was: 100 })).json.tip.pay, 130);
    assert.equal((await phone.post('/api/tips/fix', { id: one.id, pay: 130, was: 100 })).status, 200, 'the same again');
    for (const again of [1, 2]) assert.equal((await phone.post('/api/tips/delete', { id: one.id, was: 130 })).status, 200, `delete ${again}`);
    assert.deepEqual(await box.pays(phone), [50]);
    assert.equal((await phone.post('/api/tips/fix', { id: one.id, pay: 1, was: 130 })).status, 410);
    for (const again of [1, 2]) assert.equal((await phone.post('/api/tips/restore', { id: one.id })).status, 200, `restore ${again}`);
    assert.deepEqual(await box.pays(phone), [130, 50]);

    await app.stop();
    const next = await box.startApp({ APP_PORT: new URL(app.url).port });
    assert.deepEqual(await box.pays(phone), [130, 50]);
    assert.ok(!/130|100/.test((app.log + next.log).replace(/http\S+/g, '')), 'no sums in the log');
    assert.deepEqual(box.telegram.to('hers').concat(box.telegram.to('maksym')), []);
    assert.equal(box.push.received.length, 0);
  });

  check('the same id twice is one entry, and a late repeat brings no deleted one back', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const answers = await Promise.all([1, 2, 3, 4].map(() => phone.post('/api/tips', add(1))));
    assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200, 200]);
    assert.deepEqual(await box.pays(phone), [100]);
    const other = await phone.post('/api/tips', add(1, 200));
    assert.deepEqual([other.status, other.json.tip.pay], [409, 100]);
    const moved = await phone.post('/api/tips/fix', { id: add(1).id, pay: 100, was: 100, date: '2026-12-24' });
    assert.equal(moved.json.tip.date, '2026-12-24');
    assert.equal((await phone.post('/api/tips/fix', { id: add(1).id, pay: 100, was: 100, date: '2026-12-26' })).status, 400);
    await phone.post('/api/tips/delete', { id: add(1).id, was: 100 });
    assert.equal((await phone.post('/api/tips', add(1))).status, 410);
    assert.deepEqual(await box.pays(phone), []);
  });

  check('only whole hryvnias from 1 to 99 999, on a real day that has begun in Kyiv', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const status = async tip => (await phone.post('/api/tips', tip)).status;
    for (const pay of [0, -5, 1.5, 100_000, '100', null, undefined, NaN, [100], true]) {
      assert.equal(await status({ ...add(1), pay }), 400, `${pay}`);
      assert.equal((await phone.post('/api/tips/fix', { id: add(1).id, was: 100, pay })).status, 400, `fix ${pay}`);
    }
    for (const date of ['2026-02-29', '2026-13-01', '2026-12-32', '2026-12-26', '2027-01-01', '25.12.2026', '2026-12-25T10:00', '', undefined, 20261225]) {
      assert.equal(await status({ ...add(1), date }), 400, `${date}`);
    }
    for (const id of [undefined, '', 'short', 'x'.repeat(65), '../../app', 12345678]) assert.equal(await status({ ...add(1), id }), 400, `${id}`);
    for (const month of ['2026-13', '2026', '../x', '']) assert.equal((await phone.get(`/api/tips?month=${month}`)).status, 400, month);
    assert.ok(!fs.existsSync(box.data(FILE)));
    assert.equal(await status(add(1, 1)), 200);
    assert.equal(await status(add(2, 99_999, '2024-02-29')), 200);
    // 26 December in Kyiv, still the 25th in UTC.
    await box.at('2026-12-25T21:59:00Z');
    assert.equal(await status(add(3, 100, '2026-12-26')), 400);
    await box.at('2026-12-25T22:01:00Z');
    assert.equal(await status(add(3, 100, '2026-12-26')), 200);
  });

  check('nobody else can read or change them', async (box, app) => {
    const phone = await signedInPhone(box, app);
    await phone.post('/api/tips', add(1));
    const before = fs.readFileSync(box.data(FILE), 'utf-8');
    const changes = { '/api/tips': add(2), '/api/tips/fix': { id: add(1).id, pay: 5, was: 100 }, '/api/tips/delete': { id: add(1).id, was: 100 }, '/api/tips/restore': { id: add(1).id } };
    const stranger = createPhone(app);
    assert.equal((await stranger.get('/api/tips')).status, 401);
    for (const [url, body] of Object.entries(changes)) {
      assert.equal((await stranger.post(url, body)).status, 401, url);
      for (const origin of ['https://evil.example', 'null']) assert.equal((await phone.post(url, body, { origin })).status, 403, `${url} from ${origin}`);
      for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
        if (method === 'GET' && url === '/api/tips') continue;
        assert.equal((await fetch(app.url + url, { method })).status, 404, `${method} ${url}`);
      }
    }
    assert.equal(fs.readFileSync(box.data(FILE), 'utf-8'), before);
    assert.equal((await phone.post('/api/tips', add(2), { origin: app.url })).status, 200);
    await phone.post('/api/sign-out');
    assert.equal((await phone.post('/api/tips', add(3))).status, 401);
  });

  check('killed at any moment of writing: the old tips or the new ones, never a part', async (box, app) => {
    const phone = await signedInPhone(box, app);
    await phone.post('/api/tips', add(1));
    await phone.post('/api/tips', add(2, 50));
    const before = fs.readFileSync(box.data(FILE), 'utf-8');
    await app.stop();
    const die = moment => spawnSync(process.execPath, ['--require', path.join(__dirname, 'support/preload.js'), '-e', `
      const fs = require('fs');
      const { Tips } = require('./dist/app/tips');
      const die = () => process.kill(process.pid, 'SIGKILL');
      const { writeFileSync, renameSync } = fs;
      if (${JSON.stringify(moment)} === 'half') fs.writeFileSync = (file, text, how) => { writeFileSync(file, text.slice(0, text.length / 2), how); die(); };
      if (${JSON.stringify(moment)} === 'written') fs.renameSync = die;
      if (${JSON.stringify(moment)} === 'replaced') fs.renameSync = (...args) => { renameSync(...args); die(); };
      new Tips(() => {}).add(${JSON.stringify(add(3, 70, '2026-12-01'))});
    `], { cwd: box.dir, env: { PATH: process.env.PATH, FAKE_NOW: NOW } });
    // Today's copy is there already, so the first file written is the one with the tips.
    assert.ok(fs.existsSync(box.data(copyOf('2026-12-25'))));
    for (const moment of ['half', 'written']) {
      assert.equal(die(moment).signal, 'SIGKILL', moment);
      assert.equal(fs.readFileSync(box.data(FILE), 'utf-8'), before, moment);
      assert.ok(fs.existsSync(box.data(`${FILE}.tmp`)), moment);
    }
    assert.equal(die('replaced').signal, 'SIGKILL');
    assert.equal(box.readData(FILE).tips.length, 3);
    const again = await box.startApp({ APP_PORT: new URL(app.url).port });
    assert.equal((await phone.post('/api/tips', add(3, 70, '2026-12-01'))).status, 200, again.log);
    assert.deepEqual(await box.pays(phone), [100, 50, 70]);
  });

  check('"saved" is said only after writing', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const { store, pays } = await storeOn(phone);
    await store.read();
    await store.add(add(1));
    const before = fs.readFileSync(box.data(FILE), 'utf-8');
    fs.chmodSync(box.data(''), 0o500);
    try {
      assert.deepEqual(await store.add(add(2, 777)), { ok: false, reason: 'not-saved' });
      assert.deepEqual(await store.fix(add(1), 777), { ok: false, reason: 'not-saved' });
      assert.deepEqual(await store.remove(add(1)), { ok: false, reason: 'not-saved' });
    } finally {
      fs.chmodSync(box.data(''), 0o700);
    }
    assert.equal(fs.readFileSync(box.data(FILE), 'utf-8'), before);
    assert.deepEqual([pays(), await box.pays(phone)], [[100], [100]]);
    assert.match(app.log, /Tips not saved: /);
    assert.doesNotMatch(app.log, /777/);
    assert.equal((await store.add(add(2, 777))).ok, true);
  });

  check('a write that fails at its last step is not called saved until the disk has it', async box => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--require', path.join(__dirname, 'support/preload.js'), '-e', `
      const fs = require('fs');
      const { Tips } = require('./dist/app/tips');
      const { fsyncSync } = fs;
      let isBroken = true;
      let synced = 0;
      fs.fsyncSync = fd => {
        if (!fs.fstatSync(fd).isDirectory()) return fsyncSync(fd);
        if (isBroken) throw new Error('EIO');
        synced++;
      };
      const tips = new Tips(() => {});
      const add = () => tips.add(${JSON.stringify(add(1))}).status;
      const said = [add(), fs.existsSync('data/tips.json'), add(), tips.read(null).status];
      isBroken = false;
      said.push(add(), synced, add(), synced);
      console.log(JSON.stringify(said));
    `], { cwd: box.dir, encoding: 'utf-8', env: { PATH: process.env.PATH, FAKE_NOW: NOW } });
    assert.equal(status, 0, stderr);
    assert.deepEqual(JSON.parse(stdout.trim().split('\n').at(-1)), [500, true, 500, 500, 200, 1, 200, 1]);
  });

  check('an unreadable file is never "no tips", never overwritten and not quoted in the log', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const { store, pays } = await storeOn(phone);
    await store.add(add(1, 4321));
    await store.read();
    const good = fs.readFileSync(box.data(FILE), 'utf-8');
    const entry = good.slice(good.indexOf('['));
    for (const broken of ['', good.slice(0, 80), '[]', '{}', 'null', '{"tips":[{"pay":4321}]}', `{"tips":4321}`, `x${entry}`, '{"tips": 4321 oops']) {
      fs.writeFileSync(box.data(FILE), broken);
      assert.equal(await box.pays(phone), 503, broken);
      assert.deepEqual(await store.read(), { ok: false, reason: 'not-saved' });
      assert.deepEqual(await store.add(add(2)), { ok: false, reason: 'not-saved' });
      assert.equal((await store.fix(add(1, 4321), 5)).ok || (await store.remove(add(1, 4321))).ok || (await store.undo()).ok, false);
      assert.equal(fs.readFileSync(box.data(FILE), 'utf-8'), broken);
      assert.deepEqual(pays(), [4321]);
    }
    fs.writeFileSync(box.data(FILE), good);
    fs.chmodSync(box.data(FILE), 0);
    assert.equal(await box.pays(phone), 503);
    fs.chmodSync(box.data(FILE), 0o600);
    assert.deepEqual(await box.pays(phone), [4321]);
    assert.match(app.log, /tips\.json is unreadable/);
    // One message when the file breaks, not one for every request, and a new one when it breaks again.
    const alerts = box.telegram.to('maksym');
    assert.equal(alerts.length, 1);
    fs.writeFileSync(box.data(FILE), 'broken');
    for (const _ of [1, 2, 3]) await box.pays(phone);
    await sleep(300);
    assert.equal(box.telegram.to('maksym').length, 2);
    fs.writeFileSync(box.data(FILE), good);
    assert.match(alerts[0], /Файл чайових data\/tips\.json не читається/);
    assert.doesNotMatch(alerts.join(), /4321|oops/);
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.doesNotMatch(app.log, /4321|oops/);
    assert.equal((await phone.get('/api/schedule')).status, 503, 'only because there is none in this test');
  });

  check('one copy a day from before its first change, the last 30, and one can be brought back as the guide says', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const copies = () => (fs.existsSync(box.data('tips-copies')) ? fs.readdirSync(box.data('tips-copies')).sort() : []);
    await phone.post('/api/tips', add(1, 1));
    assert.deepEqual(copies(), []);
    for (let day = 1; day <= 33; day++) {
      await box.at(new Date(Date.parse(NOW) + day * 86_400_000).toISOString());
      const before = fs.readFileSync(box.data(FILE), 'utf-8');
      await phone.get('/api/tips');
      await phone.post('/api/tips/fix', { id: 'no-such-tip', pay: 1, was: 2 });
      assert.equal(copies().length, Math.min(day - 1, 30), 'reading and a refused change make none');
      for (const n of [0, 1]) await phone.post('/api/tips', add(day * 2 + n, day + 1));
      const date = new Date(Date.parse(NOW) + day * 86_400_000).toISOString().slice(0, 10);
      assert.equal(fs.readFileSync(box.data(copyOf(date)), 'utf-8'), before, date);
    }
    assert.deepEqual([copies().length, copies()[0], copies().at(-1)], [30, 'tips-2026-12-29.json', 'tips-2027-01-27.json']);
    assert.equal(fs.statSync(box.data(copyOf('2027-01-27'))).mode & 0o777, 0o600);
    assert.equal(fs.statSync(box.data('tips-copies')).mode & 0o777, 0o700);

    fs.writeFileSync(box.data(FILE), 'broken');
    const guide = fs.readFileSync(path.join(__dirname, '../docs/server.md'), 'utf-8').split('## Bring back the tips')[1].match(/```bash\n([\s\S]*?)```/)[1];
    const commands = guide.replace('cd /root/gbar-notifier', `cd '${box.dir}'`).replace('tips-2026-12-25.json', 'tips-2027-01-27.json');
    // Only the app stands still, and only until the copy is in its place.
    const steps = commands.trim().split('\n');
    assert.deepEqual([steps[1], steps.at(-1), commands.match(/pm2/g).length], ['pm2 stop gbar-app', 'pm2 start gbar-app', 2]);
    assert.equal(spawnSync('bash', ['-ec', `pm2() { :; }\n${commands}`]).status, 0);
    // The first one, and two on each of the 32 days before.
    assert.equal(box.readData(FILE).tips.length, 65);
    assert.equal(fs.statSync(box.data(FILE)).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(box.data('tips-before-repair.json'), 'utf-8'), 'broken');
    assert.equal((await phone.post('/api/tips', add(99, 500, '2027-01-27'))).status, 200);
    assert.equal((await box.pays(phone)).at(-1), 500);
  });

  check('a copy that cannot be made stops the change, not the tips', async (box, app) => {
    const phone = await signedInPhone(box, app);
    await phone.post('/api/tips', add(1));
    fs.writeFileSync(box.data('tips-copies'), 'a file where the folder should be');
    assert.equal((await phone.post('/api/tips', add(2))).status, 500);
    assert.deepEqual(await box.pays(phone), [100]);
  });

  check('two phones: each sees the other at the next refresh and undoes only its own', async (box, app) => {
    const [hers, his] = [await storeOn(await signedInPhone(box, app, 'Перший')), await storeOn(await signedInPhone(box, app, 'Другий'))];
    await Promise.all([hers.store.read(), his.store.read()]);
    // At the same moment.
    await Promise.all([1, 2, 3, 4, 5].flatMap(n => [hers.store.add(add(`a${n}`, n)), his.store.add(add(`b${n}`, 10 * n))]));
    await Promise.all([hers.store.read(), his.store.read()]);
    assert.equal(hers.pays().length, 10);
    assert.deepEqual(hers.pays().sort(), his.pays().sort());

    const tip = add('a1', 1);
    await hers.store.add(add('own', 300));
    await his.store.fix(tip, 11);
    assert.deepEqual(await hers.store.fix(tip, 12), { ok: false, reason: 'changed' });
    assert.ok(hers.pays().includes(11) && !hers.pays().includes(12), 'she sees what is there now');
    assert.deepEqual(await hers.store.remove(tip), { ok: false, reason: 'changed' });
    assert.equal((await hers.store.undo()).ok, true);
    assert.ok(!hers.pays().includes(300) && hers.pays().includes(11), 'her undo takes back her own last change');

    await his.store.remove({ ...tip, pay: 11 });
    assert.deepEqual(await hers.store.fix({ ...tip, pay: 11 }, 12), { ok: false, reason: 'gone' });
    assert.ok(!hers.pays().includes(11));

    // What she has fixed last was fixed again there: her undo leaves it.
    await hers.store.fix(add('a2', 2), 20);
    await his.store.read();
    await his.store.fix(add('a2', 20), 25);
    assert.deepEqual(await hers.store.undo(), { ok: false, reason: 'changed' });
    assert.ok(hers.pays().includes(25));
  });

  check('the phone: undo of every change, and nothing is saved without the server', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const { store, line, pays } = await storeOn(phone);
    assert.equal(store.hasRead('2026-12'), false);
    assert.deepEqual(await store.read(), { ok: true });
    assert.deepEqual(['2026-10', '2026-11', '2026-12'].map(store.hasRead), [false, true, true]);

    const tip = add(1);
    await store.add(tip);
    await store.fix(tip, 150);
    assert.deepEqual([(await store.undo()).ok, pays()], [true, [100]]);
    assert.deepEqual(await store.undo(), { ok: false, reason: 'gone' });
    await store.remove(tip);
    assert.deepEqual([pays(), (await store.undo()).ok, pays()], [[], true, [100]]);
    await store.add(add(2, 50, '2026-10-03'));
    await store.read('2026-10');
    assert.deepEqual([store.hasRead('2026-10'), pays()], [true, [100, 50]]);
    line.up = false;
    assert.deepEqual(await store.undo(), { ok: false, reason: 'offline' });
    for (const change of [store.add(add(3)), store.fix(tip, 5), store.remove(tip), store.read()]) assert.deepEqual(await change, { ok: false, reason: 'offline' });
    assert.deepEqual(pays(), [100, 50]);
    line.up = true;
    assert.deepEqual([(await store.undo()).ok, pays(), await box.pays(phone)], [true, [100], [100]]);
    assert.deepEqual(await store.add(add(3, 100, '2026-12-26')), { ok: false, reason: 'refused' });
    await phone.post('/api/sign-out');
    assert.deepEqual(await store.add(add(3)), { ok: false, reason: 'signed-out' });
  });

  check('the phone: after a lost answer the same id is one entry, also with another sum', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const { store, line, pays } = await storeOn(phone);
    line.answers = false;
    assert.deepEqual(await store.add(add(1, 100)), { ok: false, reason: 'offline' });
    assert.deepEqual([pays(), await box.pays(phone)], [[], [100]]);
    line.answers = true;
    assert.equal((await store.add(add(1, 200))).ok, true);
    assert.deepEqual([pays(), await box.pays(phone)], [[200], [200]]);
    // And with another day.
    line.answers = false;
    await store.add(add(3, 60));
    line.answers = true;
    assert.deepEqual((await store.add(add(3, 60, '2026-12-24'))).tip, add(3, 60, '2026-12-24'));
    assert.deepEqual(await box.pays(phone), [200, 60]);
    await store.undo();
    await store.remove(add(1, 200));
    await store.undo();
    await store.add(add(4, 1));
    assert.equal((await store.undo()).ok, true);
    assert.deepEqual(await box.pays(phone), [200]);
    await store.remove(add(1, 200));

    // Fixed on the other phone in between: that stays.
    line.answers = false;
    await store.add(add(2, 100));
    await phone.post('/api/tips/fix', { id: add(2).id, pay: 170, was: 100 });
    line.answers = true;
    assert.deepEqual(await store.add(add(2, 100)), { ok: false, reason: 'changed' });
    assert.deepEqual([pays(), await box.pays(phone)], [[170], [170]]);
  });

  check('the phone: the same sum again after a lost answer is a new try, until a reading tells; another sum is another entry', async (box, app) => {
    const phone = await signedInPhone(box, app);
    const { store, line } = await storeOn(phone);
    const tip = (pay, date) => ({ id: store.newId(), date, pay });
    const lose = async lost => {
      line.answers = false;
      assert.deepEqual(await store.add(lost), { ok: false, reason: 'offline' });
      line.answers = true;
    };
    const saved = async () => [await box.pays(phone, '2026-10'), await box.pays(phone)];
    await lose(tip(100, '2026-10-05'));
    // Not the months of that entry.
    await store.read();
    assert.equal(store.isUnsure(), true);
    // Two of them at once, and neither is overwritten by a third.
    await lose(tip(70, '2026-12-24'));
    assert.equal((await store.add(tip(50, '2026-12-24'))).ok, true);
    assert.deepEqual(await saved(), [[100], [70, 50]]);
    // Both are tried again. The second one also gets lost again, and is then corrected in the same sheet.
    assert.equal((await store.add(tip(100, '2026-10-05'))).ok, true);
    const again = tip(70, '2026-12-24');
    await lose(again);
    assert.equal((await store.add({ ...again, pay: 75 })).ok, true);
    assert.deepEqual([await saved(), store.isUnsure()], [[[100], [75, 50]], false]);
    // A reading while the sheet is open: she hasn't seen it on the page, so it is still a new try.
    await lose(tip(30, '2026-12-24'));
    const open = tip(30, '2026-12-24');
    await store.read();
    assert.equal(store.isUnsure(), false);
    assert.equal((await store.add(open)).ok, true);
    assert.deepEqual(await saved(), [[100], [75, 50, 30]]);
    // Now she has seen it: the same sum is one more.
    assert.equal((await store.add(tip(30, '2026-12-24'))).ok, true);
    assert.deepEqual(await saved(), [[100], [75, 50, 30, 30]]);
  });

  it('the phone: an older reading that arrives late does not replace a newer one', async () => {
    const { createTips } = await import('../public/tips-store.js');
    const waiting = [];
    const store = createTips(() => new Promise(resolve => waiting.push(resolve)));
    const answer = pay => ({ status: 200, json: { from: '2026-11-01', to: '2026-12-31', tips: [add(1, pay)] } });
    const readings = [store.read(), store.read()];
    waiting[1](answer(200));
    await readings[1];
    waiting[0](answer(100));
    assert.deepEqual(await readings[0], { ok: true });
    assert.deepEqual(store.list(), [add(1, 200)]);
  });

  check('the phone: a refresh that overlaps with a change does not hide it', async (box, app) => {
    const { store, line, pays } = await storeOn(await signedInPhone(box, app));
    line.before = async () => {
      line.before = undefined;
      await store.add(add(1));
    };
    assert.deepEqual(await store.read(), { ok: true });
    assert.deepEqual(pays(), [100]);
  });

  it('ids are new each time and good for the server', async () => {
    const { createTips } = await import('../public/tips-store.js');
    const ids = Array.from({ length: 100 }, createTips().newId);
    assert.equal(new Set(ids).size, 100);
    assert.ok(ids.every(id => /^[\w-]{8,64}$/.test(id)));
  });
});
