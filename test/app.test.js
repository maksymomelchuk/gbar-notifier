// The real gbar-app process against a fake push service. data/schedule.json is written by the
// notifier's own code.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const vm = require('vm');
const { createBox, createPhone, until, sleep } = require('./support/box');
const { kyivDate, kyivTime } = require('../dist/app/dates');

const NOW = '2026-12-25T10:00:00Z';
const booking = (id, rawDate, time = '10:00 - 11:30') => ({ id: String(id), date: rawDate, rawDate, time, client: `Клієнтка ${id}` });
const nothing = { newBookings: [], cancelledBookings: [], changedBookings: [] };

function check(name, run, now = NOW) {
  it(name, async () => {
    const box = await createBox({ now });
    box.services = {};
    const { ScheduleWriter } = box.require('schedule-file.js');
    const writer = new ScheduleWriter(id => box.services[id], box.data('schedule.json'));
    const days = Object.fromEntries(Array.from({ length: 8 }, (_, i) =>
      [box.require('app/dates.js').addDays('2026-12-25', i), []]));
    days['2026-12-25'] = [booking(1, '2026-12-25')];
    days['2026-12-26'] = [booking(2, '2026-12-26', '12:00 - 13:00'), booking(3, '2026-12-26')];
    box.days = days;
    box.writer = writer;
    box.write = (diff = {}, at = now) => writer.record(days, { ...nothing, ...diff }, new Date(at));
    box.write();
    try {
      await run(box);
    } finally {
      await box.close();
    }
  });
}

async function signedInPhone(box, app, name = 'iPhone', address) {
  const phone = createPhone(app, address);
  assert.equal((await phone.signIn(box.addPhone(name))).status, 200);
  return phone;
}

async function subscribedPhone(box, app, name) {
  const phone = await signedInPhone(box, app, name);
  assert.equal((await phone.post('/api/push', { subscription: box.push.subscribe() })).status, 200);
  return phone;
}

const pushes = (box, count) => until(() => box.push.received.length >= count && box.push.received, `${count} push(es)`);

