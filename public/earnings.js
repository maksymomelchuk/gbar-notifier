// What she earned: opened from the ₴ button, whose coin grows into the page.
import { h, icon, kyiv, weekday, dayAndMonth, capital } from './kit.js';
import { addDays, exactMoney, figures, fullMonth, isRecent, mondayOf, monthName, monthOf, money, servicesLabel, times, withoutFigures } from './earnings-figures.js';
import { monthsBar, yearsWall } from './earnings-months.js';
import { tipsOn } from './tips.js';

const TOP_SOURCES = 5;
/** As long as the coin needs to get from the button to the middle. */
const FLIGHT_MS = 300;
/** An older month mostly comes sooner than this; then nothing flickers. */
const WAIT_MS = 300;
/** After a finger is lifted its tap still has to arrive, and the page may glide on. */
const AFTER_TOUCH_MS = 1000;

/** Of today or this month, which may still bring some. */
const NO_PAY_YET = 'Поки без сум';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let refreshOpen;

/** Asks the server again if this screen is open. */
export const refreshEarnings = () => refreshOpen?.();

/**
 * `load` answers what GET /api/earnings gives, `loadMonth` the rows of an older month, both nothing if that
 * failed. { isNone: true } instead: GBar has never given any sums. `tipsStore` comes from tips-store.js. The coin starts
 * at the button `from`.
 */
