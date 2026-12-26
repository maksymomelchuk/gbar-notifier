// What the notifier reads of her pay and what it keeps, check by check: the real reader against the
// pages of the fake GBar. The clock is the time given to each check, so weeks pass at once.
const assert = require('node:assert/strict');
const { it, mock } = require('node:test');
const fs = require('fs');
const { createBox } = require('./support/box');
const { kyivInstant, kyivTime } = require('../dist/app/dates');

const paid = (date, pay = 100) => ({ date, pay, service: 'Вечірній ТОП' });
const kept = (date, pay = 100) => ({ date, service: 'Вечірній ТОП', quantity: 1, pay });
const NOVEMBER_ON = '2026-11-01 2026-12-25';
const YEARS = ['2026-01-01 2026-10-31', '2025-01-01 2025-12-31', '2024-01-01 2024-12-31', '2023-01-01 2023-12-31'];

function check(name, run) {
  it(name, async () => {
    const box = await createBox();
    const { gbar } = box;
    const log = [];
    for (const kind of ['log', 'error']) mock.method(console, kind, (...text) => log.push(text.join(' ')));
    const alerts = [];
    const scraper = new (box.require('scraper.js').default)({ baseUrl: gbar.url, cookieString: 'gbar_session=good' });
    const start = () => new (box.require('earnings.js').EarningsReader)((from, to) => scraper.fetchSalary(from, to), async text => alerts.push(text) > 0);
    let reader = start();
    const at = (iso, bookings) => reader.update(new Date(iso), bookings);
    try {
      await run({
        box, gbar, log, alerts, at,
        restart: () => (reader = start()),
        /** A check every 5 minutes. Returns the pages asked for. */
        async checks(from, count) {
          const before = gbar.salaryAsked.length;
          for (let i = 0; i < count; i++) {
            const asked = gbar.salaryAsked.length;
            await at(Date.parse(from) + i * 5 * 60_000);
            assert.ok(gbar.salaryAsked.length <= asked + 1, 'at most one request a check');
          }
          return gbar.salaryAsked.slice(before);
        },
        months: () => box.readData('earnings-months.json').months,
        /** As if the notifier had saved this before it was started. */
        saved(name, data) {
          fs.writeFileSync(box.data(name), JSON.stringify(data));
          reader = start();
        },
      });
    } finally {
      mock.restoreAll();
      await box.close();
    }
  });
}

check('the first day: a year a check, back to a year without pay, and then nothing more', async ({ box, gbar, log, alerts, checks, months, restart }) => {
  gbar.salary = [paid('2024-05-14', 4321), paid('2025-07-31'), paid('2025-08-01'), paid('2026-10-31'), paid('2026-11-01'), paid('2026-12-24'),
    { date: '2025-07-15', payout: true, pay: 7777 }];
  assert.deepEqual(await checks('2026-12-25T10:00:00Z', 30), [NOVEMBER_ON, ...YEARS]);
  const { emptyYear } = box.readData('earnings-months.json');
  assert.equal(emptyYear, '2023');
  assert.deepEqual(Object.keys(months()).sort().filter(month => months()[month].length), ['2024-05', '2025-07', '2025-08', '2026-10']);
  assert.deepEqual(months()['2025-07'], [kept('2025-07-31')]);
  // Read and without work, unlike a month that is missing.
  assert.deepEqual(months()['2024-04'], []);
  assert.equal(Object.keys(months()).length, 34);
  assert.equal(fs.statSync(box.data('earnings-months.json')).mode & 0o077, 0);
  assert.doesNotMatch(fs.readFileSync(box.data('earnings-months.json'), 'utf-8') + log.join(), /Таємна|7777/);
  assert.doesNotMatch(log.join(), /4321|Вечірній/);
  assert.deepEqual(alerts, []);

  restart();
  assert.deepEqual(await checks('2026-12-25T13:00:00Z', 5), []);
  // The evening: one request, as before.
  assert.deepEqual(await checks('2026-12-25T18:00:00Z', 30), [NOVEMBER_ON]);
});

