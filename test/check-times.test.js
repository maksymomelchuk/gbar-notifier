// When GBar is read and what that means for the notifications: the real notifier process, taken
// through whole days tick by tick on a fake clock, and the rule for "GBar doesn't answer".
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const { createBox, until } = require('./support/box');
const { addDays, kyivDate, kyivInstant, kyivTime } = require('../dist/app/dates');
const { buildSchedule, widgetData } = require('../dist/app/schedule');
const { summaryMessage } = require('../dist/app/messages');

const MIN = 60_000;
const DAY = '2026-12-25';
const at = (date, time) => kyivInstant(date, time);
const booking = (id, time = '10:00 - 11:30', client = `Клієнтка ${id}`) => ({ id: String(id), time, client, service: 'Моделювання брів' });
const emptyPage = { text: '<p>Немає записів</p>' };

function check(name, { start = at(DAY, '12:01'), ...options }, run) {
  it(name, async () => {
    const box = await createBox({ now: start.toISOString(), ...options });
    const { gbar } = box;
    gbar.days = { [DAY]: [booking(1), booking(2, '12:00 - 13:00')], [addDays(DAY, 3)]: [booking(3)] };
    fs.writeFileSync(box.data('earnings-months.json'), '{"months":{},"emptyYear":"2026"}');
    fs.writeFileSync(box.data('earnings.json'), JSON.stringify({ readAt: new Date(start - 60_000).toISOString(), rows: [] }));
    const requests = () => gbar.asked.length + gbar.detailsAsked.length + gbar.salaryAsked.length + gbar.unexpected.length;
    try {
      await run(Object.assign(box, {
        requests,
        kinds: () => box.readData('schedule.json').changes.map(c => `${c.kind} ${c.booking.id}`),
        async started() {
          const notifier = await box.startNotifier();
          await box.tick(notifier);
          return notifier;
        },
        hers: () => box.telegram.to('hers'),
        /** One tick, and the days it asked for. */
        async at(notifier, time, date = DAY) {
          const from = gbar.asked.length;
          await box.tick(notifier, at(date, time).toISOString());
          return gbar.asked.slice(from);
        },
        /** Every tick after `from` up to `to`. Returns what each one that asked for anything asked for, by Kyiv time. */
        async ticks(notifier, from, to, onTick = () => {}) {
          const asked = [];
          for (let t = Math.floor(from / (5 * MIN)) * 5 * MIN + 5 * MIN; t <= to; t += 5 * MIN) {
            const now = new Date(t);
            await onTick(now);
            const [before, all] = [gbar.asked.length, requests()];
            await box.tick(notifier, now.toISOString());
            if (requests() > all) asked.push({ now, time: kyivTime(now), days: gbar.asked.slice(before), all: requests() - all });
          }
          return asked;
        },
      }));
    } finally {
      await box.close();
    }
  });
}

const next = (date, count) => Array.from({ length: count }, (_, i) => addDays(date, i));
/** Two bookings on each day from yesterday on. */
const fillDays = gbar => next(addDays(DAY, -1), 9).forEach((date, i) => (gbar.days[date] = [booking(100 + 2 * i), booking(101 + 2 * i, '14:00 - 15:00')]));
const total = asked => asked.reduce((sum, { all }) => sum + all, 0);
const EIGHT = next(DAY, 8);
const TWO = next(DAY, 2);