export async function showEarnings(root, { load, loadMonth, tipsStore, onBack, onSignedOut, from }) {
  const title = h('h1', {});
  const status = h('p', { role: 'status' });
  const body = h('div', { class: 'earn-body' });
  const back = h('button', { class: 'icon-button', onclick: () => goBack() }, icon('back'));
  const toNow = h('button', { class: 'to-today', onclick: () => show() }, 'Цей місяць');
  const screen = h('div', { class: 'earn' },
    h('header', { class: 'top' }, back, h('div', { class: 'grow' }, title, status), toNow), body);
  /** Missing if the earnings could not be read; her tips are shown all the same. */
  let data;
  /** GBar has never given any sums, which is no failure. */
  let hasNoSums = false;
  /** `now` is sent only by the preview. */
  const clock = () => (data?.now ? new Date(data.now) : new Date());
  const tips = tipsOn(screen, { store: tipsStore, clock, redraw: () => shownKey && draw(), onSignedOut });
  /** Something could be read, so that there is a page to refresh. */
  let isOpened = false;
  /** What is open: a month, this one if undefined, or the wall with all of them. */
  let month;
  let isWall = false;
  let wallTop = 0;
  /** What she opened on the page of this month; a new reading must not close it. */
  let opened = {};
  /** Rows of older months, only as long as this screen is open. */
  const older = new Map();
  /** What is drawn; undefined while a message stands there instead. */
  let shownKey;
  let turn = 0;
  let goBack = onBack;
  /** Until then a finger is on the screen, and a refresh must not replace what is under it. */
  let touchedUntil = 0;
  screen.addEventListener('touchstart', () => (touchedUntil = Infinity), { passive: true });
  for (const type of ['touchend', 'touchcancel']) screen.addEventListener(type, () => (touchedUntil = performance.now() + AFTER_TOUCH_MS));

  function head(name, text, backLabel, onArrow, hasNow = false) {
    title.textContent = name;
    status.textContent = text;
    back.setAttribute('aria-label', backLabel);
    goBack = onArrow;
    toNow.hidden = !hasNow;
  }
  const headOfOlder = wanted => head('Заробіток', capital(fullMonth(wanted)), 'Назад до всіх місяців', () => openWall('back'), true);
  head('Заробіток', '', 'Назад до розкладу', onBack);

  function draw(move) {
    // The rows of a month come from one place: the answer, or `older` for a month that is not in it.
    const others = month && !isRecent(data, month) ? older.get(month) ?? [] : [];
    const view = data ? figures({ ...data, rows: [...data.rows, ...others] }, clock(), month) : withoutFigures(clock());
    const key = JSON.stringify([view, isWall, tips.keyOf(view.month)]);
    if (key === shownKey) return;
    shownKey = key;
    view.show = show;
    view.tips = tips;

    if (isWall) {
      head('Усі місяці', view.isAllRead ? `З ${dayAndMonth(view.since)} ${view.since.slice(0, 4)}` : 'Решта зʼявиться згодом', 'Назад до цього місяця', () => show());
    } else if (view.isThisMonth) head('Заробіток', view.status, 'Назад до розкладу', onBack);
    else headOfOlder(view.month);

    const top = !move ? body.querySelector('.scroll')?.scrollTop : isWall ? wallTop : 0;
    screen.dataset.move = move ?? '';
    const scroll = h('div', { class: 'scroll' }, isWall ? yearsWall(view) : data ? page(view, opened) : pageWithoutFigures(view, hasNoSums, () => open()));
    fill(...[!isWall && lateNotice(view), !isWall && tips.notice(view), scroll, !isWall && monthsBar(view, () => openWall('wall'))].filter(Boolean));
    if (top) scroll.scrollTop = top;
  }

  function openWall(move) {
    turn++;
    isWall = true;
    draw(move);
  }

  const hasSums = wanted => older.has(wanted) || isRecent(data, wanted) || data.months?.find(m => m.month === wanted)?.isEmpty;
  const isAtHand = wanted => !wanted || (hasSums(wanted) && tips.hasRead(wanted));

  /** Opens a month, this one without a name. */
  async function show(wanted) {
    const mine = ++turn;
    if (isWall) wallTop = wanted ? body.querySelector('.scroll')?.scrollTop ?? wallTop : 0;
    if (!isAtHand(wanted)) {
      const wait = setTimeout(() => {
        headOfOlder(wanted);
        message(h('div', { class: 'opening' }, coin()));
      }, WAIT_MS);
      const [answer] = await Promise.all([!hasSums(wanted) && loadMonth(wanted), tips.load(wanted)]);
      clearTimeout(wait);
      if (mine !== turn || !screen.isConnected) return;
      if (answer) older.set(wanted, answer.rows);
      else if (!hasSums(wanted)) {
        headOfOlder(wanted);
        return message(noAnswer(() => show(wanted)));
      }
    }
    month = wanted;
    opened = {};
    isWall = false;
    draw('month');
  }

  function message(element) {
    shownKey = undefined;
    fill(element);
  }

  function fill(...children) {
    body.replaceChildren(...children);
    // A finger on something that is gone never says that it was lifted.
    touchedUntil = 0;
  }

  function take(answer) {
    hasNoSums = Boolean(answer?.isNone);
    data = hasNoSums ? undefined : answer;
  }

  async function open(start) {
    const button = start?.getBoundingClientRect();
    const disc = coin();
    message(h('div', { class: 'opening' }, disc));
    if (!screen.isConnected) root.replaceChildren(screen);
    if (button) {
      const place = disc.getBoundingClientRect();
      disc.style.setProperty('--from-x', `${button.x + button.width / 2 - place.x - place.width / 2}px`);
      disc.style.setProperty('--from-y', `${button.y + button.height / 2 - place.y - place.height / 2}px`);
      disc.style.setProperty('--from-size', 26 / place.width);
      disc.classList.add('flies');
    }
    const flight = button && !calm.matches && new Promise(resolve => setTimeout(resolve, FLIGHT_MS));
    const [answer] = await Promise.all([load(), tips.load(), flight]);
    take(answer);
    if (!screen.isConnected) return;
    isOpened = Boolean(data) || tips.hasRead(monthOf(kyiv(clock()).date));
    if (isOpened) draw('open');
    else message(noAnswer(() => open()));
  }

  refreshOpen = async () => {
    if (!screen.isConnected || !isOpened) return;
    const [answer] = await Promise.all([load(), tips.load(month)]);
    if (!data) take(answer);
    // Answers may come in another order than they were asked for.
    else if (answer?.readAt >= data.readAt) {
      // The turn of a month makes the earlier of the two an older one, maybe while it is open.
      if (month && isRecent(data, month)) older.set(month, data.rows.filter(row => row.date.startsWith(month)));
      data = answer;
    }
    // Not over a message, and not over a month that is being asked for. Under a finger the next refresh draws it, and
    // under the sheet for tips its closing does.
    if (screen.isConnected && shownKey && !tips.isChoosing && performance.now() >= touchedUntil) draw();
  };
  await open(from);
}

const coin = () => h('div', { class: 'coin', role: 'img', 'aria-label': 'Завантажуємо' }, h('i', { class: 'hryvnia' }, '₴'));

const noAnswer = retry => h('section', { class: 'earn-message' },
  h('h2', {}, 'Не вдалося завантажити'), h('p', {}, 'Перевірте інтернет і спробуйте знову.'),
  h('button', { class: 'primary', onclick: retry }, 'Спробувати знову'));

function lateNotice({ daysLate, wholeDay, nextTry }) {
  if (!daysLate) return;
  return h('p', { class: 'notice' }, h('strong', {}, 'Нових сум поки немає. '),
    `Тут усе по ${dayAndMonth(wholeDay)} включно. Наступна спроба ${nextTry}.`);
}