check('1 January: November becomes old as it was last read, without a request', async ({ gbar, checks, months, saved }) => {
  saved('earnings-months.json', { months: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}`, []])), emptyYear: '2025' });
  gbar.salary = [paid('2026-11-30', 100), paid('2026-12-31', 200)];
  await checks('2026-12-30T18:00:00Z', 1);
  // A late correction is still seen in December.
  gbar.salary[0].pay = 150;
  await checks('2026-12-31T18:00:00Z', 1);
  assert.equal(months()['2026-11'], undefined);
  assert.deepEqual(await checks('2026-12-31T21:55:00Z', 3), []);
  assert.deepEqual(months()['2026-11'], [kept('2026-11-30', 150)]);
  gbar.salary[0].pay = 999;
  assert.deepEqual(await checks('2027-01-01T18:00:00Z', 5), ['2026-12-01 2027-01-01']);
  assert.deepEqual(months()['2026-11'], [kept('2026-11-30', 150)]);
  // February: December follows, still without another request.
  assert.deepEqual(await checks('2027-02-01T10:00:00Z', 3), []);
  assert.deepEqual(months()['2026-12'], [kept('2026-12-31', 200)]);
});

check('two months off: the month that was read to its end is kept, the unfinished one is read again, the rest stays', async ({ gbar, checks, months, saved }) => {
  const old = Object.fromEntries(['01', '02', '03', '04', '05', '06', '07', '08'].map(m => [`2026-${m}`, [kept(`2026-${m}-02`, 1)]]));
  saved('earnings-months.json', { months: old, emptyYear: '2025' });
  saved('earnings.json', { readAt: '2026-10-10T17:00:05Z', rows: [kept('2026-09-30', 2), kept('2026-10-09', 3)] });
  gbar.salary = [paid('2026-08-02', 50), paid('2026-09-30', 50), paid('2026-10-09', 50), paid('2026-10-30', 60), paid('2026-12-01', 70)];
  assert.deepEqual(await checks('2026-12-20T10:00:00Z', 10), ['2026-01-01 2026-10-31']);
  assert.deepEqual(months(), { ...old, '2026-09': [kept('2026-09-30', 2)], '2026-10': [kept('2026-10-09', 50), kept('2026-10-30', 60)] });
  assert.deepEqual(await checks('2026-12-20T18:00:00Z', 10), ['2026-11-01 2026-12-20']);
});

check('a gap over the turn of the year costs one request for each year', async ({ gbar, checks, months, saved }) => {
  gbar.salary = [paid('2026-09-02'), paid('2026-10-05')];
  saved('earnings-months.json', { months: { '2026-09': [kept('2026-09-02')] }, emptyYear: '2025' });
  saved('earnings.json', { readAt: '2026-11-10T18:00:05Z', rows: [kept('2026-10-05')] });
  assert.deepEqual(await checks('2027-04-05T09:00:00Z', 10), ['2027-01-01 2027-02-28', '2026-01-01 2026-12-31']);
  assert.ok(months()['2027-02'] && months()['2026-12']);
  assert.equal(months()['2026-10'].length, 1);
});

check('a year that does not add up: one alert without amounts, three attempts a day, the others are read', async ({ gbar, log, alerts, checks, months }) => {
  gbar.salary = [paid('2024-05-14'), paid('2025-07-01', 4321), paid('2026-03-01'), paid('2026-12-24')];
  gbar.salaryPage = from => (from.startsWith('2025') ? { total: 8765 } : undefined);
  const asked = await checks('2026-12-25T07:00:00Z', 100);
  assert.deepEqual([asked.length, asked.filter(a => a.startsWith('2025')).length], [7, 3]);
  assert.deepEqual([months()['2025-07'], months()['2024-05'].length, months()['2026-03'].length], [undefined, 1, 1]);
  assert.deepEqual((await checks('2026-12-26T07:00:00Z', 100)), Array(3).fill(YEARS[1]));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /^Заробіток за 2025 рік не прочитано: .*не збігається з «Нараховано»/);
  assert.doesNotMatch(alerts[0].replace('2025', ''), /\d/);
  assert.doesNotMatch(log.join(), /4321|8765/);
  gbar.salaryPage = undefined;
  assert.deepEqual(await checks('2026-12-27T07:00:00Z', 20), [YEARS[1]]);
  assert.equal(months()['2025-07'].length, 1);
});

check('GBar is away: at most three years with three attempts each a day, and no alert', async ({ box, gbar, alerts, checks }) => {
  gbar.salary = [paid('2026-12-24')];
  await checks('2026-12-25T07:00:00Z', 1);
  gbar.salaryPage = () => 500;
  assert.equal((await checks('2026-12-25T07:05:00Z', 120)).length, 9);
  assert.deepEqual(alerts, []);
  assert.ok(!fs.existsSync(box.data('earnings-months.json')));
});

check('rows of other dates are not saved', async ({ gbar, alerts, checks, box }) => {
  gbar.salary = [paid('2026-12-24')];
  await checks('2026-12-25T07:00:00Z', 1);
  // The date in the row is not the one that was asked for.
  gbar.salary.push({ ...paid('2026-03-01'), when: '1 січень 2020 13:30' });
  await checks('2026-12-25T07:05:00Z', 1);
  assert.match(alerts[0], /рядки за інші дати/);
  assert.ok(!fs.existsSync(box.data('earnings-months.json')));
});

check('old months that cannot be saved do not touch the evening reading', async ({ box, gbar, checks, log }) => {
  gbar.salary = [paid('2026-10-05'), paid('2026-12-24')];
  fs.mkdirSync(box.data('earnings-months.json'));
  const asked = await checks('2026-12-25T17:30:00Z', 10);
  assert.equal(asked.filter(a => a === NOVEMBER_ON).length, 2);
  assert.ok(box.readData('earnings.json').readAt.startsWith('2026-12-25T18:00'));
  assert.match(log.join(), /Could not read the old earnings of 2026/);
});

check('one request at a time, also when the last one takes long', async ({ gbar, at }) => {
  gbar.salaryPage = () => 'drip';
  at('2026-12-25T10:00:00Z');
  await at('2026-12-25T10:40:00Z');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(gbar.salaryAsked.length, 1);
});

check('what is still to be paid comes with the same page, and only as GBar shows it', async ({ box, gbar, alerts, log, checks, restart }) => {
  gbar.salary = [paid('2026-10-01', 5000), paid('2026-12-03', 9000), { date: '2026-10-31', payout: true, pay: 4000 },
    { date: '2026-12-14', payout: true, pay: 3000 }, { date: '2026-12-14', payout: true, pay: 1000.5 }];
  const read = async page => {
    fs.rmSync(box.data('earnings.json'), { force: true });
    restart();
    gbar.salaryPage = page && (() => page);
    assert.deepEqual(await checks('2026-12-25T10:00:00Z', 1), [NOVEMBER_ON]);
    const { rows, balance, payouts } = box.readData('earnings.json');
    assert.deepEqual(rows, [kept('2026-12-03', 9000)]);
    return [balance, payouts?.length];
  };
  // October is not on the page, and still in GBar's figure.
  assert.deepEqual(await read(), [5999.5, 2]);
  assert.deepEqual(box.readData('earnings.json').payouts, [{ date: '2026-12-14', pay: 3000 }, { date: '2026-12-14', pay: 1000.5 }]);
  assert.deepEqual(await read({ balance: '-5.5' }), [-5.5, 2]);
  assert.deepEqual(await read({ balance: '12345.6' }), [12345.6, 2]);
  for (const balance of ['', '—', '12 345', '1,234.5', '5 або 6']) assert.deepEqual(await read({ balance }), [undefined, 2], balance);
  assert.deepEqual(await read({ paid: 1 }), [5999.5, undefined]);
  assert.deepEqual(await read({ paid: '' }), [5999.5, undefined]);
  assert.deepEqual(alerts, []);
  assert.doesNotMatch(log.join(), /5999|3000|1000/);
});

check('services of the old months lose their category too', async ({ gbar, checks, months }) => {
  const names = [['Експрес пакет', 'Пакети послуг'], ["Денний Дейлі Б'юті", 'Пакети'], ['Коктейльний Препаті Сет топ майстер', 'Пакети']];
  gbar.salary = names.map(([service, category]) => ({ date: '2025-07-01', pay: 100, service, category }));
  await checks('2026-12-25T10:00:00Z', 5);
  assert.deepEqual(months()['2025-07'].map(row => row.service), names.map(([service]) => service));
});

const DAY = '2026-12-25';
/** The bookings of a check, of which these are finished. */
const visits = ids => ({ [DAY]: [{ id: 'later' }, ...ids.map(id => ({ id, isFinished: true }))] });
/** Yesterday evening is read, and so are the older months. */
const usual = saved => {
  saved('earnings-months.json', { months: {}, emptyYear: '2026' });
  saved('earnings.json', { readAt: '2026-12-24T18:00:05Z', rows: [kept('2026-12-24')] });
};
/** A check every 5 minutes from one Kyiv time to another, with the visits finished by then. Returns when GBar was asked. */
async function day({ gbar, at }, from, to, finishedAt, before = () => {}) {
  const asked = [];
  for (let t = kyivInstant(DAY, from).getTime(); t <= kyivInstant(DAY, to); t += 5 * 60_000) {
    const time = kyivTime(new Date(t));
    before(time);
    const count = gbar.salaryAsked.length;
    await at(t, visits(Object.keys(finishedAt).filter(id => finishedAt[id] <= time)));
    assert.ok(gbar.salaryAsked.length <= count + 1, 'at most one request a check');
    if (gbar.salaryAsked.length > count) asked.push(time);
  }
  return asked;
}
const EVENING = '20:00';

check('a finished visit is read at once, two in one check cost one request and one more to be sure, and the evening stays', async context => {
  const { box, gbar, saved, alerts, log } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24')];
  const pay = { '11:35': 1, '13:05': 2 };
  const asked = await day(context, '10:00', '21:30', { 1: '11:35', 2: '13:05', 3: '13:05' }, time => {
    for (let i = 0; i < (pay[time] ?? 0); i++) gbar.salary.push(paid('2026-12-25', 4321));
  });
  assert.deepEqual(asked, ['11:35', '13:05', '13:10', EVENING]);
  assert.equal(box.readData('earnings.json').rows.length, 4);
  assert.deepEqual(alerts, []);
  assert.doesNotMatch(log.join(), /4321|Вечірній/);
});

check('of two visits only one is paid: the next check reads once more, also after a restart', async context => {
  const { box, gbar, saved, restart } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24')];
  const pay = ['11:35', '11:40', '14:15', '14:20'];
  const finished = { 1: '11:35', 2: '11:35', 3: '14:00', 4: '14:10' };
  const asked = await day(context, '10:00', '15:00', finished, time => {
    if (pay.includes(time)) gbar.salary.push(paid('2026-12-25'));
    if (time === '11:40') restart();
  });
  assert.deepEqual(asked, ['11:35', '11:40', '14:00', '14:05', '14:10', '14:15', '14:20']);
  assert.equal(box.readData('earnings.json').rows.length, 5);
});

check('a good reading after a visit ends the trouble of the evening: the next one is told again', async context => {
  const { gbar, saved, alerts, checks } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24'), paid('2026-12-25')];
  gbar.salaryPage = () => ({ total: 9876 });
  assert.deepEqual(await day(context, '20:00', '20:25', { 1: '20:15' }, time => {
    if (time === '20:15') gbar.salaryPage = undefined;
  }), ['20:00', '20:15']);
  assert.equal(alerts.length, 1);
  gbar.salaryPage = () => ({ total: 9876 });
  assert.equal((await checks('2026-12-26T18:00:00Z', 20)).length, 3);
  assert.equal(alerts.length, 2);
});

check('pay that comes 15 minutes after the mark is found then, and pay that never comes costs five requests', async context => {
  const { gbar, saved } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24')];
  const asked = await day(context, '10:00', '15:00', { 1: '11:35', 2: '13:00' }, time => {
    if (time === '11:50') gbar.salary.push(paid('2026-12-25'));
  });
  assert.deepEqual(asked, ['11:35', '11:40', '11:45', '11:50', '13:00', '13:05', '13:10', '13:15', '13:20']);
});

check('failures after a visit are quiet, keep the last numbers and leave the evening its three attempts', async context => {
  const { box, gbar, saved, alerts, log } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24'), paid('2026-12-25')];
  const before = box.readData('earnings.json');
  gbar.salaryPage = () => ({ total: 9876 });
  assert.equal((await day(context, '18:50', '19:55', { 1: '18:55' })).length, 5);
  assert.deepEqual([box.readData('earnings.json'), alerts], [before, []]);
  assert.match(log.join(), /after a visit: .*не збігається/);
  assert.doesNotMatch(log.join(), /9876/);
  gbar.salaryPage = () => 'login';
  assert.deepEqual(await day(context, '20:00', '20:55', { 1: '18:55' }, time => {
    if (time === '20:50') gbar.salaryPage = undefined;
  }), ['20:00', '20:30']);
  assert.deepEqual(await day(context, '21:00', '22:30', { 1: '18:55' }), ['21:00']);
  assert.equal(box.readData('earnings.json').rows.length, 2);
});

check('a restart does not read again for a visit, also if its pay never came, but goes on waiting for one', async context => {
  const { gbar, saved, restart } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24'), paid('2026-12-25')];
  assert.deepEqual(await day(context, '11:30', '11:40', { 1: '11:35' }), ['11:35']);
  restart();
  assert.deepEqual(await day(context, '11:45', '13:05', { 1: '11:35', 2: '13:00' }), ['13:00', '13:05']);
  restart();
  assert.deepEqual(await day(context, '13:10', '14:00', { 1: '11:35', 2: '13:00' }), ['13:10', '13:15', '13:20']);
  restart();
  assert.deepEqual(await day(context, '14:05', '15:00', { 1: '11:35', 2: '13:00' }), []);
});

check('a visit finished at 20:40 is read then, and yesterday is over at midnight', async context => {
  const { gbar, saved, checks } = context;
  usual(saved);
  gbar.salary = [paid('2026-12-24')];
  const asked = await day(context, '19:50', '23:55', { 1: '20:40', 2: '23:55' }, time => {
    if (time === '20:40') gbar.salary.push(paid('2026-12-25'));
  });
  assert.deepEqual(asked, [EVENING, '20:40', '23:55']);
  assert.deepEqual(await checks('2026-12-26T04:00:00Z', 10), []);
});

check('without the mark only the evening is read', async context => {
  usual(context.saved);
  context.gbar.salary = [paid('2026-12-24'), paid('2026-12-25')];
  assert.deepEqual(await day(context, '06:00', '23:55', {}), [EVENING]);
});
