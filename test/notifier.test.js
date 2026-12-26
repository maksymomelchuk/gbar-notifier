// The real notifier process against a fake GBar, a fake Telegram and a clock the test sets.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createBox, until } = require('./support/box');

const FRIDAY = '2026-12-25';
const booking = (id, time = '10:00 - 11:30', client = `Клієнтка ${id}`, service = 'Моделювання брів') =>
  ({ id: String(id), time, client, service });
const week = () => ({
  [FRIDAY]: [booking(1), booking(2, '12:00 - 13:00')],
  '2026-12-28': [booking(3)],
});
const NO_TABLE = { text: '<p>Немає записів</p>' };
const kinds = box => box.readData('schedule.json').changes.map(c => `${c.kind} ${c.booking.id}`);

function check(name, options, run) {
  it(name, async () => {
    const box = await createBox({ now: '2026-12-25T10:01:00Z', ...options });
    box.gbar.days = week();
    // The months before the previous one count as read, so that a test sees only the requests it is about.
    if (!options.isFirstDay) fs.writeFileSync(box.data('earnings-months.json'), '{"months":{},"emptyYear":"2026"}');
    try {
      await run(box);
    } finally {
      await box.close();
    }
  });
}

describe('notifier', { concurrency: 8 }, () => {
  // The longest one first, the others run beside it.
  check('a long outage: an alert after 5 failures, then every 6 hours, and a line when it is over', {}, async box => {
    const notifier = await box.startNotifier();
    const alerts = () => box.telegram.to('maksym').filter(text => /Помилка скрапера|знову/.test(text));
    const outage = async times => {
      for (const time of times) await box.poll(notifier, `2026-12-25T${time}:00Z`);
    };
    box.gbar.page = () => 500;
    await outage(['10:05', '10:10', '10:15', '10:20']);
    assert.equal(alerts().length, 0);
    await outage(['10:25', '10:30', '16:20']);
    assert.equal(alerts().length, 1);
    await outage(['16:30']);
    assert.equal(alerts().length, 2);

    box.gbar.page = undefined;
    await outage(['16:35', '16:40']);
    assert.equal(alerts().length, 3);
    assert.match(alerts()[2], /GBar знову/);
    // The working session was put away during the outage and is saved again.
    assert.equal(box.readData('session.json').cookieString, 'gbar_session=good');
    await notifier.stop();
    await box.startNotifier();
    assert.equal(box.gbar.logins, 0);
    assert.deepEqual(box.telegram.to('hers'), []);
  });

  check('announces new, changed and cancelled bookings once', {}, async box => {
    const notifier = await box.startNotifier();
    assert.deepEqual(box.telegram.to('hers'), []);

    box.gbar.days[FRIDAY] = [booking(1, '10:30 - 12:00'), booking(4, '16:00 - 17:00')];
    await box.poll(notifier, '2026-12-25T10:05:00Z');
    assert.deepEqual(box.telegram.to('hers'), [
      '🆕 <b>Нові записи (1):</b>\n\n📅 <b>25 грудня 2026, П\'ятниця</b>\n⏰ 16:00 - 17:00\n👤 Клієнтка 4',
      '❌ <b>Скасовані записи (1):</b>\n\n📅 <b>25 грудня 2026, П\'ятниця</b>\n⏰ 12:00 - 13:00\n👤 Клієнтка 2',
      '✏️ <b>Змінені записи (1):</b>\n\n👤 Клієнтка 1\n📅 25 грудня 2026, П\'ятниця\n⏰ 10:00 - 11:30 → 10:30 - 12:00',
    ]);
    assert.deepEqual(kinds(box), ['new 4', 'cancelled 2', 'changed 1']);
    const [added] = box.readData('schedule.json').changes;
    assert.deepEqual(added.booking, { id: '4', start: '16:00', end: '17:00', client: 'Клієнтка 4', service: 'Моделювання брів' });

    await box.poll(notifier, '2026-12-25T10:10:00Z');
    assert.equal(box.telegram.to('hers').length, 3);
    assert.equal(box.gbar.logins, 0);
  });

  check('announces what changed during a restart, without a login', {}, async box => {
    await (await box.startNotifier()).stop();
    box.gbar.days[FRIDAY] = [booking(1), booking(5, '18:00 - 19:00')];
    await box.startNotifier();
    assert.equal(box.telegram.to('hers').length, 2);
    assert.deepEqual(kinds(box), ['new 5', 'cancelled 2']);
    await (await box.startNotifier()).stop();
    assert.equal(box.telegram.to('hers').length, 2);
    assert.equal(box.gbar.logins, 0);
  });

  check('takes over the data file of the previous version without a burst', { signedIn: false }, async box => {
    const old = {};
    for (const [rawDate, list] of Object.entries(week())) {
      for (const { id, time, client } of list) old[id] = { id, date: rawDate, time, client, rawDate };
    }
    fs.writeFileSync(box.data('bookings.json'), JSON.stringify(old, null, 2));
    box.gbar.days['2026-12-29'] = [booking(6)];
    await box.startNotifier();
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.deepEqual(kinds(box), []);
    assert.equal(box.gbar.logins, 1);
  });

  check('a change exactly at 20:00 is announced once, then the summary', { now: '2026-12-25T17:56:00Z' }, async box => {
    const notifier = await box.startNotifier();
    box.gbar.days['2026-12-28'].push(booking(7, '15:00 - 16:00'));
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary sent/);
    const [added, summary, ...rest] = box.telegram.to('hers');
    assert.match(added, /Нові записи \(1\)/);
    assert.match(summary, /Розклад на найближчі дні/);
    assert.match(summary, /15:00 - 16:00 — Клієнтка 7/);
    assert.doesNotMatch(summary, /25 грудня/);
    assert.deepEqual(rest, []);
    assert.deepEqual(kinds(box), ['new 7']);
  });

  check('a change found only by the 20:00 summary is announced', { now: '2026-12-25T17:56:00Z' }, async box => {
    const notifier = await box.startNotifier({ POLL_INTERVAL_MINUTES: '7' });
    box.gbar.days['2026-12-28'] = [];
    // The poll of 20:00 comes first (minute 0), so the change appears while it is running.
    box.gbar.days['2026-12-28'] = [booking(3)];
    let asked = 0;
    box.gbar.page = date => {
      if (date === '2026-12-28' && ++asked === 2) box.gbar.days[date] = [booking(3), booking(8)];
      return undefined;
    };
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary sent/);
    assert.equal(box.telegram.to('hers').filter(text => text.includes('Нові записи')).length, 1);
    assert.deepEqual(kinds(box), ['new 8']);
  });

  for (const [season, midnight, before, today, last] of [
    ['winter', '2026-12-25T22:00:00Z', '2026-12-25', '2026-12-26', '2027-01-02'],
    ['summer', '2027-06-30T21:00:00Z', '2027-06-30', '2027-07-01', '2027-07-08'],
  ]) {
    check(`at midnight in ${season} the window moves with Kyiv time`, { now: `${midnight.slice(0, 10)}T20:56:00Z` }, async box => {
      box.gbar.days = { [before]: [booking(1)], [today]: [booking(2)], [last]: [booking(9)] };
      box.setClock(new Date(Date.parse(midnight) - 4 * 60_000).toISOString());
      const notifier = await box.startNotifier();
      assert.equal(box.gbar.asked.at(0), before);
      box.gbar.asked.length = 0;
      await box.poll(notifier, midnight);
      assert.deepEqual([box.gbar.asked.at(0), box.gbar.asked.at(-1)], [today, last]);
      assert.deepEqual(box.telegram.to('hers'), []);
      assert.deepEqual(Object.keys(box.readData('schedule.json').days).sort().at(0), today);

      box.gbar.days[last].push(booking(10));
      await box.poll(notifier, new Date(Date.parse(midnight) + 5 * 60_000).toISOString());
      assert.deepEqual(kinds(box), ['new 10']);
    });
  }

  check('a broken, cut-off or empty page is not a cancellation', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.page = date => (date === FRIDAY ? { text: '<h1>Помилка</h1>', title: 'Помилка' } : undefined);
    await box.poll(notifier, '2026-12-25T10:05:00Z');
    box.gbar.page = () => ({ text: '<table><tbody><tr><td>' });
    await box.poll(notifier, '2026-12-25T10:10:00Z');
    box.gbar.page = () => 500;
    await box.poll(notifier, '2026-12-25T10:15:00Z');
    const readAt = box.readData('schedule.json').days[FRIDAY].readAt;
    assert.ok(readAt < '2026-12-25T10:04');

    // All days empty at once: believed only when seen twice.
    box.gbar.page = () => NO_TABLE;
    await box.poll(notifier, '2026-12-25T10:20:00Z');
    box.gbar.page = undefined;
    await box.poll(notifier, '2026-12-25T10:25:00Z');
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.deepEqual(kinds(box), []);

    box.gbar.days = {};
    await box.poll(notifier, '2026-12-25T10:30:00Z');
    assert.deepEqual(box.telegram.to('hers'), []);
    await box.poll(notifier, '2026-12-25T10:35:00Z');
    assert.match(box.telegram.to('hers')[0], /Скасовані записи \(3\)/);
    assert.equal(box.gbar.logins, 0);
  });

  check('a bookings page without a table is a day without bookings', {}, async box => {
    const monday = '2026-12-28';
    box.gbar.page = date => (box.gbar.days[date]?.length ? undefined : NO_TABLE);
    const notifier = await box.startNotifier();
    const { days } = box.readData('schedule.json');
    assert.equal(Object.keys(days).length, 8);
    assert.deepEqual(days['2026-12-26'].bookings, []);

    // The last booking of a day is cancelled: announced at once.
    box.gbar.days[monday] = [];
    await box.poll(notifier, '2026-12-25T10:05:00Z');
    assert.deepEqual(kinds(box), ['cancelled 3']);
    assert.deepEqual(box.readData('schedule.json').days[monday].bookings, []);
    assert.equal(box.telegram.to('hers').length, 1);

    // The first booking on a day that had no table is new.
    box.gbar.days['2026-12-26'] = [booking(6)];
    await box.poll(notifier, '2026-12-25T10:10:00Z');
    assert.deepEqual(kinds(box), ['cancelled 3', 'new 6']);
  });

  check('a cut-off page or a page with another title is not an empty day', {}, async box => {
    const notifier = await box.startNotifier();
    const pages = [{ ...NO_TABLE, end: '' }, { ...NO_TABLE, title: 'Технічні роботи' }, { ...NO_TABLE, title: '' }, { end: '' }];
    for (const [i, page] of pages.entries()) {
      box.gbar.page = date => (date === '2026-12-28' ? page : undefined);
      await box.poll(notifier, `2026-12-25T10:${10 + i * 5}:00Z`);
      assert.ok(box.readData('schedule.json').days['2026-12-28'].readAt < '2026-12-25T10:04');
    }
    assert.deepEqual(kinds(box), []);
    assert.deepEqual(box.telegram.to('hers'), []);
  });

  check('one day losing several bookings at once is announced only when seen again', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.page = date => (date === FRIDAY ? NO_TABLE : undefined);
    box.gbar.days['2026-12-28'].push(booking(4));
    // Other days are announced as usual, and the day keeps its bookings in the app.
    assert.match(await box.poll(notifier, '2026-12-25T10:05:00Z'), /Suddenly empty/);
    assert.deepEqual(kinds(box), ['new 4']);
    assert.equal(box.readData('schedule.json').days[FRIDAY].bookings.length, 2);

    // A glitch: the bookings are back, so the next empty page is a first look again.
    box.gbar.page = undefined;
    await box.poll(notifier, '2026-12-25T10:10:00Z');
    box.gbar.page = date => (date === FRIDAY ? NO_TABLE : undefined);
    await box.poll(notifier, '2026-12-25T10:15:00Z');
    assert.deepEqual(kinds(box), ['new 4']);

    await box.poll(notifier, '2026-12-25T10:20:00Z');
    assert.deepEqual(kinds(box), ['new 4', 'cancelled 1', 'cancelled 2']);
    assert.deepEqual(box.readData('schedule.json').days[FRIDAY].bookings, []);
  });

  check('the poll and the summary of 20:00 are not two looks', { now: '2026-12-25T17:56:00Z' }, async box => {
    const notifier = await box.startNotifier();
    box.gbar.page = () => NO_TABLE;
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary skipped/);
    assert.deepEqual(box.telegram.to('hers'), []);
    await box.poll(notifier, '2026-12-25T18:05:00Z');
    assert.deepEqual(kinds(box), ['cancelled 1', 'cancelled 2', 'cancelled 3']);
  });

  check('a second look counts only a few minutes later', { now: '2026-12-25T10:01:00Z' }, async box => {
    const notifier = await box.startNotifier({ POLL_INTERVAL_MINUTES: '2' });
    box.gbar.page = () => NO_TABLE;
    await box.poll(notifier, '2026-12-25T10:04:00Z');
    await box.poll(notifier, '2026-12-25T10:06:00Z');
    assert.deepEqual(kinds(box), []);
    await box.poll(notifier, '2026-12-25T10:10:00Z');
    assert.equal(kinds(box).length, 3);
  });

  check('Telegram or GBar never answering does not stop the checks', {}, async box => {
    const notifier = await box.startNotifier();
    box.telegram.hangs = true;
    box.gbar.days[FRIDAY].push(booking(4));
    await box.poll(notifier, '2026-12-25T10:05:00Z', /Failed to send new booking/);
    box.telegram.hangs = false;
    box.gbar.days[FRIDAY].push(booking(5));
    await box.poll(notifier, '2026-12-25T10:10:00Z', /Found 1 new/);
    assert.equal(box.telegram.to('hers').length, 1);

    box.gbar.page = () => 'drip';
    await box.poll(notifier, '2026-12-25T10:15:00Z', /Error: .*не завершилась/);
    box.gbar.page = undefined;
    box.gbar.days[FRIDAY].push(booking(6));
    await box.poll(notifier, '2026-12-25T10:20:00Z', /Found 1 new/);
    assert.deepEqual(kinds(box), ['new 4', 'new 5', 'new 6']);
  });

  check('a client name with special characters does not break a message', { now: '2026-12-25T17:56:00Z' }, async box => {
    const notifier = await box.startNotifier();
    box.gbar.days['2026-12-28'] = [booking(3, '10:00 - 11:30', 'А &lt;b&gt; &amp; Б'), booking(4, '14:00 - 15:00', 'В &lt;3')];
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary sent/);
    const [added, changed, summary] = box.telegram.to('hers');
    assert.match(added, /👤 В &lt;3$/);
    assert.match(changed, /👤 Клієнтка 3 → А &lt;b&gt; &amp; Б$/);
    assert.match(summary, /— А &lt;b&gt; &amp; Б\n/);
  });

  const services = box => Object.fromEntries(Object.values(box.readData('schedule.json').days)
    .flatMap(day => day.bookings.map(b => [b.id, b.service])));
  const readServices = (box, count) => until(() => box.gbar.detailsAsked.length >= count, () => `${count} details, not ${box.gbar.detailsAsked}`);

  check('services: read once, a few at a time, again after a change or a day, and never announced', {}, async box => {
    const BOTH = 'Моделювання брів, Фарбування брів або вій';
    box.gbar.days['2026-12-29'] = [5, 6, 7, 8].map(id => booking(id, '10:00 - 11:00', undefined, BOTH));
    const notifier = await box.startNotifier();
    await readServices(box, 5);
    await box.poll(notifier, '2026-12-25T10:05:00Z');
    await box.poll(notifier, '2026-12-25T10:10:00Z');
    assert.deepEqual(box.gbar.detailsAsked, ['1', '2', '3', '5', '6', '7', '8']);
    assert.deepEqual([services(box)[1], services(box)[8]], ['Моделювання брів', BOTH]);

    // A new time: read again. The new booking's service is there right after its announcement.
    box.gbar.days[FRIDAY] = [booking(1, '10:30 - 12:00'), booking(2, '12:00 - 13:00'), booking(4, '16:00 - 17:00')];
    await box.poll(notifier, '2026-12-25T10:15:00Z');
    await box.poll(notifier, '2026-12-25T10:20:00Z');
    assert.deepEqual(box.gbar.detailsAsked.slice(7).sort(), ['1', '4']);
    assert.equal(box.readData('schedule.json').changes[0].booking.service, 'Моделювання брів');
    assert.deepEqual(kinds(box), ['new 4', 'changed 1']);
    const sent = box.telegram.messages.length;
    assert.ok(!box.telegram.messages.some(m => m.text.includes('Моделювання')));

    // Only the service changes: seen a day later, also after a restart, and nobody is told.
    await notifier.stop();
    box.gbar.days['2026-12-28'][0].service = 'Вечірній ТОП';
    const again = await box.startNotifier({ TEST_TELEGRAM_CHAT_ID: '' });
    await box.poll(again, '2026-12-25T10:25:00Z');
    assert.equal(box.gbar.detailsAsked.length, 9);
    await box.poll(again, '2026-12-26T10:25:00Z');
    await box.poll(again, '2026-12-26T10:30:00Z');
    assert.equal(services(box)[3], 'Вечірній ТОП');
    assert.equal(box.telegram.messages.length, sent);
    assert.deepEqual(kinds(box), []);
    assert.equal(box.gbar.logins, 0);
    assert.deepEqual(box.gbar.unexpected, []);
  });

  const table = rows => ({ success: true, data: `<table class="table-master-issue">${rows}</table>` });
  const FAILURES = {
    'an error and an answer that never ends': [500, 'drip'],
    'an expired session and another page': ['login', '<html>Увійти</html>'],
    'a refusal and no table': [{ success: false }, { success: true, data: '<p>Нова сторінка</p>' }],
    // No services at all is not a failure, but no reason to forget the old one either.
    'other columns and an empty table': [table('<tr><th>ID</th><th>Послуга</th></tr><tr><td>1</td><td>Щось</td></tr>'),
      table('<tr><th>ID</th><th>Назва</th></tr><tr><td></td><td>Сумарна тривалість</td></tr>')],
  };
  for (const [name, answers] of Object.entries(FAILURES)) {
    check(`services: ${name} mean one quiet attempt an hour, and the last known service stays`, {}, async box => {
      const notifier = await box.startNotifier();
      await readServices(box, 3);
      for (const [i, answer] of answers.entries()) {
        box.gbar.details = () => answer;
        box.gbar.days[FRIDAY] = [booking(1, `10:0${i + 1} - 11:30`)];
        await box.poll(notifier, `2026-12-25T${11 + i}:${20 + 10 * i}:00Z`);
        await readServices(box, 4 + i);
        if (answer === 'drip') await until(() => /pausing for an hour: canceled/.test(notifier.log), 'the time limit');
        await box.poll(notifier, `2026-12-25T${11 + i}:${25 + 10 * i}:00Z`);
        assert.equal(box.gbar.detailsAsked.length, 4 + i);
        assert.equal(services(box)[1], 'Моделювання брів');
      }
      assert.deepEqual(kinds(box), ['cancelled 2', 'changed 1', 'changed 1']);
      assert.deepEqual(box.telegram.to('maksym').filter(text => text.includes('⚠️')), []);
      assert.equal(box.gbar.logins, 0);
      assert.deepEqual(box.gbar.unexpected, []);
    });
  }

  check('services: the 20:00 summary does not wait for them', { now: '2026-12-25T17:56:00Z' }, async box => {
    box.gbar.details = () => 'drip';
    const notifier = await box.startNotifier();
    await until(() => /pausing for an hour/.test(notifier.log), 'the first attempt');
    box.gbar.days[FRIDAY].push(booking(4, '21:00 - 22:00'));
    box.setClock('2026-12-26T17:59:58.800Z');
    await until(() => (notifier.log.match(/pausing for an hour/g) ?? []).length === 2, 'the second attempt');
    assert.ok(notifier.log.indexOf('Evening summary sent') > 0);
    assert.ok(notifier.log.indexOf('Evening summary sent') < notifier.log.lastIndexOf('pausing for an hour'));
  });

  const paid = (date, pay, service = 'Вечірній ТОП', category) => ({ date, pay, service, category });
  const readEarnings = (box, count) => until(() => box.gbar.salaryAsked.length >= count, () => `${count} salary pages, not ${box.gbar.salaryAsked}`);
  const earningsDone = /Earnings updated|Could not read the earnings/;
  const earningsAlerts = box => box.telegram.messages.filter(m => m.text.includes('Заробіток'));

  check('earnings: services and products count, payouts do not, and no client is kept', {}, async box => {
    box.gbar.salary = [
      paid('2026-11-02', 87.5, 'Коктейльний ТОП'),
      paid('2026-12-24', 350, 'Ламінування вій', 'Брови та вії'),
      paid('2026-12-24', 300, 'Дитячий мейк ТОП', 'Дитячий макіяж'),
      paid('2026-12-24', 900, 'Майстер-клас "Мейк для себе Ізі" ТОП', 'Додаткові матеріали'),
      { ...paid('2026-12-24', 200, 'Щось нове', 'Нова категорія'), quantity: 2 },
      { date: '2026-12-24', product: 'Туш для вій', pay: 35.5 },
      { date: '2026-12-20', payout: true, pay: 7777 },
    ];
    const notifier = await box.startNotifier();
    await until(() => earningsDone.test(notifier.log), 'the first reading, soon after the start');
    assert.deepEqual(box.gbar.salaryAsked, ['2026-11-01 2026-12-25']);
    const { readAt, rows } = box.readData('earnings.json');
    assert.ok(readAt.startsWith('2026-12-25T10:0'));
    assert.deepEqual(rows, [
      { date: '2026-11-02', service: 'Коктейльний ТОП', quantity: 1, pay: 87.5 },
      { date: '2026-12-24', service: 'Ламінування вій', quantity: 1, pay: 350 },
      { date: '2026-12-24', service: 'Дитячий мейк ТОП', quantity: 1, pay: 300 },
      { date: '2026-12-24', service: 'Майстер-клас "Мейк для себе Ізі" ТОП', quantity: 1, pay: 900 },
      { date: '2026-12-24', service: 'Щось нове Нова категорія', quantity: 2, pay: 200 },
      { date: '2026-12-24', quantity: 1, pay: 35.5 },
    ]);
    assert.equal(fs.statSync(box.data('earnings.json')).mode & 0o077, 0);
    assert.deepEqual(earningsAlerts(box), []);
    assert.doesNotMatch(notifier.log, /87\.5|350|Ламінування|Таємна|Туш/);
    assert.ok(!box.telegram.messages.some(m => /350|Таємна/.test(m.text)));
  });

  check('earnings: deductions, a monthly pay and unknown kinds count as in GBar', {}, async box => {
    const roll = 'worker-balance-salaryroll';
    box.gbar.salary = [
      paid('2026-12-24', 500),
      { date: '2026-12-24', product: 'Туш для вій', pay: 35.5 },
      { date: '2026-12-01', label: 'Зарплата за месяц', rowClass: ` ${roll}`, pay: 120.5 },
      { date: '2026-12-20', label: 'Компенсація товарів майстрами', rowClass: 'worker-balance-salary-fine', pay: -1234 },
      { date: '2026-12-21', label: 'Премія', rowClass: 'worker-balance-bonus', pay: 70 },
      { date: '2026-12-22', payout: true, pay: 7777 },
    ];
    const notifier = await box.startNotifier();
    await until(() => /Earnings updated/.test(notifier.log), 'the first reading');
    assert.deepEqual(box.readData('earnings.json').rows, [
      { date: '2026-12-24', service: 'Вечірній ТОП', quantity: 1, pay: 500 },
      { date: '2026-12-24', quantity: 1, pay: 35.5 },
      { date: '2026-12-01', other: 'Зарплата за місяць', quantity: 1, pay: 120.5 },
      { date: '2026-12-20', other: 'Компенсація товарів', quantity: 1, pay: -1234 },
      { date: '2026-12-21', other: 'Премія', quantity: 1, pay: 70 },
    ]);
    assert.deepEqual(earningsAlerts(box), []);
  });

  check('earnings: once an evening, after the summary, which never waits for them', { now: '2026-12-25T17:51:00Z' }, async box => {
    box.gbar.salary = [paid('2026-12-24', 100)];
    const notifier = await box.startNotifier();
    await until(() => earningsDone.test(notifier.log), 'the first reading');
    await box.poll(notifier, '2026-12-25T17:55:00Z');
    assert.equal(box.gbar.salaryAsked.length, 1);

    box.gbar.salary.push(paid('2026-12-25', 200));
    box.gbar.salaryPage = () => 'drip';
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary sent[^]*attempt 1 of 3/);
    box.gbar.salaryPage = undefined;
    await box.poll(notifier, '2026-12-25T18:30:00Z', earningsDone);
    assert.equal(box.readData('earnings.json').rows.length, 2);
    for (const time of ['25T18:35', '25T19:00', '25T21:55', '25T22:00', '25T22:05', '26T10:00', '26T17:55']) {
      await box.poll(notifier, `2026-12-${time}:00Z`);
    }
    assert.equal(box.gbar.salaryAsked.length, 3);
    await box.poll(notifier, '2026-12-26T18:00:00Z', earningsDone);
    assert.equal(box.gbar.salaryAsked.length, 4);
    assert.deepEqual(box.gbar.unexpected, []);
  });

  check('earnings: a first reading just before 20:00 does not hold up the check and the summary', { now: '2026-12-25T17:59:30Z' }, async box => {
    box.gbar.salaryPage = () => 'drip';
    const notifier = await box.startNotifier();
    await readEarnings(box, 1);
    const log = await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary sent/);
    assert.match(log, /Polling for booking changes/);
    // A stuck turn is let go after a while, with an error.
    assert.doesNotMatch(notifier.log, /Error:/);
    assert.doesNotMatch(notifier.log, earningsDone);
    assert.equal(box.gbar.salaryAsked.length, 1);
  });

  check('earnings: a reading that could not be saved is tried again', { now: '2026-12-25T17:51:00Z' }, async box => {
    box.gbar.salary = [paid('2026-12-24', 100)];
    const notifier = await box.startNotifier();
    await until(() => earningsDone.test(notifier.log), 'the first reading');
    // Nothing can be written over a folder.
    fs.rmSync(box.data('earnings.json'));
    fs.mkdirSync(box.data('earnings.json'));
    const log = await box.poll(notifier, '2026-12-25T18:00:00Z', earningsDone);
    assert.match(log, /attempt 1 of 3/);
    assert.doesNotMatch(log, /Earnings updated/);
    fs.rmdirSync(box.data('earnings.json'));
    await box.poll(notifier, '2026-12-25T18:30:00Z', /Earnings updated/);
    assert.equal(box.readData('earnings.json').rows.length, 1);
    assert.deepEqual(earningsAlerts(box), []);
  });

  check('earnings: a restart does not read them again', { now: '2026-12-25T18:02:00Z' }, async box => {
    const first = await box.startNotifier({ TELEGRAM_BOOKINGS: 'off' });
    await until(() => earningsDone.test(first.log), 'the first reading');
    await first.stop();
    const second = await box.startNotifier({ TELEGRAM_BOOKINGS: 'off' });
    await box.poll(second, '2026-12-25T18:05:00Z');
    assert.equal(box.gbar.salaryAsked.length, 1);
  });

  const STRANGE = {
    'an error, an expired session and another page': [500, 'login', '<html>Увійти</html>'],
    'a refusal, an answer without the page and everything gone': [{ success: false }, { success: true }, { total: 0, gone: true }],
  };
  for (const [name, answers] of Object.entries(STRANGE)) {
    check(`earnings: ${name} mean three quiet attempts an evening, no login, and the last numbers stay`, { now: '2026-12-25T17:51:00Z' }, async box => {
      box.gbar.salary = [paid('2026-12-24', 100)];
      const notifier = await box.startNotifier();
      await until(() => earningsDone.test(notifier.log), 'the first reading');
      const before = box.readData('earnings.json');
      for (const [i, time] of ['18:00', '18:30', '19:00'].entries()) {
        box.gbar.salaryPage = () => {
          if (answers[i].gone) box.gbar.salary = [];
          return answers[i];
        };
        await box.poll(notifier, `2026-12-25T${time}:00Z`, new RegExp(`attempt ${i + 1} of 3`));
        await box.poll(notifier, `2026-12-25T${time.slice(0, 3)}${Number(time.slice(3)) + 10}:00Z`);
      }
      for (const time of ['25T19:30', '25T22:30', '26T10:00']) await box.poll(notifier, `2026-12-${time}:00Z`);
      assert.equal(box.gbar.salaryAsked.length, 4);
      assert.deepEqual(box.readData('earnings.json'), before);
      assert.deepEqual(earningsAlerts(box), []);
      assert.equal(box.gbar.logins, 0);
    });
  }

  check('earnings: a sum that differs from GBar keeps the last numbers and sends one alert without amounts', { now: '2026-12-25T17:51:00Z' }, async box => {
    box.gbar.salary = [paid('2026-12-24', 10400.5), paid('2026-12-24', 1000)];
    // Rounding, and thousands with a space.
    box.gbar.salaryPage = () => ({ total: '11\u00a0401' });
    const notifier = await box.startNotifier();
    await until(() => /Earnings updated/.test(notifier.log), 'the first reading');
    const before = box.readData('earnings.json');

    // A row that can't be read: counted by GBar, not by us.
    box.gbar.salaryPage = undefined;
    box.gbar.salary.push({ ...paid('2026-12-25', 432), when: 'скоро' });
    await box.poll(notifier, '2026-12-25T18:00:00Z', /attempt 1 of 3/);
    box.gbar.salaryPage = () => ({ total: '11,832.5' });
    await box.poll(notifier, '2026-12-25T18:30:00Z', /attempt 2 of 3/);
    box.gbar.salaryPage = () => ({ total: '' });
    await box.poll(notifier, '2026-12-26T18:00:00Z', /attempt 1 of 3/);
    assert.deepEqual(box.readData('earnings.json'), before);
    const alerts = earningsAlerts(box);
    assert.deepEqual(alerts.map(m => m.chat_id), ['maksym']);
    assert.match(alerts[0].text, /не збігається з «Нараховано»/);
    assert.doesNotMatch(alerts[0].text, /\d/);
    assert.doesNotMatch(notifier.log, /432|11.?[48]\d\d/);

    // Fixed, and broken again: that is a new alert.
    box.gbar.salaryPage = undefined;
    box.gbar.salary.pop();
    await box.poll(notifier, '2026-12-26T18:30:00Z', /Earnings updated/);
    box.gbar.salaryPage = () => ({ total: 1 });
    await box.poll(notifier, '2026-12-27T18:00:00Z', /attempt 1 of 3/);
    assert.equal(earningsAlerts(box).length, 2);
  });

  check('earnings: without a test chat the alert is only logged', {}, async box => {
    box.gbar.salaryPage = () => ({ total: 5 });
    const notifier = await box.startNotifier({ TEST_TELEGRAM_CHAT_ID: '' });
    await until(() => /attempt 1 of 3.*не збігається/.test(notifier.log), 'the line in the log');
    assert.deepEqual(box.telegram.messages, []);
    assert.ok(!fs.existsSync(box.data('earnings.json')));
  });

  check('earnings: the year changes', { now: '2026-12-31T17:56:00Z' }, async box => {
    box.gbar.salary = ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map(date => paid(date, 100));
    fs.writeFileSync(box.data('earnings.json'), JSON.stringify({ readAt: '2026-12-30T18:00:05Z', rows: [] }));
    const notifier = await box.startNotifier();
    await box.poll(notifier, '2026-12-31T18:00:00Z', earningsDone);
    await box.poll(notifier, '2026-12-31T22:00:00Z');
    await box.poll(notifier, '2026-12-31T22:05:00Z');
    await box.poll(notifier, '2027-01-01T18:00:00Z', earningsDone);
    assert.deepEqual(box.gbar.salaryAsked, ['2026-11-01 2026-12-31', '2026-12-01 2027-01-01']);
    assert.deepEqual(box.readData('earnings.json').rows.map(row => row.date), ['2026-12-01', '2026-12-31', '2027-01-01']);
    // November is no longer in the evening reading: its last one stays.
    assert.deepEqual(box.readData('earnings-months.json').months, { '2026-11': [{ date: '2026-11-30', service: 'Вечірній ТОП', quantity: 1, pay: 100 }] });
  });

  check('earnings: the older months come one request a check, never with a login or in the way of a booking', { isFirstDay: true }, async box => {
    box.gbar.salary = [paid('2025-07-01', 4321), paid('2026-03-05', 200), paid('2026-12-24', 100)];
    const notifier = await box.startNotifier();
    await until(() => earningsDone.test(notifier.log), 'the first reading');
    await box.poll(notifier, '2026-12-25T10:05:00Z', /Old earnings read: 2026/);
    box.gbar.salaryPage = () => 'login';
    await box.poll(notifier, '2026-12-25T10:10:00Z', /old earnings of 2025 .attempt 1 of 3/);
    box.gbar.salaryPage = () => 'drip';
    box.gbar.days[FRIDAY].push(booking(4, '21:00 - 22:00'));
    await box.poll(notifier, '2026-12-25T10:15:00Z', /Found 1 new[^]*old earnings of 2024/);
    assert.deepEqual(box.gbar.salaryAsked, ['2026-11-01 2026-12-25', '2026-01-01 2026-10-31', '2025-01-01 2025-12-31', '2024-01-01 2024-12-31']);
    assert.deepEqual(kinds(box), ['new 4']);
    assert.equal(box.gbar.logins, 0);
    assert.deepEqual(earningsAlerts(box), []);
    assert.doesNotMatch(notifier.log, /4321/);
  });

  check('a changed page title gives one alert that says what to look at', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.title = 'Мої <b>візити';
    for (const minute of ['05', '10', '15', '20', '25']) await box.poll(notifier, `2026-12-25T10:${minute}:00Z`);
    const alerts = box.telegram.to('maksym').filter(text => text.includes('Помилка скрапера'));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /5 помилок поспіль/);
    assert.match(alerts[0], /«Мої &lt;b&gt;візити», а має бути «Записи до мене»/);
    assert.match(alerts[0], /BOOKINGS_TITLE у src\/scraper\.ts/);
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.deepEqual(kinds(box), []);
    assert.equal(box.gbar.logins, 0);
  });

  check('an expired session means one login, and the new session survives a restart', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.sessions.clear();
    box.gbar.days[FRIDAY].push(booking(4));
    await box.poll(notifier, '2026-12-25T10:05:00Z', /Found 1 new/);
    assert.equal(box.gbar.logins, 1);
    await notifier.stop();
    await box.startNotifier();
    assert.equal(box.gbar.logins, 1);
    assert.equal(box.telegram.to('hers').length, 1);
  });

  check('a rejected password is tried once, with one alert', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.sessions.clear();
    box.gbar.password = 'changed';
    await box.poll(notifier, '2026-12-25T10:05:00Z', /Cookie refresh failed/);
    for (const minute of ['10', '15', '20']) await box.poll(notifier, `2026-12-25T10:${minute}:00Z`, /not retrying until restart/);
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Evening summary skipped/);
    assert.equal(box.gbar.logins, 1);
    assert.equal(box.telegram.to('maksym').filter(text => text.includes('Не вдалося увійти')).length, 1);
    assert.deepEqual(box.telegram.to('hers'), []);
  });

  check('logins that give a useless session back off', {}, async box => {
    const notifier = await box.startNotifier();
    box.gbar.sessions.clear();
    box.gbar.uselessSessions = true;
    await box.poll(notifier, '2026-12-25T10:05:00Z', /Retrying poll[^]*Error:/);
    await box.poll(notifier, '2026-12-25T10:10:00Z', /Login backoff/);
    assert.equal(box.gbar.logins, 1);
    await box.poll(notifier, '2026-12-25T10:15:00Z', /Retrying poll[^]*Error:/);
    await box.poll(notifier, '2026-12-25T10:20:00Z', /Login backoff/);
    assert.equal(box.gbar.logins, 2);
    assert.equal(box.telegram.to('maksym').filter(text => text.includes('Не вдалося увійти')).length, 1);
  });

  check('a data folder that cannot be written neither repeats messages nor stops polling', {}, async box => {
    const notifier = await box.startNotifier();
    fs.chmodSync(box.data(''), 0o500);
    try {
      box.gbar.days[FRIDAY].push(booking(4));
      await box.poll(notifier, '2026-12-25T10:05:00Z');
      await box.poll(notifier, '2026-12-25T10:10:00Z');
      assert.equal(box.telegram.to('hers').length, 1);
      assert.match(notifier.log, /Could not write schedule\.json/);
    } finally {
      fs.chmodSync(box.data(''), 0o700);
    }
    await box.poll(notifier, '2026-12-25T10:15:00Z');
    assert.deepEqual(kinds(box), ['new 4']);
    assert.equal(box.telegram.to('hers').length, 1);
  });

  check('TELEGRAM_BOOKINGS=off silences bookings but not alerts', { now: '2026-12-25T17:51:00Z' }, async box => {
    const notifier = await box.startNotifier({ TELEGRAM_BOOKINGS: 'off' });
    box.gbar.days[FRIDAY].push(booking(4));
    await box.poll(notifier, '2026-12-25T17:55:00Z');
    box.gbar.sessions.clear();
    box.gbar.password = 'changed';
    await box.poll(notifier, '2026-12-25T18:00:00Z', /Cookie refresh failed/);
    assert.deepEqual(box.telegram.to('hers'), []);
    assert.deepEqual(kinds(box), ['new 4']);
    assert.ok(box.telegram.to('maksym').some(text => text.includes('Не вдалося увійти')));
  });

  check('the structure check goes out once per server, masked, to the test chat', {}, async box => {
    await (await box.startNotifier()).stop();
    await (await box.startNotifier()).stop();
    const reports = box.telegram.to('maksym').filter(text => text.includes('Перевірка сторінки'));
    assert.equal(reports.length, 1);
    assert.match(reports[0], /2\. Дата час: 9999-99-99 99:99 - 99:99/);
    assert.match(reports[0], /4\. \(без назви\): xxxxxxx/);
    assert.doesNotMatch(reports[0], /Клієнтка|2026/);
  });

  check('without a test chat the structure check is only logged', {}, async box => {
    const notifier = await box.startNotifier({ TEST_TELEGRAM_CHAT_ID: '' });
    await until(() => notifier.log.includes('Перевірка сторінки'), 'the report in the log');
    assert.deepEqual(box.telegram.messages, []);
  });
});

// Not beside the others: it changes the clock of this process.
it('services: 16 requests on the first day and 16 on a normal one', async t => {
  const { Services } = require('../dist/services');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'services-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T22:00:00Z') });
  const bookings = Array.from({ length: 16 }, (_, i) => ({ ...booking(i), rawDate: '2026-12-28' }));
  let asked = 0;
  const services = new Services(async () => [`Послуга ${asked++}`], path.join(dir, 'services.json'), 0);
  const perDay = [];
  for (let day = 0; day < 3; day++) {
    const before = asked;
    for (let poll = 0; poll < 288; poll++) {
      const beforePoll = asked;
      await services.update(bookings);
      assert.ok(asked - beforePoll <= 5);
      t.mock.timers.tick(5 * 60_000);
    }
    perDay.push(asked - before);
  }
  assert.deepEqual(perDay, [16, 16, 16]);
});