describe('check times', { concurrency: 8 }, () => {
  check('a whole day costs at most 700 requests, each at its time', { start: at(addDays(DAY, -1), '23:51') }, async box => {
    // Sixteen bookings, whose services are read once a day.
    fillDays(box.gbar);
    const notifier = await box.started();
    const changes = {
      '09:05': () => box.gbar.days[DAY].push(booking(1)),
      '13:20': () => box.gbar.days[addDays(DAY, 4)].push(booking(2)),
      // The one change that makes a 5-minute check look at the other days too.
      '16:40': () => box.gbar.days[addDays(DAY, 1)].pop(),
    };
    const messages = [];
    const sent = () => box.hers().length;
    let before = sent();
    const asked = await box.ticks(notifier, at(addDays(DAY, -1), '23:55'), at(DAY, '23:55'), now => {
      if (sent() > before) messages.push([kyivTime(new Date(now - 5 * MIN)), sent() - before]);
      before = sent();
      changes[kyivTime(now)]?.();
    });
    const count = total(asked);
    console.log(`Requests in a whole day: ${count}`);
    assert.ok(count <= 700 && count >= 650, String(count));
    assert.deepEqual(asked[0].time, '03:00');
    assert.equal(asked[0].all, 1);
    assert.deepEqual([asked[1].time, asked.at(-1).time, asked.length], ['06:00', '23:55', 1 + 18 * 12]);
    for (const { time, days } of asked.slice(1)) {
      assert.deepEqual(days, /:[03]0$/.test(time) || time === '16:40' ? EIGHT : TWO, time);
    }
    assert.deepEqual(messages, [['09:05', 1], ['13:30', 1], ['16:40', 1], ['20:00', 1]]);
    assert.equal(box.gbar.salaryAsked.length, 1);
    assert.equal(box.gbar.logins, 0);
    assert.deepEqual(box.gbar.unexpected, []);
  });

  check('a day with 5 visits costs at most 690 requests, and the marks announce nothing', { start: at(addDays(DAY, -1), '23:51') }, async box => {
    const { gbar } = box;
    fillDays(gbar);
    gbar.days[DAY] = ['09:00', '11:00', '13:00', '15:00', '17:00'].map((time, i) => booking(i + 1, time));
    const notifier = await box.started();
    const finishedAt = { '10:35': 0, '12:30': 1, '14:35': 2, '16:35': 3, '18:35': 4 };
    const [hers, maksyms] = [box.hers().length, box.telegram.to('maksym').length];
    const asked = await box.ticks(notifier, at(addDays(DAY, -1), '23:55'), at(DAY, '23:55'), now => {
      const visit = finishedAt[kyivTime(now)];
      if (visit === undefined) return;
      gbar.days[DAY][visit].done = true;
      gbar.salary.push({ date: DAY, service: 'Денний ТОП', pay: 4321 });
    });
    const count = total(asked);
    console.log(`Requests in a day with 5 visits: ${count}`);
    assert.ok(count <= 690, String(count));
    assert.equal(gbar.salaryAsked.length, 6);
    assert.equal(box.readData('earnings.json').rows.length, 5);
    // Only the summary.
    assert.deepEqual([box.hers().length - hers, box.telegram.to('maksym').length - maksyms, box.kinds(), gbar.logins], [1, 0, [], 0]);
    assert.doesNotMatch(notifier.log, /4321/);
  });

  check('right after the update: saved files without the mark, and visits that are finished already', {}, async box => {
    const before = await box.started();
    await before.stop();
    const files = ['bookings.json', 'schedule.json'].map(name => fs.readFileSync(box.data(name), 'utf-8'));
    assert.doesNotMatch(files.join(), /isFinished/);
    fs.rmSync(box.data('finished-visits.json'), { force: true });
    const sent = box.telegram.messages.length;
    const asked = box.gbar.salaryAsked.length;

    for (const visit of box.gbar.days[DAY]) visit.done = true;
    box.gbar.salary.push({ date: DAY, service: 'Денний ТОП', pay: 100 });
    const notifier = await box.started();
    await box.at(notifier, '12:05');
    // Two visits were waiting, so one more look.
    await box.at(notifier, '12:10');
    await box.at(notifier, '12:15');
    assert.equal(box.gbar.salaryAsked.length, asked + 2);
    assert.deepEqual(box.kinds(), []);
    assert.deepEqual(box.hers(), []);
    // The greeting to the test chat that every start sends.
    assert.equal(box.telegram.messages.length, sent + 1);
    assert.doesNotMatch(fs.readFileSync(box.data('schedule.json'), 'utf-8'), /isFinished|done/);
  });

  check('a change of today or tomorrow is found within 5 minutes, of another day at the half hour', {}, async box => {
    const notifier = await box.started();
    box.gbar.days[addDays(DAY, 1)] = [booking(4)];
    box.gbar.days[addDays(DAY, 2)] = [booking(5)];
    assert.deepEqual(await box.at(notifier, '12:05'), TWO);
    assert.deepEqual(box.kinds(), ['new 4']);
    assert.deepEqual(await box.at(notifier, '12:25'), TWO);
    assert.deepEqual(await box.at(notifier, '12:30'), EIGHT);
    assert.deepEqual(box.kinds(), ['new 4', 'new 5']);
    assert.equal(box.hers().length, 2);
  });

  check('a booking moved from tomorrow to a day further ahead, and back, is a change and not a cancellation', {}, async box => {
    const [tomorrow, friday] = [addDays(DAY, 1), addDays(DAY, 7)];
    box.gbar.days[tomorrow] = [booking(4), booking(5, '15:00 - 16:00')];
    const notifier = await box.started();
    box.gbar.days[friday] = [box.gbar.days[tomorrow].pop()];
    assert.deepEqual(await box.at(notifier, '12:05'), EIGHT);
    assert.deepEqual(box.kinds(), ['changed 5']);
    box.gbar.days[tomorrow].push(box.gbar.days[friday].pop());
    assert.deepEqual(await box.at(notifier, '12:10'), EIGHT);
    assert.deepEqual(box.kinds(), ['changed 5', 'changed 5']);
    assert.deepEqual(box.readData('schedule.json').days[friday].bookings, []);
    assert.deepEqual(await box.at(notifier, '12:15'), TWO);
    assert.ok(box.hers().every(text => text.includes('Змінені записи (1)')));
  });

  check('empty pages on a 5-minute check do not cancel the only booking of today and tomorrow', {}, async box => {
    box.gbar.days[DAY].pop();
    const notifier = await box.started();
    box.gbar.page = () => emptyPage;
    await box.at(notifier, '12:05');
    box.gbar.page = undefined;
    await box.at(notifier, '12:10');
    assert.deepEqual(box.kinds(), []);
    // The same booking really cancelled: the other days show that GBar works, so it is announced at once.
    box.gbar.days[DAY] = [];
    await box.at(notifier, '12:15');
    assert.deepEqual(box.kinds(), ['cancelled 1']);
  });

  check('a booking is gone, and the other days cannot be read: nothing is announced until they can', {}, async box => {
    const notifier = await box.started();
    box.gbar.days[DAY].pop();
    box.gbar.page = date => (TWO.includes(date) ? undefined : 500);
    await box.at(notifier, '12:05');
    assert.deepEqual(box.kinds(), []);
    box.gbar.page = undefined;
    await box.at(notifier, '12:10');
    assert.deepEqual(box.kinds(), ['cancelled 2']);
  });

  check('a day further ahead that is suddenly empty or fails gets its second look after 5 minutes', {}, async box => {
    const [monday, tuesday] = [addDays(DAY, 3), addDays(DAY, 4)];
    box.gbar.days[monday].push(booking(4, '15:00 - 16:00'));
    const notifier = await box.started();
    box.gbar.page = date => ({ [monday]: emptyPage, [tuesday]: 500 })[date];
    await box.at(notifier, '12:30');
    assert.deepEqual(box.kinds(), []);
    // Back again: only a glitch.
    box.gbar.page = undefined;
    assert.deepEqual(await box.at(notifier, '12:35'), [...TWO, monday, tuesday]);
    assert.deepEqual(await box.at(notifier, '12:40'), TWO);
    assert.deepEqual([box.kinds(), box.hers()], [[], []]);

    box.gbar.page = date => (date === monday ? emptyPage : undefined);
    await box.at(notifier, '13:00');
    assert.deepEqual(box.kinds(), []);
    await box.at(notifier, '13:05');
    assert.deepEqual(box.kinds(), ['cancelled 3', 'cancelled 4']);
    assert.deepEqual(await box.at(notifier, '13:10'), TWO);
  });

  check('20:00: one full check is enough for the summary, which comes once, also if a day fails', { start: at(DAY, '19:51') }, async box => {
    const [tomorrow, monday] = [addDays(DAY, 1), addDays(DAY, 3)];
    box.gbar.days[tomorrow] = [booking(4)];
    const notifier = await box.started();
    await box.at(notifier, '19:55');
    box.gbar.days[tomorrow].push(booking(5, '15:00 - 16:00'));
    box.gbar.page = date => (date === monday ? 500 : undefined);
    assert.deepEqual(await box.at(notifier, '20:00'), EIGHT);
    const [added, summary, ...more] = box.hers();
    assert.match(added, /Нові записи \(1\)/);
    assert.match(summary, /Розклад на найближчі дні[^]*Клієнтка 4[^]*15:00 - 16:00 — Клієнтка 5/);
    assert.doesNotMatch(summary, /Клієнтка [123]\b/);
    assert.deepEqual(more, []);
    await box.ticks(notifier, at(DAY, '20:00'), at(DAY, '21:00'));
    assert.equal(box.hers().length, 2);
    await box.at(notifier, '20:00', tomorrow);
    assert.equal(box.hers().length, 3);
  });

  check('20:00: a check that is still running does not cost the summary', { start: at(DAY, '19:51') }, async box => {
    const notifier = await box.started();
    box.gbar.page = date => (date === DAY ? 'drip' : undefined);
    box.setClock(new Date(at(DAY, '19:55') - 500).toISOString());
    await until(() => box.gbar.asked.length === 10, 'the check that hangs');
    box.gbar.page = undefined;
    await box.poll(notifier, at(DAY, '20:00').toISOString(), /Evening summary sent/);
    assert.match(notifier.log, /не завершилась[^]*Evening summary sent/);
    assert.equal(box.hers().length, 1);
  });

  check('the night: one page at 3:00, and what changed is announced at 6:00', { start: at(DAY, '23:41') }, async box => {
    const [saturday, last] = [addDays(DAY, 1), addDays(DAY, 8)];
    box.gbar.days[saturday] = [booking(4), booking(5, '15:00 - 16:00')];
    box.gbar.days[addDays(DAY, 9)] = [booking(8)];
    const notifier = await box.started();
    const evening = await box.ticks(notifier, at(DAY, '23:41'), at(DAY, '23:55'));
    assert.deepEqual(evening.map(({ days }) => days), [TWO, TWO, TWO]);
    const sent = box.telegram.messages.length;

    box.gbar.days[saturday] = [booking(4, '10:30 - 12:00'), booking(6, '18:00 - 19:00')];
    box.gbar.days[addDays(DAY, 3)].push(booking(7));
    box.gbar.days[last] = [booking(9)];
    const night = await box.ticks(notifier, at(DAY, '23:55'), at(saturday, '05:55'));
    assert.deepEqual(night.map(({ time, all }) => [time, all]), [['03:00', 1]]);
    assert.equal(box.telegram.messages.length, sent);
    // Not read yet, so not shown as a free day.
    const early = buildSchedule(box.readData('schedule.json'), at(saturday, '05:59'));
    assert.deepEqual(early.days.map(day => day.date), next(saturday, 7));

    assert.deepEqual(await box.at(notifier, '06:00', saturday), next(saturday, 8));
    assert.deepEqual(box.kinds(), ['new 6', 'new 7', 'cancelled 5', 'changed 4']);
    assert.equal(box.telegram.messages.length, sent + 3);
    const morning = buildSchedule(box.readData('schedule.json'), at(saturday, '06:01'));
    assert.deepEqual([morning.days.length, morning.days.at(-1).bookings.map(b => b.id)], [8, ['9']]);
    box.gbar.days[last].push(booking(10));
    await box.at(notifier, '06:30', saturday);
    assert.equal(box.kinds().at(-1), 'new 10');
    assert.equal(box.gbar.logins, 0);
  });

  for (const [name, breakGBar] of Object.entries({
    'an error': gbar => (gbar.page = () => 500),
    'an answer that never ends': gbar => (gbar.page = () => 'drip'),
    'an expired session': gbar => gbar.sessions.clear(),
  })) {
    check(`the page of 3:00 fails with ${name}: once more at 3:30, no login, no alert`, { start: at(DAY, '23:51') }, async box => {
      const notifier = await box.started();
      const saturday = addDays(DAY, 1);
      const sent = box.telegram.messages.length;
      breakGBar(box.gbar);
      const tries = () => (notifier.log.match(/could not keep the session alive/g) ?? []).length;
      const at330 = [];
      await box.ticks(notifier, at(DAY, '23:55'), at(saturday, '05:55'), now => at330.push([kyivTime(now), tries()]));
      const first = at330.find(([, n]) => n === 1)[0];
      const second = at330.find(([, n]) => n === 2)[0];
      assert.deepEqual([first, second, tries()], ['03:05', '03:35', 2]);
      assert.equal(box.gbar.logins, 0);
      assert.equal(box.telegram.messages.length, sent);
      assert.doesNotMatch(notifier.log, /Error:/);
    });
  }

  check('it works again at 3:30: nothing more that night', { start: at(DAY, '23:51') }, async box => {
    const notifier = await box.started();
    box.gbar.page = () => 500;
    await box.at(notifier, '03:00', addDays(DAY, 1));
    box.gbar.page = undefined;
    const rest = await box.ticks(notifier, at(addDays(DAY, 1), '03:00'), at(addDays(DAY, 1), '05:55'));
    assert.deepEqual(rest.map(({ time, all }) => [time, all]), [['03:30', 1]]);
  });

  check('starts at night: a page at most, no login, no messages, and nothing is lost', { start: at(DAY, '23:41') }, async box => {
    const saturday = addDays(DAY, 1);
    box.gbar.days[saturday] = [booking(4)];
    await (await box.started()).stop();
    const sent = box.telegram.messages.length;
    box.gbar.days[saturday] = [booking(6, '18:00 - 19:00')];

    box.setClock(at(saturday, '01:02').toISOString());
    let before = box.requests();
    let notifier = await box.started();
    assert.equal(box.requests() - before, 1);
    // That was too early to last until 6:00.
    assert.deepEqual((await box.ticks(notifier, at(saturday, '01:02'), at(saturday, '04:00'))).map(({ time }) => time), ['03:00']);
    await notifier.stop();

    box.setClock(at(saturday, '04:31').toISOString());
    before = box.requests();
    notifier = await box.started();
    assert.deepEqual(await box.ticks(notifier, at(saturday, '04:31'), at(saturday, '05:55')), []);
    assert.equal(box.requests() - before, 1);
    await notifier.stop();

    // The session is gone, and its file too: the login waits for the morning.
    box.gbar.sessions.clear();
    fs.rmSync(box.data('session.json'));
    box.setClock(at(saturday, '05:01').toISOString());
    notifier = await box.started();
    await box.ticks(notifier, at(saturday, '05:01'), at(saturday, '05:55'));
    assert.deepEqual([box.gbar.logins, box.telegram.messages.length], [0, sent]);
    assert.deepEqual(box.kinds(), []);

    // The login browser is a process of its own, which a tick doesn't wait for.
    await box.poll(notifier, at(saturday, '06:00').toISOString(), /Found 1 cancelled/);
    await box.tick(notifier);
    assert.equal(box.gbar.logins, 1);
    assert.deepEqual(box.kinds(), ['new 6', 'cancelled 4']);
    assert.equal(box.hers().length, 2);
    await box.at(notifier, '06:05', saturday);
    assert.equal(box.hers().length, 2);
  });

  for (const [name, before, keptAt, gap] of [
    // In March 3:00 doesn't exist, in October it comes twice.
    ['March', '2027-03-27', '04:00', 5], ['October', '2027-10-30', '03:00', 7],
  ]) {
    check(`the clocks change in ${name}: one page in the night, less than 6 hours without a request, 6:00 is 6:00`, { start: at(before, '23:41') }, async box => {
      const sunday = addDays(before, 1);
      box.gbar.days = { [sunday]: [booking(1)] };
      const notifier = await box.started();
      await box.at(notifier, '23:55', before);
      box.gbar.days[sunday].push(booking(2, '14:00 - 15:00'));
      const asked = await box.ticks(notifier, at(before, '23:55'), at(sunday, '06:30'));
      assert.deepEqual(asked.map(({ time, days }) => [time, days.length]),
        [[keptAt, 1], ['06:00', 8], ...['06:05', '06:10', '06:15', '06:20', '06:25'].map(time => [time, 2]), ['06:30', 8]]);
      assert.equal(Math.round((asked[1].now - at(before, '23:55')) / (60 * MIN)), gap);
      const times = [at(before, '23:55'), ...asked.map(({ now }) => now)];
      assert.ok(times.every((time, i) => !i || time - times[i - 1] < 6 * 60 * MIN));
      assert.deepEqual(box.kinds(), ['new 2']);
      assert.equal(box.gbar.logins, 0);
    });
  }

  check('5 failed checks in a row still alert, across the night too', { start: at(DAY, '23:41') }, async box => {
    const notifier = await box.started();
    const alerts = () => box.telegram.to('maksym').filter(text => text.includes('Помилка скрапера')).length;
    box.gbar.page = () => 500;
    await box.ticks(notifier, at(DAY, '23:41'), at(addDays(DAY, 1), '06:00'));
    assert.equal(alerts(), 0);
    await box.at(notifier, '06:05', addDays(DAY, 1));
    assert.equal(alerts(), 1);
  });
});

