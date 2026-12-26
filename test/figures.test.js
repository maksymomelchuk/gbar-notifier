// The numbers of the earnings screen, worked out by the page's own code.
const assert = require('node:assert/strict');
const { it, before } = require('node:test');

let figures;
let money;
let exactMoney;
before(async () => {
  ({ figures, money, exactMoney } = await import('../public/earnings-figures.js'));
});
const row = (date, pay, service = 'Вечірній ТОП') => ({ date, pay, service, quantity: 1 });
const plain = value => JSON.parse(JSON.stringify(value).replaceAll('\u00a0', ' '));

it('products are one entry among the services, part of the total and not of the number of services', () => {
  const rows = [row('2026-12-24', 100), row('2026-12-24', 150), row('2026-12-10', 200, 'Денний ТОП'),
    { date: '2026-12-24', pay: 40.4, quantity: 1 }, { date: '2026-12-01', pay: 200, quantity: 2 }];
  const view = figures({ readAt: '2026-12-24T18:00:05Z', rows }, new Date('2026-12-25T10:00:00Z'));
  assert.deepEqual(view.sources.map(s => [s.name, s.pay, s.quantity]),
    [['Вечірній ТОП', 250, 2], ['Продаж товарів', 240.4, 3], ['Денний ТОП', 200, 1]]);
  assert.deepEqual([view.total.pay, view.total.count], [690.4, 3]);
  // Only a product was sold: not a free day.
  assert.equal(view.days[0].kind, 'worked');
  assert.equal(view.days[1].kind, 'free');
  assert.equal(plain(money(12345.5)), '12 346 ₴');
});

const SOON = 'незабаром після закриття візиту в GBar';
it('says what the numbers cover: by day, in the evening, and after a reading in the daytime', () => {
  const at = (readAt, now) => {
    const { status, recent, todayComes, daysLate } = figures({ readAt, rows: [] }, new Date(now));
    return [status, recent.label, todayComes, daysLate];
  };
  assert.deepEqual(at('2026-12-24T18:00:05Z', '2026-12-25T10:00:00Z'), ['Станом на вчора, 20:00', 'Вчора', SOON, 0]);
  assert.deepEqual(at('2026-12-24T18:00:05Z', '2026-12-25T18:00:10Z'), ['Станом на вчора, 20:00', 'Вчора', 'скоро', 0]);
  assert.deepEqual(at('2026-12-25T18:00:05Z', '2026-12-25T18:01:00Z'), ['Станом на сьогодні, 20:00', 'Сьогодні', undefined, 0]);
  assert.deepEqual(at('2026-12-25T18:00:05Z', '2026-12-25T22:01:00Z'), ['Станом на вчора, 20:00', 'Вчора', SOON, 0]);
  assert.deepEqual(at('2026-12-25T09:00:00Z', '2026-12-25T10:00:00Z'), ['Станом на сьогодні, 11:00', 'Вчора', SOON, 0]);
  assert.deepEqual(at('2026-12-23T18:00:05Z', '2026-12-25T10:00:00Z'), ['Станом на 23 грудня, 20:00', '23 грудня', SOON, 1]);
});

it('names the next attempt, also while the evening still has some left', () => {
  const next = now => plain(figures({ readAt: '2026-12-23T18:00:05Z', rows: [] }, new Date(now)).nextTry);
  assert.equal(next('2026-12-25T10:00:00Z'), 'сьогодні о 20:00');
  assert.equal(next('2026-12-25T18:20:00Z'), 'скоро');
  assert.equal(next('2026-12-25T19:20:00Z'), 'завтра о 20:00');
});

it('on 1 January the previous month is December of the old year', () => {
  const earnings = { readAt: '2026-12-31T18:00:05Z', rows: [row('2026-11-30', 7), row('2026-12-28', 100), row('2026-12-31', 200)] };
  const now = new Date('2026-12-31T22:00:00Z');
  const january = figures(earnings, now);
  assert.deepEqual([january.month, january.before, january.total.isEmpty], ['2027-01', '2026-12', true]);
  assert.deepEqual([january.previousTotal.pay, january.recent.pay, january.week.pay], [300, 200, 300]);
  const december = figures(earnings, now, '2026-12');
  assert.deepEqual([december.span, december.total.pay, december.days.length], ['грудень 2026', 300, 31]);
  const evening = figures({ readAt: '2027-01-01T18:00:05Z', rows: [...earnings.rows, row('2027-01-01', 50)] }, new Date('2027-01-01T18:01:00Z'));
  assert.deepEqual([evening.span, evening.total.pay, evening.week.pay], ['1 січня', 50, 350]);
});