function pageWithoutFigures(view, hasNoSums, retry) {
  return h('div', { class: 'dome' },
    h('div', { class: 'hero' },
      h('p', { class: 'big' }, hasNoSums ? NO_PAY_YET : 'Заробіток не завантажився'),
      h('p', { class: 'sub' }, hasNoSums ? 'Перші суми зʼявляться незабаром після закриття візиту в GBar' : 'Чайові можна додавати й зараз'),
      !hasNoSums && h('button', { class: 'tip-again', onclick: retry }, 'Спробувати знову'),
      view.tips.month(view)),
    view.tips.days(view));
}

function page(view, opened) {
  return h('div', { class: 'dome' },
    hero(view),
    view.balance && balance(view.balance),
    view.isThisMonth ? recent(view) : view.tips.days(view),
    lastMonthButton(view),
    view.best && chart(view, opened),
    view.sources.length + view.deductions.length > 0 && sources(view, opened));
}

/** "2 140 ₴" with a sign smaller than the number. */
function amount(n) {
  const number = money(n).slice(0, -2);
  return h('span', { class: `amount${number.length > 6 ? ' is-long' : ''}` }, number, h('i', {}, '\u00a0₴'));
}

function hero(view) {
  if (view.total.isEmpty) {
    const isNew = view.days[0].date > view.lastDay;
    return h('div', { class: 'hero' },
      h('p', { class: 'big' }, isNew ? `${capital(monthName(view.month))} щойно почався` : view.isThisMonth ? NO_PAY_YET : 'Без сум'),
      h('p', { class: 'sub' }, isNew ? `Перші суми зʼявляться ${view.todayComes}` : `Цього місяця послуг ${view.isThisMonth ? 'ще ' : ''}не було`),
      view.tips.month(view));
  }
  return h('div', { class: 'hero' },
    h('p', { class: 'label' }, `Нараховано за ${view.span}`),
    h('p', { class: 'total' }, amount(view.total.pay)),
    h('p', { class: 'sub' }, view.ahead
      ? [view.ahead.days && `За ${view.ahead.days} `, h('b', { class: 'whole' }, `${view.ahead.days ? 'на' : 'На'} ${money(view.ahead.more)} більше,`), ' ', h('span', { class: 'whole' }, view.ahead.than)]
      : view.total.count > 0 && servicesLabel(view.total.count)),
    view.tips.month(view));
}

/** The second question after the total: how much of it is still to come. */
function balance({ kind, pay, paid }) {
  const label = { left: 'Залишилось виплатити', ahead: 'Виплачено наперед' }[kind];
  return h('div', { class: 'balance' },
    label && h('span', {}, label),
    kind === 'settled' ? h('b', {}, 'Усе виплачено') : amount(pay),
    paid && h('span', {}, `${kind === 'settled' ? '' : 'Уже виплачено '}${money(paid.pay)}, ${paid.when}`));
}

function recent(view) {
  const { lastDay } = view;
  const tile = ({ label, pay, count, isEmpty, isToday }, from, to) => h('div', { class: 'tile' },
    h('span', {}, label),
    isEmpty ? h('b', {}, isToday ? NO_PAY_YET : 'Вільний день') : amount(pay),
    count > 0 && h('span', {}, servicesLabel(count)),
    view.tips.tile({ pay, isEmpty }, from, to));
  const today = view.days.find(day => day.date === view.today);
  return h('div', { class: 'recent' },
    h('div', { class: 'tiles' }, tile(view.recent, lastDay, lastDay), tile(view.week, mondayOf(lastDay), addDays(mondayOf(lastDay), 6))),
    view.tips.days(view),
    today.lines.length > 0 && h('div', { class: 'day' }, h('p', {}, 'Сьогодні по послугах'), linesOf(today.lines)),
    view.todayComes && !view.daysLate && !view.total.isEmpty && h('p', {}, `Сьогоднішні суми зʼявляться ${view.todayComes}`));
}

/** Every service of a day with her pay for it. */
const linesOf = lines => h('ul', { class: 'lines' }, lines.map(({ name, pay }) => h('li', {}, h('span', {}, breakable(name)), h('b', {}, exactMoney(pay)))));

/** While the month is empty, the finished one is the number worth a tap. */
function lastMonthButton(view) {
  if (!view.isThisMonth || !view.total.isEmpty || view.previousTotal.isEmpty) return;
  return h('button', { class: 'then', onclick: () => view.show(view.before) },
    h('span', {}, h('small', {}, `Увесь ${monthName(view.before)}`), h('b', {}, money(view.previousTotal.pay))), icon('next'));
}

