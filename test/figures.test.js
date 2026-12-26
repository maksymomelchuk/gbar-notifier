// The numbers of the earnings screen, worked out by the page's own code.
const assert = require('node:assert/strict');
const { it, before } = require('node:test');

let figures;
let money;
before(async () => {
  ({ figures, money } = await import('../public/earnings-figures.js'));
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

it('says what the numbers cover: by day, in the evening, and after a reading in the daytime', () => {
  const at = (readAt, now) => {
    const { status, recent, todayComes, daysLate } = figures({ readAt, rows: [] }, new Date(now));
    return [status, recent.label, todayComes, daysLate];
  };
  assert.deepEqual(at('2026-12-24T18:00:05Z', '2026-12-25T10:00:00Z'), ['Станом на вчора, 20:00', 'Вчора', 'після 20:00', 0]);
  assert.deepEqual(at('2026-12-24T18:00:05Z', '2026-12-25T18:00:10Z'), ['Станом на вчора, 20:00', 'Вчора', 'скоро', 0]);
  assert.deepEqual(at('2026-12-25T18:00:05Z', '2026-12-25T18:01:00Z'), ['Станом на сьогодні, 20:00', 'Сьогодні', undefined, 0]);
  assert.deepEqual(at('2026-12-25T18:00:05Z', '2026-12-25T22:01:00Z'), ['Станом на вчора, 20:00', 'Вчора', 'після 20:00', 0]);
  assert.deepEqual(at('2026-12-25T09:00:00Z', '2026-12-25T10:00:00Z'), ['Станом на вчора', 'Вчора', 'після 20:00', 0]);
  assert.deepEqual(at('2026-12-23T18:00:05Z', '2026-12-25T10:00:00Z'), ['Станом на 23 грудня, 20:00', '23 грудня', 'після 20:00', 1]);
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
  assert.deepEqual([january.month, january.otherMonth, january.total.isEmpty], ['2027-01', '2026-12', true]);
  assert.deepEqual([january.otherTotal.pay, january.recent.pay, january.week.pay], [300, 200, 300]);
  const december = figures(earnings, now, '2026-12');
  assert.deepEqual([december.span, december.total.pay, december.days.length], ['грудень', 300, 31]);
  const evening = figures({ readAt: '2027-01-01T18:00:05Z', rows: [...earnings.rows, row('2027-01-01', 50)] }, new Date('2027-01-01T18:01:00Z'));
  assert.deepEqual([evening.span, evening.total.pay, evening.week.pay], ['1 січня', 50, 350]);
});

it('a month that is no longer this or the previous one gives way to this month', () => {
  const month = (chosen, now) => figures({ readAt: '2026-12-31T18:00:05Z', rows: [] }, new Date(now), chosen).month;
  assert.equal(month('2026-11', '2026-12-31T21:59:00Z'), '2026-11');
  assert.equal(month('2026-11', '2026-12-31T22:01:00Z'), '2027-01');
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
  assert.deepEqual([view.total.pay, view.week.pay, view.recent.pay, view.ahead, view.otherTotal.pay], [-850, -900, -900, undefined, -200]);
  const only = at([fine('2026-12-24', -900)]);
  assert.deepEqual([only.best, only.sources.length, only.deductions.length], [undefined, 0, 1]);
});

it('compares with the previous month only when it is ahead', () => {
  const view = (december, day = 24) => figures({ readAt: `2026-12-${day}T18:00:05Z`, rows: [row('2026-11-05', 100), row('2026-11-28', 900), row('2026-12-03', december)] },
    new Date(`2026-12-${day}T18:01:00Z`)).ahead;
  assert.deepEqual(view(150), { more: 50, than: 'ніж за ці ж дні листопада' });
  assert.equal(view(90), undefined);
});