it('a month that nothing is known of gives way to this month', () => {
  const month = (chosen, now) => figures({ readAt: '2026-12-31T18:00:05Z', rows: [] }, new Date(now), chosen).month;
  assert.equal(month('2026-11', '2026-12-31T21:59:00Z'), '2026-11');
  assert.equal(month('2026-10', '2026-12-31T22:01:00Z'), '2027-01');
  assert.equal(month('2026-12', '2026-12-31T22:01:00Z'), '2026-12');
});

it('other pay is an entry of its own, a deduction stands apart, and neither is a service', () => {
  const rows = [row('2026-12-03', 500), { date: '2026-12-04', other: 'Зарплата за місяць', pay: 850, quantity: 1 },
    { date: '2026-12-04', pay: 40, quantity: 1 }, { date: '2026-12-05', other: 'Компенсація товарів', pay: -1234, quantity: 1 }];
  const view = figures({ readAt: '2026-12-24T18:00:05Z', rows }, new Date('2026-12-24T18:01:00Z'));
  assert.deepEqual(view.sources.map(s => [s.name, s.pay, s.isCounted]), [['Зарплата за місяць', 850, false], ['Вечірній ТОП', 500, true], ['Продаж товарів', 40, true]]);
  assert.deepEqual(view.deductions.map(s => [s.name, plain(money(s.pay))]), [['Компенсація товарів', '−1 234 ₴']]);
  assert.deepEqual([view.total.pay, view.total.count], [156, 1]);
  assert.equal(plain(money(-0.4)), '0 ₴');
});

it('a day, a week or a month at zero or below is never the best and is not compared', () => {
  const fine = (date, pay) => ({ date, other: 'Компенсація товарів', pay, quantity: 1 });
  const at = rows => figures({ readAt: '2026-12-24T18:00:05Z', rows }, new Date('2026-12-24T18:01:00Z'));
  const view = at([row('2026-11-03', 100), fine('2026-11-04', -300), row('2026-12-03', 50), row('2026-12-23', 100), fine('2026-12-23', -100), fine('2026-12-24', -900)]);
  assert.equal(view.best.date, '2026-12-03');
  assert.deepEqual(view.days.slice(22, 24).map(d => [d.kind, d.pay]), [['worked', 0], ['worked', -900]]);
  assert.deepEqual([view.total.pay, view.week.pay, view.recent.pay, view.ahead, view.previousTotal.pay], [-850, -900, -900, undefined, -200]);
  const only = at([fine('2026-12-24', -900)]);
  assert.deepEqual([only.best, only.sources.length, only.deductions.length], [undefined, 0, 1]);
});

it('compares with the previous month only when it is ahead', () => {
  const view = (december, day = 24) => figures({ readAt: `2026-12-${day}T18:00:05Z`, rows: [row('2026-11-05', 100), row('2026-11-28', 900), row('2026-12-03', december)] },
    new Date(`2026-12-${day}T18:01:00Z`)).ahead;
  assert.deepEqual(view(150), { more: 50, days: undefined, than: 'ніж за ці ж дні листопада' });
  assert.equal(view(90), undefined);
});

/** Every month from the first to the last, each with this pay. */
const oldMonths = (first, last, pay = 1000) => {
  const months = [];
  for (let [y, m] = first.split('-').map(Number); ;) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    if (month > last) return months;
    months.push({ month, pay, isEmpty: pay === 0 });
    if (++m > 12) [y, m] = [y + 1, 1];
  }
};
const december = { readAt: '2026-12-24T18:00:05Z', rows: [row('2026-11-05', 500), row('2026-12-03', 700)] };
const noon = new Date('2026-12-25T10:00:00Z');

it('a year has a total only with all its months, and the first year counts from the first day with pay', () => {
  const years = more => figures({ ...december, ...more }, noon).years.map(y => [y.year, y.isWhole, y.pay]);
  const all = [...oldMonths('2024-01', '2024-04', 0), ...oldMonths('2024-05', '2026-10')];
  assert.deepEqual(years({ months: all, since: '2024-05-14' }), [['2026', true, 11_200], ['2025', true, 12_000], ['2024', true, 8000]]);
  const gap = all.filter(m => m.month !== '2025-06');
  assert.deepEqual(years({ months: gap, since: '2024-05-14' })[1], ['2025', false, undefined]);
  assert.deepEqual(years({}), [['2026', false, undefined]]);
});

it('a month that was not read yet is never shown as one without work', () => {
  const months = [...oldMonths('2026-01', '2026-10').filter(m => m.month !== '2026-04'), { month: '2025-11', pay: 5, isEmpty: false }, { month: '2025-12', pay: 0, isEmpty: true }];
  const { years, isAllRead } = figures({ ...december, months }, noon);
  const place = month => years.flatMap(y => y.places).find(p => p.month === month);
  assert.deepEqual([place('2026-04').isShown, !!place('2026-04').isEmpty], [false, false]);
  assert.deepEqual([place('2025-12').isShown, place('2025-12').isEmpty], [true, true]);
  assert.deepEqual([place('2026-12').isThis, place('2026-12').pay, isAllRead], [true, 700, false]);
});

