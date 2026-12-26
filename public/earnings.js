// What she earned: opened from the ₴ button, whose coin grows into the page.
import { h, icon, weekday, dayAndMonth, capital } from './kit.js';
import { figures, monthName, money, servicesLabel, times } from './earnings-figures.js';

// Two designs of the way to the past months, only in the preview so far.
const designs = window.PREVIEW?.months ? await import('./earnings-months.js').catch(() => undefined) : undefined;

const TOP_SOURCES = 5;
/** As long as the coin needs to get from the button to the middle. */
const FLIGHT_MS = 300;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let refreshOpen;

/** Asks the server again if this screen is open. */
export const refreshEarnings = () => refreshOpen?.();

/** `load` answers what GET /api/earnings gives, or nothing. The coin starts at the button `from`. */
export async function showEarnings(root, { load, onBack, from, design }) {
  const status = h('p', { role: 'status' });
  const body = h('div', { class: 'earn-body' });
  const title = h('h1', {}, 'Заробіток');
  const toNow = h('button', { class: 'to-today', hidden: true, onclick: () => { isWall = false; month = undefined; draw('month'); } }, 'Цей місяць');
  const screen = h('div', { class: 'earn', 'data-design': design },
    h('header', { class: 'top' },
      h('button', { class: 'icon-button', 'aria-label': 'Назад до розкладу', onclick: () => (isWall ? closeWall() : onBack()) }, icon('back')),
      h('div', { class: 'grow' }, title, status), toNow),
    body);
  let data;
  let month;
  let shownKey;
  /** The years of the design «Роки» are open. */
  let isWall = false;
  const closeWall = () => { isWall = false; draw('month'); };

  function draw(move) {
    // `now` is sent only by the preview.
    const view = { ...figures(data, data.now ? new Date(data.now) : new Date(), month), show: other => { month = other; isWall = false; draw('month'); }, design };
    const key = JSON.stringify([view, isWall]);
    if (key === shownKey) return;
    shownKey = key;
    const scrolled = move && design !== 'strip' ? 0 : body.querySelector('.scroll')?.scrollTop;
    const strip = body.querySelector('.strip')?.scrollLeft;
    title.textContent = isWall ? 'Усі місяці' : 'Заробіток';
    status.textContent = isWall ? `З ${dayAndMonth(view.since)} ${view.since.slice(0, 4)}` : design && !view.isThisMonth ? `${capital(monthName(view.month))} ${view.month.slice(0, 4)}` : view.status;
    toNow.hidden = !design || view.isThisMonth || isWall;
    screen.dataset.move = move ?? '';
    body.replaceChildren(...[
      !isWall && lateNotice(view),
      h('div', { class: 'scroll' }, isWall ? designs.yearsWall(view) : page(view)),
      design === 'years' && !isWall && designs.monthsBar(view, () => { isWall = true; draw('wall'); }),
    ].filter(Boolean));
    designs?.placeStrip(body, strip);
    if (scrolled) body.querySelector('.scroll').scrollTop = scrolled;
  }

  async function open(start) {
    const button = start?.getBoundingClientRect();
    const coin = h('div', { class: 'coin', role: 'img', 'aria-label': 'Завантажуємо' }, h('i', { class: 'hryvnia' }, '₴'));
    body.replaceChildren(h('div', { class: 'opening' }, coin));
    if (!screen.isConnected) root.replaceChildren(screen);
    if (button) {
      const place = coin.getBoundingClientRect();
      coin.style.setProperty('--from-x', `${button.x + button.width / 2 - place.x - place.width / 2}px`);
      coin.style.setProperty('--from-y', `${button.y + button.height / 2 - place.y - place.height / 2}px`);
      coin.style.setProperty('--from-size', 26 / place.width);
      coin.classList.add('flies');
    }
    const flight = button && !calm.matches && new Promise(resolve => setTimeout(resolve, FLIGHT_MS));
    data = await load();
    await flight;
    if (!screen.isConnected) return;
    if (!designs || (data && !data.history)) design = undefined;
    if (data) draw('open');
    else body.replaceChildren(noAnswer(() => open()));
  }

  refreshOpen = async () => {
    if (!screen.isConnected || !data) return;
    const answer = await load();
    // Answers may come in another order than they were asked for.
    if (answer?.readAt >= data.readAt) data = answer;
    if (screen.isConnected) draw();
  };
  await open(from);
}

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
    !view.design && months(view),
    hero(view),
    view.design === 'strip' && designs.monthsStrip(view),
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

function months(view) {
  const pair = [view.month, view.otherMonth].sort();
  return h('div', { class: 'months', role: 'group', 'aria-label': 'Місяць' }, pair.map(month =>
    h('button', { 'aria-pressed': String(month === view.month), onclick: () => view.show(month) }, capital(monthName(month)))));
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
  if (!view.isThisMonth || !view.total.isEmpty || view.otherTotal.isEmpty) return;
  return h('button', { class: 'then', onclick: () => view.show(view.otherMonth) },
    h('span', {}, h('small', {}, `Увесь ${monthName(view.otherMonth)}`), h('b', {}, money(view.otherTotal.pay))), icon('next'));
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