describe('"GBar does not answer"', () => {
  /**
   * The file as the notifier would have it, minute by minute, if checks took 20 seconds and those for
   * which `works` says no failed. It starts a day before `date`.
   */
  function* minutes(date, works = () => true) {
    const file = { days: {}, changes: [] };
    for (let t = at(addDays(date, -1), '00:00').getTime(); t <= at(date, '23:59'); t += MIN) {
      yield { file, now: new Date(t) };
      const tick = new Date(t);
      if (t % (5 * MIN) || kyivTime(tick) < '06:00') continue;
      for (const [i, day] of next(kyivDate(tick), 8).entries()) {
        if ((i < 2 || t % (30 * MIN) === 0) && works(tick, i)) file.days[day] = { readAt: new Date(t + 20_000).toISOString(), bookings: [] };
      }
    }
  }
  function fileAt(wanted, works) {
    for (const { file, now } of minutes(kyivDate(wanted), works)) if (now >= wanted) return file;
  }
  /** The Kyiv times at which the notice appears and goes away again on this day. */
  function notices(date, works) {
    const seen = [];
    let shown = false;
    for (const { file, now } of minutes(date, works)) {
      if (kyivDate(now) < date) continue;
      const { near, others } = buildSchedule(file, now).checks;
      const late = [near, others].some(check => now >= new Date(check.lateAt));
      if (late !== shown) seen.push(kyivTime(now));
      shown = late;
    }
    return seen;
  }
  const noon = at(DAY, '12:00');

  it('never appears while GBar answers, day and night, also when the clocks change', () => {
    for (const date of [DAY, '2027-07-01', '2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31', '2027-11-01']) {
      assert.deepEqual(notices(date), [], date);
    }
  });

  it('appears about 30 minutes after the last answer for today and tomorrow', () => {
    assert.deepEqual(notices(DAY, tick => tick < noon || tick >= at(DAY, '15:00')), ['12:26', '15:01']);
    // Only tomorrow's page fails.
    assert.deepEqual(notices(DAY, (tick, i) => i !== 1 || tick < noon), ['12:26']);
  });

  it('appears about an hour and a half after the last answer for another day', () => {
    assert.deepEqual(notices(DAY, (tick, i) => i !== 5 || tick < noon), ['13:01']);
  });

  it('in the morning it waits until the checks had their time', () => {
    const saturday = addDays(DAY, 1);
    const outage = from => tick => tick < at(DAY, from);
    // GBar went silent just before the night, or at night: nobody can know before the morning.
    for (const from of ['23:35', '23:40', '23:55']) assert.deepEqual(notices(saturday, outage(from)), ['06:30'], from);
    assert.deepEqual(notices(saturday, tick => tick < at(DAY, '23:59') || kyivTime(tick) >= '06:15'), []);
    // Silent since the evening: that was known before midnight and stays true.
    assert.deepEqual(notices(DAY, outage('21:00')), ['21:26']);
    assert.deepEqual(notices(saturday, outage('21:00')), ['00:00']);
  });

  it('the summary and the widget go by today and tomorrow', () => {
    const now = at(DAY, '20:01');
    const isOff = (tick, i) => i < 2 || tick < at(DAY, '15:00');
    assert.doesNotMatch(summaryMessage(buildSchedule(fileAt(now, isOff), now), now).body, /не відповідає/);
    assert.match(summaryMessage(buildSchedule(fileAt(now, tick => tick < at(DAY, '19:00')), now), now).body, /^GBar не відповідає\. Дані станом на 25 грудня, 18:55$/);
    const later = at(DAY, '12:29');
    assert.equal(widgetData(buildSchedule(fileAt(later), later), DAY).updatedAt, new Date(+at(DAY, '12:25') + 20_000).toISOString());
  });
});

// Not beside the others: it changes the clock of this process.
it('two empty readings that are only moments apart are one look', async t => {
  const box = await createBox();
  t.after(() => box.close());
  const now = at(DAY, '12:00').getTime();
  t.mock.timers.enable({ apis: ['Date'], now });
  const store = new (box.require('store.js').default)(box.data('bookings.json'));
  store.update({ [DAY]: [1, 2].map(id => ({ ...booking(id), date: DAY, rawDate: DAY })) });
  assert.deepEqual(store.unconfirmedEmptyDays({ [DAY]: [] }), [DAY]);
  t.mock.timers.setTime(now + 2 * MIN);
  assert.deepEqual(store.unconfirmedEmptyDays({ [DAY]: [] }), [DAY]);
  t.mock.timers.setTime(now + 5 * MIN);
  assert.deepEqual(store.unconfirmedEmptyDays({ [DAY]: [] }), []);
});
