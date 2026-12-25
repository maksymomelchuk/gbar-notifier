// The earnings screen. Amounts are hidden every time it opens and whenever the app is left;
// while they are hidden there is not a single one in the page.
import { h, icon, weekday, dayAndMonth } from './kit.js';
import { figures, monthName, money, servicesLabel } from './earnings-figures.js';
import { coin } from './earnings-coin.js';
import { calendar } from './earnings-calendar.js';

const LOOKS = { coin, calendar };

/** Hides the amounts of the screen that is open now. */
let hideOpen = () => {};
let reloadOpen = () => {};
// Without waiting for a frame: iOS takes the picture for the app switcher right away.
window.addEventListener('blur', () => hideOpen());
window.addEventListener('pagehide', () => hideOpen());
document.addEventListener('visibilitychange', () => (document.hidden ? hideOpen() : reloadOpen()));

/** The two ways in from the schedule: a coin in the header, or a line under the bookings of a day. */
export function entrance(look, onOpen) {
  return look === 'calendar'
    ? { foot: () => h('button', { class: 'earn-line', onclick: onOpen }, hryvnia(), h('span', {}, 'Заробіток'), icon('next')) }
    : { top: () => h('button', { class: 'icon-button earn-open', 'aria-label': 'Заробіток', onclick: onOpen }, hryvnia()) };
}

export const hryvnia = () => h('i', { class: 'hryvnia', 'aria-hidden': 'true' }, '₴');

export function eye(open) {
  const svg = icon('check');
  svg.firstChild.setAttribute('d', open
    ? 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'
    : 'M3 9.5c2 3 5.2 5 9 5s7-2 9-5M12 14.5V18M6.5 13l-1.8 2.8M17.5 13l1.8 2.8');
  return svg;
}

/** `load` answers { earnings, now }, or nothing without a connection. */
export async function showEarnings(root, { look, load, onBack }) {
  const screen = h('div', { class: `earn earn-${look}` });
  let data;
  let month;
  let revealed = false;

  const draw = move => {
    const view = data && {
      ...figures(data.earnings, data.now, month), revealed,
      reveal: () => { revealed = true; draw('reveal'); screen.querySelector('[data-total]')?.focus({ preventScroll: true }); },
      show: other => { month = other; draw('month'); },
    };
    screen.dataset.move = move;
    screen.classList.toggle('is-open', revealed);
    screen.replaceChildren(
      h('header', { class: 'top' },
        h('button', { class: 'icon-button', 'aria-label': 'Назад до розкладу', onclick: onBack }, icon('back')),
        h('div', { class: 'grow' }, h('h1', {}, 'Заробіток'), h('p', { role: 'status' }, view?.status ?? '')),
        revealed && h('button', { class: 'hide-amounts', onclick: () => hide('hide') }, eye(false), 'Сховати')),
      ...body(view).filter(Boolean));
  };

  const body = view => {
    if (!view) return data === null ? [message('Немає звʼязку', 'Перевірте інтернет і спробуйте знову.', 'Спробувати знову', reload)] : [];
    if (view.neverRead) return [message('Перші суми будуть увечері', 'Дані з GBar приходять раз на день, о 20:00. Зазирніть сюди після цього.')];
    return [lateNotice(view), ...LOOKS[look](view)];
  };

  const hide = move => {
    if (!revealed) return;
    revealed = false;
    month = undefined;
    draw(move);
  };
  const reload = async () => {
    data = await load() ?? data ?? null;
    if (screen.isConnected) draw('open');
  };

  hideOpen = () => screen.isConnected && hide('none');
  reloadOpen = () => screen.isConnected && reload();
  draw('open');
  root.replaceChildren(screen);
  await reload();
}

function message(title, text, action, onclick) {
  return h('section', { class: 'earn-message' },
    h('div', { class: 'coin is-empty' }, hryvnia()),
    h('h2', {}, title), h('p', {}, text),
    action && h('button', { class: 'primary', onclick }, action));
}

function lateNotice({ daysLate, lastDay }) {
  if (!daysLate) return;
  return h('p', { class: 'notice' }, h('strong', {}, 'GBar не відповів. '),
    `Є суми по ${dayAndMonth(lastDay)} включно, наступна спроба о 20:00.`);
}

// ---------- words both versions share ----------

export const TODAY_LATER = 'Сьогоднішні суми зʼявляться після 20:00';
/** Today is simply not over; a missed reading has its own notice. */
export const waitsForTonight = view => !view.isTodayRead && !view.daysLate;

/** The best day is worth naming only among several. */
export function pickedTitle(day, view) {
  const isBest = day === view.best && view.days.filter(d => d.count).length > 2;
  return isBest ? `Найкращий день: ${dayTitle(day).toLowerCase()}` : dayTitle(day);
}

export const dayTitle = ({ date }) => `${weekday(date)[0].toUpperCase()}${weekday(date).slice(1)}, ${dayAndMonth(date)}`;

export function dayText(day, view) {
  if (day.date === view.today && waitsForTonight(view)) return 'Буде після 20:00';
  if (day.kind === 'worked') return `${money(day.pay)}, ${servicesLabel(day.count)}`;
  return day.kind === 'free' ? 'Вільний день' : 'Ще немає даних';
}

/** What to say instead of a total while the month has none. */
export const emptyMonth = view => (view.days[0].date > view.lastDay
  ? { title: `${capitalMonth(view.month)} щойно почався`, text: 'Перші суми будуть сьогодні після 20:00' }
  : { title: 'Поки без сум', text: 'Цього місяця послуг ще не було' });

/** While the month is empty, the finished one is the number worth a tap. */
export const lastMonthButton = view => view.isThisMonth && !view.total.count && view.otherTotal.count > 0
  && h('button', { class: 'then', onclick: () => view.show(view.otherMonth) },
    h('span', {}, h('small', {}, `Увесь ${monthName(view.otherMonth)}`), h('b', {}, money(view.otherTotal.pay))), icon('next'));

/** How far ahead of the last month; the second half moves to a new line as a whole. */
export const aheadText = ({ more, than }) => [h('b', {}, `На ${money(more)} більше,`), ' ', h('span', { class: 'whole' }, than)];

export const capitalMonth = month => monthName(month)[0].toUpperCase() + monthName(month).slice(1);

/** "2 140 ₴" with a sign smaller than the number. */
export function amount(n) {
  const [number, sign] = [money(n).slice(0, -2), '₴'];
  return h('span', { class: `amount${number.length > 6 ? ' is-long' : ''}` }, number, h('i', {}, `\u00a0${sign}`));
}
