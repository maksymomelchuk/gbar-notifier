// What she earned: opened from the ₴ button, whose coin grows into the page.
import { h, icon, weekday, dayAndMonth, capital } from './kit.js';
import { figures, fullMonth, isRecent, monthName, money, servicesLabel, times } from './earnings-figures.js';
import { monthsBar, yearsWall } from './earnings-months.js';

const TOP_SOURCES = 5;
/** As long as the coin needs to get from the button to the middle. */
const FLIGHT_MS = 300;
/** An older month mostly comes sooner than this; then nothing flickers. */
const WAIT_MS = 300;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let refreshOpen;

/** Asks the server again if this screen is open. */
export const refreshEarnings = () => refreshOpen?.();

/**
 * `load` answers what GET /api/earnings gives, `loadMonth` the rows of an older month, both nothing if that
 * failed. The coin starts at the button `from`.
 */
export async function showEarnings(root, { load, loadMonth, onBack, from }) {
  const title = h('h1', {});
  const status = h('p', { role: 'status' });
  const body = h('div', { class: 'earn-body' });
  const back = h('button', { class: 'icon-button', onclick: () => goBack() }, icon('back'));
  const toNow = h('button', { class: 'to-today', onclick: () => show() }, 'Цей місяць');
  const screen = h('div', { class: 'earn' },
    h('header', { class: 'top' }, back, h('div', { class: 'grow' }, title, status), toNow), body);
  let data;
  /** What is open: a month, this one if undefined, or the wall with all of them. */
  let month;
  let isWall = false;
  let wallTop = 0;
  /** Rows of older months, only as long as this screen is open. */
  const older = new Map();
  /** What is drawn; undefined while a message stands there instead. */
  let shownKey;
  let turn = 0;
  let goBack = onBack;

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
    // `now` is sent only by the preview.
    const view = figures({ ...data, rows: [...data.rows, ...(older.get(month) ?? [])] }, data.now ? new Date(data.now) : new Date(), month);
    const key = JSON.stringify([view, isWall]);
    if (key === shownKey) return;
    shownKey = key;
    view.show = show;

    if (isWall) {
      head('Усі місяці', view.isAllRead ? `З ${dayAndMonth(view.since)} ${view.since.slice(0, 4)}` : 'Решта зʼявиться згодом', 'Назад до цього місяця', () => show());
    } else if (view.isThisMonth) head('Заробіток', view.status, 'Назад до розкладу', onBack);
    else headOfOlder(view.month);

    const top = !move ? body.querySelector('.scroll')?.scrollTop : isWall ? wallTop : 0;
    screen.dataset.move = move ?? '';
    const scroll = h('div', { class: 'scroll' }, isWall ? yearsWall(view) : page(view));
    body.replaceChildren(...[!isWall && lateNotice(view), scroll, !isWall && monthsBar(view, () => openWall('wall'))].filter(Boolean));
    if (top) scroll.scrollTop = top;
  }

  function openWall(move) {
    turn++;
    isWall = true;
    draw(move);
  }

  const isAtHand = wanted => !wanted || older.has(wanted) || isRecent(data, wanted) || data.months?.find(m => m.month === wanted)?.isEmpty;

  /** Opens a month, this one without a name. */
  async function show(wanted) {
    const mine = ++turn;
    if (isWall) wallTop = wanted ? body.querySelector('.scroll')?.scrollTop ?? wallTop : 0;
    if (!isAtHand(wanted)) {
      const wait = setTimeout(() => {
        headOfOlder(wanted);
        message(h('div', { class: 'opening' }, coin()));
      }, WAIT_MS);
      const answer = await loadMonth(wanted);
      clearTimeout(wait);
      if (mine !== turn || !screen.isConnected) return;
      if (!answer) {
        headOfOlder(wanted);
        return message(noAnswer(() => show(wanted)));
      }
      older.set(wanted, answer.rows);
    }
    month = wanted;
    isWall = false;
    draw('month');
  }

  function message(element) {
    shownKey = undefined;
    body.replaceChildren(element);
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
    data = await load();
    await flight;
    if (!screen.isConnected) return;
    if (data) draw('open');
    else message(noAnswer(() => open()));
  }

  refreshOpen = async () => {
    if (!screen.isConnected || !data) return;
    const answer = await load();
    // Answers may come in another order than they were asked for.
    if (answer?.readAt >= data.readAt) {
      // The turn of a month makes the earlier of the two an older one, maybe while it is open.
      if (month && isRecent(data, month)) older.set(month, data.rows.filter(row => row.date.startsWith(month)));
      data = answer;
    }
    // Not over a message, and not over a month that is being asked for.
    if (screen.isConnected && shownKey) draw();
  };
  await open(from);
}

const coin = () => h('div', { class: 'coin', role: 'img', 'aria-label': 'Завантажуємо' }, h('i', { class: 'hryvnia' }, '₴'));

const noAnswer = retry => h('section', { class: 'earn-message' },
  h('h2', {}, 'Не вдалося завантажити'), h('p', {}, 'Перевірте інтернет і спробуйте знову.'),
  h('button', { class: 'primary', onclick: retry }, 'Спробувати знову'));

