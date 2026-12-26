// The open earnings screen while the server is asked again every minute: the page's own code on a page
// made of plain objects. How it looks is checked in a browser.
const assert = require('node:assert/strict');
const { it, before, beforeEach, mock } = require('node:test');
const { root } = require('./support/dom');

let showEarnings;
let refreshEarnings;
let createTips;
before(async () => {
  ({ showEarnings, refreshEarnings } = await import('../public/earnings.js'));
  ({ createTips } = await import('../public/tips-store.js'));
});

const row = (date, pay, service = 'Вечірній ТОП') => ({ date, pay, service, quantity: 1 });
const OCTOBER = [row('2026-10-05', 1000)];
// Two of the same are two services.
const NOVEMBER = [row('2026-11-03', 100), row('2026-11-03', 100), row('2026-11-30', 40)];
const DECEMBER = [row('2026-12-01', 7), row('2026-12-24', 60)];
const month = (name, pay) => ({ month: name, pay, isEmpty: false });
const answer = (readAt, rows, months = [month('2026-10', 1000)]) => ({ readAt, now: readAt, rows, months, since: '2026-10-05' });
const FIRST = answer('2026-12-25T10:00:00Z', [...NOVEMBER, ...DECEMBER]);
const NEWER = answer('2026-12-25T12:00:00Z', [...NOVEMBER, ...DECEMBER, row('2026-12-25', 500)]);
const JANUARY = answer('2027-01-01T18:00:05Z', [...DECEMBER, row('2027-01-01', 9)], [month('2026-10', 1000), month('2026-11', 240)]);

/** What the server says next; undefined without a connection. */
let server;
let loadMonth;
beforeEach(async () => {
  server = FIRST;
  loadMonth = async () => ({ rows: OCTOBER });
  // No tips in any month: what this screen does with them is in tips-screen.test.js.
  const tipsStore = createTips(async (_, path) => {
    const month = path.split('month=')[1];
    return { status: 200, json: { from: `${month ?? '2026-11'}-01`, to: `${month ?? '2027-01'}-28`, tips: [] } };
  });
  await showEarnings(root, { tipsStore, load: async () => server && structuredClone(server), loadMonth: name => loadMonth(name), onBack() {} });
});

const text = () => root.textContent.replace(/\s+/g, ' ');
const button = name => root.all(el => el.tag === 'button' && `${el.attributes['aria-label'] ?? ''} ${el.textContent}`.includes(name))[0];
const tap = name => button(name).fire('click');
const plot = () => root.querySelector('.plot');
/** The columns are 10 wide on this page. */
const pick = day => plot().fire('click', { clientX: (day - 0.5) * (310 / plot().children.length) });
const total = () => root.querySelector('.total').textContent.replace(/\s+/g, ' ');
const lines = () => root.querySelector('.by-day').all(el => el.tag === 'li').length;
const settle = () => new Promise(resolve => setImmediate(resolve));
const refresh = next => {
  server = next;
  return refreshEarnings();
};

it('last month keeps its sums, whatever comes while it is open', async () => {
  tap('Листопад');
  await settle();
  pick(3);
  const same = when => {
    assert.deepEqual([total(), lines()], ['240 ₴', 2], when);
    assert.match(text(), /Вівторок, 3 листопада 200 ₴, 2 послуги/, when);
  };
  same('opened');
  for (const [when, next] of [['same answer', FIRST], ['same again', FIRST], ['newer', NEWER], ['no connection', undefined], ['late and older', FIRST],
    ['turn of the month', JANUARY], ['the same in January', JANUARY]]) {
    await refresh(next);
    same(when);
  }
  // Opened again it comes from the same place.
  tap('Усі місяці');
  assert.match(button('Листопад 2026').textContent, /240/);
  tap('Листопад 2026');
  await settle();
  assert.equal(total(), '240 ₴');
});

it('this month grows, also over the turn of the month, and an older one stays as it was opened', async () => {
  await refresh(NEWER);
  assert.equal(total(), '567 ₴');
  tap('Листопад');
  await settle();
  tap('Жовтень');
  await settle();
  for (const next of [NEWER, NEWER, JANUARY]) {
    await refresh(next);
    assert.equal(total(), '1 000 ₴');
  }
  tap('Цей місяць');
  await settle();
  assert.equal(total(), '9 ₴');
  tap('Грудень');
  await settle();
  await refresh(JANUARY);
  assert.equal(total(), '67 ₴');
});

it('all months stay open where she has scrolled to, with the new sum', async () => {
  tap('Усі місяці');
  root.querySelector('.scroll').scrollTop = 120;
  await refresh(NEWER);
  assert.match(text(), /Усі місяці/);
  assert.match(button('Грудень 2026').textContent, /567/);
  assert.equal(root.querySelector('.scroll').scrollTop, 120);
});

it('a month that is still loading comes, and a message stays until she taps', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let come;
    loadMonth = () => new Promise(resolve => (come = resolve));
    tap('Листопад');
    await settle();
    tap('Жовтень');
    // Before and after the coin takes the place of the page.
    await refresh(NEWER);
    assert.equal(total(), '240 ₴');
    mock.timers.tick(301);
    await refresh(JANUARY);
    assert.ok(root.querySelector('.coin'));
    come(undefined);
    await settle();
    for (const next of [JANUARY, undefined]) {
      await refresh(next);
      assert.match(text(), /Жовтень 2026.*Не вдалося завантажити/);
    }
    loadMonth = async () => ({ rows: OCTOBER });
    tap('Спробувати знову');
    await settle();
    assert.equal(total(), '1 000 ₴');
  } finally {
    mock.timers.reset();
  }
});

it('nothing is drawn anew under a finger, only at the next refresh', async () => {
  let now = 1_000_000;
  const clock = mock.method(performance, 'now', () => now);
  try {
    const before = plot();
    before.fire('touchstart');
    await refresh(NEWER);
    assert.equal(plot(), before);
    before.fire('touchend');
    // The tap itself comes a moment after the finger is gone.
    await refresh(NEWER);
    assert.equal(plot(), before);
    pick(24);
    now += 60_000;
    await refresh(NEWER);
    assert.notEqual(plot(), before);
    assert.equal(total(), '567 ₴');
    assert.match(text(), /Четвер, 24 грудня/);

    // A finger on something that is gone never says that it was lifted.
    plot().fire('touchstart');
    tap('Листопад');
    await settle();
    tap('Цей місяць');
    await settle();
    await refresh(answer('2026-12-25T14:00:00Z', [...NEWER.rows, row('2026-12-25', 1)]));
    assert.equal(total(), '568 ₴');
  } finally {
    clock.mock.restore();
  }
});