describe('app', { concurrency: 8 }, () => {
  check('sign-in: password per phone, cookie, sign-out here and everywhere', async box => {
    const app = await box.startApp();
    const stranger = createPhone(app);
    for (const path of ['/api/schedule', '/api/earnings', '/api/push', '/api/widget-script', '/api/widget']) {
      assert.equal((await stranger.get(path)).status, 401, path);
    }
    for (const path of ['/api/push', '/api/push/test', '/api/widget-key', '/api/sign-out']) {
      assert.equal((await stranger.post(path, {})).status, 401, path);
    }

    const password = box.addPhone('Перший');
    const first = createPhone(app);
    const { set } = await first.signIn(` ${password.toUpperCase()} `);
    assert.match(set, /^__Host-session=\S{40,}; Max-Age=31536000; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    const second = await signedInPhone(box, app, 'Другий');
    const third = await signedInPhone(box, app, 'Третій');
    assert.equal((await first.get('/api/schedule')).json.days.length, 8);

    await second.post('/api/sign-out');
    assert.equal((await second.get('/api/schedule')).status, 401);
    assert.equal((await first.get('/api/schedule')).status, 200);

    box.phones('remove', 'Третій');
    assert.equal((await third.get('/api/schedule')).status, 401);

    await first.post('/api/sign-out', { everywhere: true });
    assert.equal((await first.get('/api/schedule')).status, 401);
    assert.equal((await first.signIn(password)).status, 200);

    const saved = fs.readFileSync(box.data('phones.json'), 'utf-8') + fs.readFileSync(box.data('app.json'), 'utf-8');
    assert.ok(!saved.includes(password) && !saved.includes(password.replaceAll('-', '')));
    assert.equal(fs.statSync(box.data('app.json')).mode & 0o077, 0);
  });

  check('a session survives a restart and ends after a year without use', async box => {
    let app = await box.startApp();
    const phone = await signedInPhone(box, app);
    await app.stop();
    app = await box.startApp({ APP_PORT: new URL(app.url).port });
    assert.equal((await phone.get('/api/schedule')).status, 200);
    box.setClock('2027-06-25T10:00:00Z');
    await sleep(200);
    assert.match((await phone.get('/api/push')).set, /Max-Age=31536000/);
    box.setClock('2028-06-26T10:00:00Z');
    await sleep(200);
    assert.equal((await phone.get('/api/push')).status, 401);
  });

  check('wrong guesses are limited, and never keep the right password out', async box => {
    const app = await box.startApp();
    const password = box.addPhone('iPhone');
    const signedIn = createPhone(app, '10.9.9.9');
    await signedIn.signIn(password);

    const guesser = createPhone(app, '10.0.0.2');
    for (let i = 0; i < 5; i++) assert.equal((await guesser.signIn(`guess-${i}`)).status, 401);
    const locked = await guesser.signIn('guess-5');
    assert.deepEqual([locked.status, locked.json], [429, { retryMinutes: 15 }]);
    assert.equal((await createPhone(app, '10.0.0.3').signIn(password)).status, 200);

    for (let i = 0; i < 45; i++) await createPhone(app, `10.1.0.${i}`).signIn('guess');
    assert.equal((await createPhone(app, '10.0.0.4').signIn('guess')).status, 429);
    assert.equal((await createPhone(app, '10.0.0.4').signIn(password)).status, 200);
    assert.equal((await signedIn.get('/api/schedule')).status, 200);

    box.setClock('2026-12-25T10:16:00Z');
    await sleep(200);
    assert.equal((await guesser.signIn('guess')).status, 401);
  });

  check('nothing under /api/ may be stored, the app files may', async box => {
    const app = await box.startApp();
    const phone = await signedInPhone(box, app);
    const caching = async path => (await phone.get(path)).cacheControl;
    for (const path of ['/api/schedule', '/api/earnings', '/api/push', '/api/widget-script', '/api/widget', '/api/nothing']) {
      assert.equal(await caching(path), 'no-store', path);
    }
    assert.equal(await caching('/app.js'), 'no-cache');
  });

  check('bad requests are refused', async box => {
    const app = await box.startApp();
    const phone = await signedInPhone(box, app);
    assert.equal((await phone.post('/api/sign-out', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await phone.post('/api/sign-out', {}, { origin: 'null' })).status, 403);
    assert.equal((await phone.post('/api/push', { subscription: { endpoint: 'http://127.0.0.1/', keys: {} } })).status, 400);
    assert.equal((await phone.post('/api/push', {})).status, 400);
    assert.equal((await phone.signIn('x'.repeat(20_000))).status, 400);
    assert.equal((await phone.signIn({ a: 1 })).status, 401);
    const raw = await fetch(`${app.url}/api/sign-in`, { method: 'POST', body: '{broken' });
    assert.equal(raw.status, 400);
    for (const path of ['/data/app.json', '/%2e%2e/data/app.json', '/preview/preview.js', '/api/nothing']) {
      assert.equal((await phone.get(path)).status, 404, path);
    }
    assert.equal((await phone.get('/api/schedule')).status, 200);
  });

  check('several changes become one notification that opens the right day', async box => {
    const app = await box.startApp();
    await subscribedPhone(box, app);
    const added = booking(9, '2026-12-28', '16:00 - 17:00');
    box.days['2026-12-28'] = [added];
    box.write({ newBookings: [added] });
    const [one] = await pushes(box, 1);
    assert.deepEqual([one.title, one.body, one.url],
      ['Новий запис', 'Клієнтка 9: понеділок, 28 грудня, 16:00', '/#day=2026-12-28&booking=9']);

    const cancelled = box.days['2026-12-25'].pop();
    box.days['2026-12-26'][0] = booking(2, '2026-12-26', '12:30 - 13:30');
    box.write({
      cancelledBookings: [cancelled],
      changedBookings: [{ before: booking(2, '2026-12-26', '12:00 - 13:00'), after: box.days['2026-12-26'][0] }],
    });
    const [, two] = await pushes(box, 2);
    assert.equal(two.title, 'Зміни в розкладі: 2');
    assert.equal(two.body, 'Запис скасовано. Клієнтка 1: сьогодні, 10:00\nЗапис змінено. Клієнтка 2: завтра, 12:00 → 12:30');
    assert.equal(two.url, '/#day=2026-12-25&booking=1');
    await sleep(4000);
    assert.equal(box.push.received.length, 2);
  });

  check('a notification names the service only if it is known, and a service alone sends none', async box => {
    const app = await box.startApp();
    const phone = await subscribedPhone(box, app);
    const add = async (id, count) => {
      const added = booking(id, '2026-12-28', '16:00 - 17:00');
      box.days['2026-12-28'].push(added);
      box.write({ newBookings: [added] });
      return (await pushes(box, count))[count - 1].body;
    };
    box.services[9] = 'Моделювання брів, Фарбування брів або вій';
    assert.equal(await add(9, 1), 'Клієнтка 9: понеділок, 28 грудня, 16:00. Моделювання брів, Фарбування брів або вій');
    assert.equal(await add(10, 2), 'Клієнтка 10: понеділок, 28 грудня, 16:00');
    box.services[10] = 'Вечірній ТОП';
    box.writer.updateServices();
    await sleep(4000);
    assert.equal(box.push.received.length, 2);
    assert.equal((await phone.get('/api/schedule')).json.days[3].bookings.find(b => b.id === '10').service, 'Вечірній ТОП');
  });

  check('changes found while the app was down are sent once it is back, old ones are not repeated', async box => {
    let app = await box.startApp();
    await subscribedPhone(box, app);
    await app.stop();
    box.write({ newBookings: [booking(2, '2026-12-26')] });
    app = await box.startApp();
    await pushes(box, 1);
    await app.stop();
    await box.startApp();
    await sleep(4000);
    assert.equal(box.push.received.length, 1);
  });

  check('no notification at night: what the app could not send before midnight comes at 6:00', async box => {
    let app = await box.startApp();
    await subscribedPhone(box, app);
    await app.stop();
    box.write({ newBookings: [booking(2, '2026-12-26')] }, '2026-12-25T21:55:10Z');
    box.setClock('2026-12-25T23:00:00Z');
    app = await box.startApp();
    await sleep(3500);
    assert.equal(box.push.received.length, 0);
    box.setClock('2026-12-26T04:00:00Z');
    assert.equal((await pushes(box, 1))[0].body, 'Клієнтка 2: сьогодні, 10:00');
  });

  check('the schedule says when GBar was last read, and until when that is fresh', async box => {
    const app = await box.startApp();
    const phone = await signedInPhone(box, app);
    const [first, second] = Object.keys(box.days);
    const other = box.require('app/dates.js').addDays(first, 5);
    box.writer.record({ [first]: [], [second]: [] }, nothing, new Date('2026-12-25T10:25:00Z'));
    box.writer.record({ [other]: [] }, nothing, new Date('2026-12-25T10:30:00Z'));
    const { updatedAt, checks } = (await phone.get('/api/schedule')).json;
    assert.equal(updatedAt, '2026-12-25T10:00:00.000Z');
    assert.deepEqual(checks, {
      near: { at: '2026-12-25T10:25:00.000Z', lateAt: '2026-12-25T10:55:00.000Z' },
      others: { at: '2026-12-25T10:00:00.000Z', lateAt: '2026-12-25T11:30:00.000Z' },
    });
  });

  check('the 20:00 summary: once, up to date, also with no bookings', async box => {
    let app = await box.startApp();
    await subscribedPhone(box, app);
    box.setClock('2026-12-25T18:00:00Z');
    await sleep(3500);
    assert.equal(box.push.received.length, 0, 'waits for the 20:00 poll');
    box.days['2026-12-26'].push(booking(4, '2026-12-26', '09:00 - 10:00'));
    box.write({}, '2026-12-25T18:00:06Z');
    const [summary] = await pushes(box, 1);
    assert.deepEqual([summary.title, summary.body], ['Завтра 3 записи, перший о 09:00', 'Субота, 26 грудня']);
    await app.stop();
    app = await box.startApp();
    await sleep(3500);
    assert.equal(box.push.received.length, 1);

    box.write({}, '2026-12-26T18:00:05Z');
    box.setClock('2026-12-26T18:00:10Z');
    assert.equal((await pushes(box, 2))[1].title, 'Завтра записів немає');

    // GBar silent since the day before.
    box.setClock('2026-12-27T18:03:00Z');
    const third = (await pushes(box, 3))[2];
    assert.match(third.body, /^GBar не відповідає. Дані станом на 26 грудня, 20:00$/);
  });

  check('the 20:00 summary follows summer time', async box => {
    box.days['2027-07-01'] = [booking(1, '2027-07-01')];
    box.write({}, '2027-06-30T17:00:05Z');
    const app = await box.startApp();
    await subscribedPhone(box, app);
    const [summary] = await pushes(box, 1);
    assert.equal(summary.title, 'Завтра 1 запис, о 10:00');
  }, '2027-06-30T17:00:10Z');

  check('an expired subscription is removed with one alert, and repaired by the next opening', async box => {
    const app = await box.startApp();
    const phone = await subscribedPhone(box, app, 'Її <iPhone>');
    const dead = box.readData('app.json').sessions[0].subscription;
    box.push.status = 410;
    box.write({ newBookings: [booking(2, '2026-12-26')] });
    await until(() => box.telegram.to('maksym').length, 'the alert');
    assert.match(box.telegram.to('maksym')[0], /«Її &lt;iPhone&gt;» більше не отримує/);
    assert.equal(box.readData('app.json').sessions[0].subscription, undefined);
    assert.equal((await phone.post('/api/push/test')).status, 502);

    box.push.status = 201;
    assert.deepEqual((await phone.post('/api/push', { subscription: dead })).json, { expired: true });
    assert.deepEqual((await phone.post('/api/push', { subscription: box.push.subscribe() })).json, { expired: false });
    assert.equal((await phone.post('/api/push/test')).status, 200);
    assert.equal(box.push.received[0].title, 'Сповіщення працюють');
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.equal(box.telegram.to('maksym').length, 1);
  });

  check('a push service in trouble is tried again', async box => {
    const app = await box.startApp();
    await subscribedPhone(box, app);
    box.push.status = 503;
    box.write({ newBookings: [booking(2, '2026-12-26')] });
    await until(() => box.push.attempts, 'the first attempt');
    box.push.status = 201;
    await pushes(box, 1);
    assert.equal(box.push.attempts, 2);
  });

  check('when no phone is subscribed Maksym hears about it once', async box => {
    const app = await box.startApp();
    for (const id of [2, 3]) {
      box.write({ newBookings: [booking(id, '2026-12-26')] });
      await until(() => app.log.split('Notification:').length === id, `message ${id}`);
    }
    await until(() => box.telegram.to('maksym').length, 'the alert');
    await sleep(300);
    assert.equal(box.telegram.to('maksym').length, 1);
    assert.deepEqual(box.telegram.to('hers'), []);
  });

  check('two phones both get it, a signed-out one does not', async box => {
    const app = await box.startApp();
    await subscribedPhone(box, app, 'Перший');
    const second = await subscribedPhone(box, app, 'Другий');
    box.write({ newBookings: [booking(2, '2026-12-26')] });
    await pushes(box, 2);
    await second.post('/api/sign-out');
    box.write({ newBookings: [booking(3, '2026-12-26')] });
    await pushes(box, 3);
    await sleep(500);
    assert.equal(box.push.received.length, 3);
  });

  check('the schedule marks changes for a day and hides days that were never read', async box => {
    const app = await box.startApp();
    const phone = await signedInPhone(box, app);
    const gone = box.days['2026-12-25'].pop();
    box.days['2026-12-26'][0] = booking(2, '2026-12-26', '15:00 - 16:00');
    box.write({
      cancelledBookings: [gone],
      changedBookings: [{ before: booking(2, '2026-12-25', '12:00 - 13:00'), after: box.days['2026-12-26'][0] }],
    });
    const { days } = (await phone.get('/api/schedule')).json;
    assert.deepEqual(days[0].bookings, [{ id: '1', start: '10:00', end: '11:30', client: 'Клієнтка 1', change: { kind: 'cancelled', seq: Date.parse(NOW) } }]);
    assert.deepEqual(days[1].bookings.map(b => [b.id, b.change]), [
      ['3', undefined],
      ['2', { kind: 'changed', seq: Date.parse(NOW) + 1, was: { date: '2026-12-25', start: '12:00' } }],
    ]);
    box.setClock('2026-12-25T22:30:00Z');
    await sleep(200);
    const afterMidnight = (await phone.get('/api/schedule')).json;
    assert.deepEqual([afterMidnight.days[0].date, afterMidnight.days.length], ['2026-12-26', 7]);
  });

  check('unreadable or unwritable files do not take the app down', async box => {
    let app = await box.startApp();
    const phone = await subscribedPhone(box, app);
    fs.chmodSync(box.data(''), 0o500);
    try {
      assert.equal((await phone.post('/api/widget-key')).status, 200);
      assert.equal((await phone.get('/api/schedule')).status, 200);
    } finally {
      fs.chmodSync(box.data(''), 0o700);
    }
    fs.writeFileSync(box.data('schedule.json'), '{"days":');
    assert.equal((await phone.get('/api/schedule')).json.days.length, 8);
    await app.stop();
    fs.writeFileSync(box.data('app.json'), 'garbage');
    app = await box.startApp();
    const again = await signedInPhone(box, app, 'iPhone');
    assert.equal((await again.get('/api/schedule')).status, 503);
    assert.ok(fs.existsSync(box.data('app.json.broken')));
  });

  check('earnings: only for a signed-in phone, once there are any, and never in the widget', async box => {
    const app = await box.startApp();
    const phone = await signedInPhone(box, app);
    assert.equal((await phone.get('/api/schedule')).json.hasEarnings, false);
    assert.equal((await phone.get('/api/earnings')).status, 503);

    const earnings = { readAt: '2026-12-24T18:00:05Z', rows: [{ date: '2026-12-24', service: 'Вечірній ТОП', quantity: 1, pay: 4321 }],
      balance: 8765, payouts: [{ date: '2026-12-14', pay: 300 }] };
    fs.writeFileSync(box.data('earnings.json'), JSON.stringify(earnings));
    const { json, text } = await phone.get('/api/schedule');
    assert.equal(json.hasEarnings, true);
    assert.deepEqual((await phone.get('/api/earnings')).json, { ...earnings, months: [] });
    assert.equal((await phone.get('/api/earnings/month?month=2025-07')).status, 404);

    // Totals of the older months at once, their rows only when one is opened.
    const july = [{ date: '2025-07-02', service: 'Денний ТОП', quantity: 1, pay: 6543 }, { date: '2025-07-03', quantity: 1, pay: 1000 }];
    const old = { months: { '2025-08': [], '2025-07': july }, emptyYear: '2024' };
    fs.writeFileSync(box.data('earnings-months.json'), JSON.stringify(old));
    const answer = await phone.get('/api/earnings');
    assert.deepEqual(answer.json, { ...earnings, since: '2025-07-02',
      months: [{ month: '2025-07', pay: 7543, isEmpty: false }, { month: '2025-08', pay: 0, isEmpty: true }] });
    const month = await phone.get('/api/earnings/month?month=2025-07');
    assert.deepEqual(month.json, { rows: july });
    assert.deepEqual([answer.cacheControl, month.cacheControl], ['no-store', 'no-store']);
    assert.deepEqual((await phone.get('/api/earnings/month?month=2025-08')).json, { rows: [] });
    for (const query of ['?month=2025-06', '?month=__proto__', '?month=constructor', '']) {
      assert.equal((await phone.get('/api/earnings/month' + query)).status, 404, query);
    }
    assert.equal((await createPhone(app).get('/api/earnings/month?month=2025-07')).status, 401);

    // Not all years were looked at yet: the first day with pay is not known.
    fs.writeFileSync(box.data('earnings-months.json'), JSON.stringify({ months: old.months }));
    assert.equal((await phone.get('/api/earnings')).json.since, undefined);
    // A broken file of old months costs only the old months.
    fs.writeFileSync(box.data('earnings-months.json'), '{');
    assert.deepEqual((await phone.get('/api/earnings')).json, { ...earnings, months: [] });
    fs.writeFileSync(box.data('earnings-months.json'), JSON.stringify(old));

    const key = box.readData('app.json').widgetKey;
    const widget = (await phone.get('/api/widget', { authorization: `Bearer ${key}`, cookie: '' })).text;
    assert.doesNotMatch(text + widget + app.log, /4321|6543|7543|8765|balance|payouts/);
    assert.equal((await phone.get('/api/earnings/month?month=2025-07', { authorization: `Bearer ${key}`, cookie: '' })).status, 401);
    assert.equal((await createPhone(app).get('/api/earnings', { authorization: `Bearer ${key}` })).status, 401);
  });

  check('widget: own key, today only, replaceable, last data without a connection', async box => {
    const app = await box.startApp({ APP_URL: 'https://app.example/' });
    const phone = await signedInPhone(box, app);
    const script = (await phone.get('/api/widget-script')).text;
    const key = script.match(/KEY = '(.+)'/)[1];
    const data = await phone.get('/api/widget', { authorization: `Bearer ${key}`, cookie: '' });
    assert.deepEqual(data.json, {
      updatedAt: '2026-12-25T10:00:00.000Z', date: '2026-12-25',
      bookings: [{ start: '10:00', end: '11:30', client: 'Клієнтка 1' }],
    });

    const files = {};
    const show = (family, now, answer) => runWidget(script, { family, now, files, answer });
    const online = { status: 200, text: JSON.stringify({ ...data.json, bookings: [
      ...data.json.bookings,
      { start: '14:00', client: 'Клієнтка Довге Імʼя' },
      { start: '15:00', end: '16:00', client: 'Перша Клієнтка' }, { start: '15:00', client: 'Соломія' },
    ] }) };
    assert.deepEqual(await show('small', '2026-12-25T10:05:00Z', online),
      ['через ', 'countdown to 14:00', '14:00', 'Клієнтка', 'Довге Імʼя', 'потім ще 2 · 12:00']);
    const withService = { status: 200, text: online.text.replace('"client":"Клієнтка Довге', '"service":"Вечірній ТОП",$&') };
    assert.deepEqual(await show('medium', '2026-12-25T10:05:00Z', withService),
      ['через ', 'countdown to 14:00', '14:00', 'Клієнтка Довге Імʼя', 'Вечірній ТОП', 'Потім', '15:00', 'Перша К.', '15:00', 'Соломія', 'оновлено о 12:00']);
    assert.ok(!(await show('small', '2026-12-25T10:05:00Z', withService)).includes('Вечірній ТОП'));
    const long = { status: 200, text: withService.text.replace('Вечірній ТОП', 'Моделювання брів, Фарбування брів або вій') };
    assert.deepEqual((await show('medium', '2026-12-25T10:05:00Z', long)).slice(3, 6), ['Клієнтка', 'Довге Імʼя', 'Потім']);
    await show('small', '2026-12-25T10:05:00Z', online);
    assert.deepEqual(await show('medium', '2026-12-25T09:05:00Z', undefined),
      ['через ', 'countdown to 14:00', '14:00', 'Клієнтка', 'Довге Імʼя', 'Потім', '15:00', 'Перша К.', '15:00', 'Соломія', 'оновлено о 12:00']);
    // Two at the same time, the last ones still here, all done, and data from yesterday.
    assert.deepEqual(await show('small', '2026-12-25T12:30:00Z', undefined),
      ['через ', 'countdown to 15:00', '15:00', 'Перша К.', 'Соломія', '12:00']);
    assert.deepEqual(await show('small', '2026-12-25T13:30:00Z', undefined), ['останній запис', '15:00', 'Перша К.', 'Соломія', '12:00']);
    assert.deepEqual(await show('medium', '2026-12-25T18:00:00Z', undefined), ['Сьогодні', 'На сьогодні', 'все', 'оновлено о 12:00']);
    assert.deepEqual(await show('medium', '2026-12-26T09:05:00Z', undefined), ['Немає свіжих даних', 'оновлено 25 12:00']);

    await phone.post('/api/widget-key');
    assert.equal((await phone.get('/api/widget', { authorization: `Bearer ${key}` })).status, 401);
    assert.match((await show('small', '2026-12-25T10:05:00Z', { status: 401, text: '{}' })).at(-1), /Ключ замінено/);
    const newKey = (await phone.get('/api/widget-script')).text.match(/KEY = '(.+)'/)[1];
    assert.equal((await phone.get('/api/widget', { authorization: `Bearer ${newKey}` })).status, 200);
  });

  check('the service worker lists every file, and its version follows them', async box => {
    let app = await box.startApp();
    const build = async () => JSON.parse((await (await fetch(`${app.url}/sw.js`)).text()).match(/BUILD = (.+);/)[1]);
    const before = await build();
    for (const file of ['/', '/app.js', '/app.css', '/device.js', '/schedule.js', '/theme.js', '/hidden-changes.js', '/day.js', '/kit.js', '/earnings.js', '/earnings.css', '/tips.js', '/tips-store.js', '/tips.css', '/fonts/unbounded-cyrillic.woff2', '/fonts/unbounded-latin.woff2']) assert.ok(before.files.includes(file), file);
    for (const file of before.files) assert.equal((await fetch(app.url + file)).status, 200, file);
    assert.equal((await fetch(`${app.url}/fonts/unbounded-latin.woff2`)).headers.get('content-type'), 'font/woff2');
    await app.stop();
    fs.appendFileSync(`${box.dir}/public/app.css`, '/* new */');
    app = await box.startApp();
    assert.notEqual((await build()).version, before.version);
  });
});

/** Enough of Scriptable to run the widget and collect its texts. */
async function runWidget(script, { family, now, files, answer }) {
  const texts = [];
  const stack = () => ({
    addText: text => (texts.push(text), {}), addSpacer() {}, addStack: stack,
    addDate: date => (texts.push(`countdown to ${kyivTime(date)}`), { applyRelativeStyle() {} }),
    layoutVertically() {}, topAlignContent() {}, setPadding() {},
  });
  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
  }
  const font = () => ({});
  const Shape = class { constructor(width, height) { Object.assign(this, { width, height }); } };
  await vm.runInNewContext(`(async () => {${script}\n})()`, {
    Date: FixedDate,
    config: { widgetFamily: family, runsInWidget: true },
    Script: { setWidget() {}, complete() {} },
    Device: { isUsingDarkAppearance: () => false },
    Color: class {}, Size: Shape, Rect: Shape,
    DrawContext: class { setFillColor() {} fillRect() {} fillEllipse() {} getImage() {} },
    Font: { boldSystemFont: font, systemFont: font, semiboldSystemFont: font, blackSystemFont: font, mediumSystemFont: font },
    ListWidget: function () { return stack(); },
    FileManager: { local: () => ({
      documentsDirectory: () => '', joinPath: (a, b) => b, fileExists: f => f in files,
      readString: f => files[f], writeString: (f, text) => (files[f] = text),
    }) },
    Request: class {
      async loadString() {
        if (!answer) throw new Error('offline');
        this.response = { statusCode: answer.status };
        return answer.text;
      }
    },
    DateFormatter: class {
      string(date) {
        const [day, time] = [kyivDate(date), kyivTime(date)];
        return { 'yyyy-MM-dd': day, 'HH:mm': time }[this.dateFormat] ?? `${day.slice(8)} ${time}`;
      }
    },
  });
  return texts;
}
