// The real notifier process against a fake GBar, a fake Telegram and a clock the test sets.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const { createBox, until } = require('./support/box');

const FRIDAY = '2026-12-25';
const booking = (id, time = '10:00 - 11:30', client = `Клієнтка ${id}`) => ({ id: String(id), time, client, service: 'Манікюр' });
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
    assert.deepEqual(added.booking, { id: '4', start: '16:00', end: '17:00', client: 'Клієнтка 4', service: 'Манікюр' });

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
    assert.match(reports[0], /2\. Дата: 9999-99-99 99:99 - 99:99/);
    assert.match(reports[0], /4\. Послуги: xxxxxxx/);
    assert.doesNotMatch(reports[0], /Клієнтка|Манікюр|2026/);
  });

  check('without a test chat the structure check is only logged', {}, async box => {
    const notifier = await box.startNotifier({ TEST_TELEGRAM_CHAT_ID: '' });
    await until(() => notifier.log.includes('Перевірка сторінки'), 'the report in the log');
    assert.deepEqual(box.telegram.messages, []);
  });
});