it('what is still to be paid is the figure of GBar, only on this month', () => {
  const view = (balance, payouts, month) => plain(figures({ ...december, balance, payouts }, noon, month)).balance;
  const paid = [{ date: '2026-11-30', pay: 900 }, { date: '2026-12-14', pay: 8000 }];
  assert.deepEqual(view(17708, paid), { kind: 'left', pay: 17708, paid: { pay: 8000, when: '14 грудня' } });
  assert.deepEqual(view(17708, paid.slice(0, 1)), { kind: 'left', pay: 17708 });
  assert.deepEqual(view(500, undefined), { kind: 'left', pay: 500 });
  const twice = [...paid, { date: '2026-12-14', pay: 100 }, { date: '2026-12-31', pay: 50 }];
  assert.deepEqual(view(-500, twice), { kind: 'ahead', pay: 500, paid: { pay: 8150, when: '14 і 31 грудня' } });
  for (const near of [10, 0, -5.5, -10]) assert.equal(view(near, paid).kind, 'settled');
  assert.equal(view(undefined, paid), undefined);
  assert.equal(view(17708, paid, '2026-11'), undefined);
  // A payout changes nothing in what was earned.
  assert.equal(figures({ ...december, balance: 1, payouts: paid }, noon).total.pay, 700);
});

it('during the day: today so far is shown, but never taken for a whole day', () => {
  const at = (readAt, now, rows) => figures({ readAt, rows }, new Date(now));
  const before = [row('2026-11-05', 100), row('2026-11-28', 900), row('2026-12-03', 150), row('2026-12-24', 10)];
  const noon = at('2026-12-25T11:35:00Z', '2026-12-25T11:50:00Z', [...before, row('2026-12-25', 40)]);
  assert.deepEqual([noon.status, noon.recent.label, noon.recent.pay, noon.week.pay, noon.total.pay], ['Станом на сьогодні, 13:35', 'Сьогодні', 40, 50, 200]);
  assert.deepEqual([noon.todayComes, noon.daysLate, noon.span], [undefined, 0, '1–25 грудня']);
  // 1 to 24 December against 1 to 24 November: today is left out on both sides.
  assert.deepEqual(noon.ahead, { more: 60, days: '1–24 грудня', than: 'ніж за ці ж дні листопада' });

  // A reading that found nothing of today yet: yesterday stays, and today is not a free day.
  const early = at('2026-12-25T08:00:00Z', '2026-12-25T08:05:00Z', before);
  assert.deepEqual([early.status, early.recent.label, early.todayComes, early.days[24].kind], ['Станом на сьогодні, 10:00', 'Вчора', SOON, 'unknown']);
  assert.deepEqual(early.days[24].lines, []);

  // The evening could not be read: from the end of its attempts on that is said, also the day after.
  const rows = [...before, row('2026-12-25', 40)];
  assert.equal(at('2026-12-25T11:35:00Z', '2026-12-25T18:30:00Z', rows).daysLate, 0);
  assert.equal(at('2026-12-25T11:35:00Z', '2026-12-25T19:20:00Z', rows).daysLate, 1);
  const after = at('2026-12-25T11:35:00Z', '2026-12-26T08:00:00Z', rows);
  assert.deepEqual([after.status, after.wholeDay, after.recent.label, after.daysLate], ['Станом на вчора, 13:35', '2026-12-24', 'Вчора', 1]);
  // Nor is its month whole then.
  const january = at('2026-12-31T11:35:00Z', '2027-01-01T08:00:00Z', [...before, row('2026-12-31', 40)]);
  assert.equal(january.years.find(y => y.year === '2026').isWhole, false);
});

it('a day line by line, in the order of GBar, adds up to its sum', () => {
  const day = '2026-12-25';
  const rows = [row('2026-12-24', 5), row(day, 460), row(day, 787.5, 'Ламінування вій'), { date: day, pay: 87.5, quantity: 1 }, { date: day, other: 'Компенсація товарів', pay: -1120.4, quantity: 1 }, row(day, 460)];
  const view = figures({ readAt: '2026-12-25T11:35:00Z', rows }, new Date('2026-12-25T11:50:00Z'));
  const lines = view.days[24].lines.map(l => [l.name, plain(exactMoney(l.pay))]);
  assert.deepEqual(lines, [['Вечірній ТОП', '460 ₴'], ['Ламінування вій', '787,50 ₴'], ['Продаж товарів', '87,50 ₴'], ['Компенсація товарів', '−1 120,40 ₴'], ['Вечірній ТОП', '460 ₴']]);
  assert.ok(Math.abs(view.days[24].lines.reduce((sum, l) => sum + l.pay, 0) - view.recent.pay) < 0.001);
  assert.deepEqual(view.days[23].lines, [{ name: 'Вечірній ТОП', pay: 5 }]);
});