const dayTitle = ({ date }) => `${weekday(date)}, ${dayAndMonth(date)}`;

function dayText({ kind, pay, count }) {
  if (kind === 'empty') return NO_PAY_YET;
  if (kind === 'free') return 'Вільний день';
  return count ? `${money(pay)}, ${servicesLabel(count)}` : money(pay);
}

/** One column a day. A finger anywhere on the chart picks the nearest day. */
function chart(view, opened) {
  const title = h('span', {});
  const value = h('b', {});
  const services = h('div', { class: 'day' });
  const columns = view.days.map(day => {
    const el = h('i', { class: day.kind }, h('u', {}));
    el.style.setProperty('--v', day.pay > 0 ? day.pay / view.best.pay : 0);
    el.style.setProperty('--n', day.day);
    return el;
  });
  const known = view.days.filter(day => day.kind !== 'unknown');
  // The best day is worth naming only among several.
  const hasBest = known.filter(day => day.pay > 0).length > 2;
  let chosen;
  let touch;

  function pick(index) {
    columns[chosen]?.classList.remove('chosen');
    chosen = Math.min(known.at(-1).day - 1, Math.max(known[0].day - 1, index));
    columns[chosen].classList.add('chosen');
    const day = view.days[chosen];
    title.textContent = hasBest && day === view.best ? `Найкращий день: ${dayTitle(day)}` : capital(dayTitle(day));
    value.textContent = dayText(day);
    plot.setAttribute('aria-valuenow', day.day);
    plot.setAttribute('aria-valuetext', `${dayTitle(day)}: ${dayText(day)}`);
  }
  /** Her own choice, unlike the best day that is picked at first. */
  function choose(index) {
    const before = opened.date && chosen;
    pick(index);
    if (chosen === before) return;
    const day = view.days[chosen];
    opened.date = day.date;
    services.replaceChildren(...[day.lines.length > 0 && linesOf(day.lines), view.tips.day(day)].filter(Boolean));
  }
  function chooseAt({ clientX }) {
    const { left, width } = plot.getBoundingClientRect();
    choose(Math.floor(((clientX - left) / width) * columns.length));
  }

  const plot = h('div', {
    class: 'plot', role: 'slider', tabindex: '0', 'aria-label': 'Суми по днях',
    'aria-valuemin': known[0].day, 'aria-valuemax': known.at(-1).day,
    // Not on touch itself: the same finger may be about to scroll the page.
    onclick: chooseAt,
    onpointerdown: event => (touch = event),
    onpointermove: event => {
      if (!event.buttons || !touch) return;
      const [x, y] = [Math.abs(event.clientX - touch.clientX), Math.abs(event.clientY - touch.clientY)];
      if (x > 6 && x > y) chooseAt(event);
    },
    onkeydown: event => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      choose(chosen + step);
    },
  }, columns);
  const again = view.days.find(day => day.date === opened.date);
  if (again) choose(again.day - 1);
  else pick(view.best.day - 1);

  return h('section', { class: 'by-day' },
    h('h2', {}, 'По днях'),
    h('p', { class: 'picked' }, title, value),
    plot,
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, view.days.map(({ day }) => h('span', {}, day % 7 === 1 ? String(day) : ''))),
    services);
}

/** "Моделювання+фарбування" may continue on the next line after the plus, which browsers don't do themselves. */
const breakable = name => name.replaceAll('+', '+\u200b');

function sources(view, opened) {
  const top = view.sources[0]?.pay;
  const row = ({ name, pay, quantity, isCounted }) => {
    const el = h('li', { class: 'source' },
      h('div', { class: 'who' }, h('strong', {}, breakable(name)), isCounted && h('small', {}, times(quantity))),
      h('b', {}, money(pay)));
    el.style.setProperty('--v', pay > 0 ? pay / top : 0);
    return el;
  };
  const shown = opened.sources ? view.sources.length : TOP_SOURCES;
  const rest = view.sources.slice(shown);
  const list = h('ul', { class: 'list' }, view.sources.slice(0, shown).map(row));
  const more = rest.length > 0 && h('button', {
    class: 'more', onclick: () => { opened.sources = true; more.remove(); list.append(...rest.map(row)); },
  }, `Показати ще ${rest.length}`);
  return h('section', { class: 'sources' },
    top !== undefined && [h('h2', {}, 'Що принесло найбільше'), list, more],
    // Never behind the button: without them the total can't be understood.
    view.deductions.length > 0 && h('ul', { class: 'list deductions' }, view.deductions.map(row)));
}