function lateNotice({ daysLate, lastDay, nextTry }) {
  if (!daysLate) return;
  return h('p', { class: 'notice' }, h('strong', {}, 'Нових сум поки немає. '),
    `Тут усе по ${dayAndMonth(lastDay)} включно. Наступна спроба ${nextTry}.`);
}

function page(view) {
  return h('div', { class: 'dome' },
    hero(view),
    view.balance && balance(view.balance),
    view.isThisMonth && recent(view),
    lastMonthButton(view),
    view.best && chart(view),
    view.sources.length + view.deductions.length > 0 && sources(view));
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
      h('p', { class: 'big' }, isNew ? `${capital(monthName(view.month))} щойно почався` : view.isThisMonth ? 'Поки без сум' : 'Без сум'),
      h('p', { class: 'sub' }, isNew ? `Перші суми будуть ${view.todayComes}` : `Цього місяця послуг ${view.isThisMonth ? 'ще ' : ''}не було`));
  }
  return h('div', { class: 'hero' },
    h('p', { class: 'label' }, `Нараховано за ${view.span}`),
    h('p', { class: 'total' }, amount(view.total.pay)),
    h('p', { class: 'sub' }, view.ahead
      ? [h('b', {}, `На ${money(view.ahead.more)} більше,`), ' ', h('span', { class: 'whole' }, view.ahead.than)]
      : view.total.count > 0 && servicesLabel(view.total.count)));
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
  const tile = ({ label, pay, count, isEmpty }) => h('div', { class: 'tile' },
    h('span', {}, label),
    isEmpty ? h('b', {}, 'Вільний день') : amount(pay),
    count > 0 && h('span', {}, servicesLabel(count)));
  return h('div', { class: 'recent' },
    h('div', { class: 'tiles' }, tile(view.recent), tile(view.week)),
    view.todayComes && !view.daysLate && !view.total.isEmpty && h('p', {}, `Сьогоднішні суми зʼявляться ${view.todayComes}`));
}

/** While the month is empty, the finished one is the number worth a tap. */
function lastMonthButton(view) {
  if (!view.isThisMonth || !view.total.isEmpty || view.previousTotal.isEmpty) return;
  return h('button', { class: 'then', onclick: () => view.show(view.before) },
    h('span', {}, h('small', {}, `Увесь ${monthName(view.before)}`), h('b', {}, money(view.previousTotal.pay))), icon('next'));
}

const dayTitle = ({ date }) => `${weekday(date)}, ${dayAndMonth(date)}`;

function dayText({ kind, pay, count }) {
  if (kind === 'free') return 'Вільний день';
  return count ? `${money(pay)}, ${servicesLabel(count)}` : money(pay);
}

/** One column a day. A finger anywhere on the chart picks the nearest day. */
function chart(view) {
  const title = h('span', {});
  const value = h('b', {});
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
  function pickAt({ clientX }) {
    const { left, width } = plot.getBoundingClientRect();
    pick(Math.floor(((clientX - left) / width) * columns.length));
  }

  const plot = h('div', {
    class: 'plot', role: 'slider', tabindex: '0', 'aria-label': 'Суми по днях',
    'aria-valuemin': known[0].day, 'aria-valuemax': known.at(-1).day,
    // Not on touch itself: the same finger may be about to scroll the page.
    onclick: pickAt,
    onpointerdown: event => (touch = event),
    onpointermove: event => {
      if (!event.buttons || !touch) return;
      const [x, y] = [Math.abs(event.clientX - touch.clientX), Math.abs(event.clientY - touch.clientY)];
      if (x > 6 && x > y) pickAt(event);
    },
    onkeydown: event => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      pick(chosen + step);
    },
  }, columns);
  pick(view.best.day - 1);

  return h('section', { class: 'by-day' },
    h('h2', {}, 'По днях'),
    h('p', { class: 'picked' }, title, value),
    plot,
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, view.days.map(({ day }) => h('span', {}, day % 7 === 1 ? String(day) : ''))));
}

/** "Моделювання+фарбування" may continue on the next line after the plus, which browsers don't do themselves. */
const breakable = name => name.replaceAll('+', '+\u200b');

function sources(view) {
  const top = view.sources[0]?.pay;
  const row = ({ name, pay, quantity, isCounted }) => {
    const el = h('li', { class: 'source' },
      h('div', { class: 'who' }, h('strong', {}, breakable(name)), isCounted && h('small', {}, times(quantity))),
      h('b', {}, money(pay)));
    el.style.setProperty('--v', pay > 0 ? pay / top : 0);
    return el;
  };
  const rest = view.sources.slice(TOP_SOURCES);
  const list = h('ul', { class: 'list' }, view.sources.slice(0, TOP_SOURCES).map(row));
  const more = rest.length > 0 && h('button', {
    class: 'more', onclick: () => { more.remove(); list.append(...rest.map(row)); },
  }, `Показати ще ${rest.length}`);
  return h('section', { class: 'sources' },
    top !== undefined && [h('h2', {}, 'Що принесло найбільше'), list, more],
    // Never behind the button: without them the total can't be understood.
    view.deductions.length > 0 && h('ul', { class: 'list deductions' }, view.deductions.map(row)));
}
