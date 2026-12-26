// The schedule screen: a row of 8 days on top and one day below, swiped left and right.
import {
  h, icon, tag, CHANGE_LABELS, kyiv, daysBetween, dayAndMonth, weekday, weekdayShort, capital, dayName, countLabel, active, age,
  placed, focusOf, utc, minutes, whenText, isLate,
} from './kit.js';
import { dayPage } from './day.js';
import { hiddenChanges, hideChange, forgetOldChanges } from './hidden-changes.js';

/** After a × the chips move up, so a second tap at once would hit something she didn't aim at. */
const AFTER_HIDING_MS = 400;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let selectedDate;
/** Changes that were on screen last time; undefined before the first schedule. */
let seen;
let timer;
/** The day and booking a notification or a return after a long time asked for. */
let target;
/** What is on screen: `key` tells whether new data would look any different. */
let shown = {};
/** Draws again what `showSchedule` was last asked to show. */
let redraw;
let ignoreTapsUntil = 0;

/** Opens a day, and a booking on it: at once if the schedule is on screen, otherwise when it is drawn. */
export function openDay(date, bookingId) {
  selectedDate = date;
  target = { date, bookingId };
  if (shown.shell?.isConnected) followTarget();
}

function followTarget() {
  if (!target || target.followedOn === shown.shell) return;
  target.followedOn = shown.shell;
  const { days, today } = shown.view;
  // The booking may have moved to another day since the notification.
  const byId = day => day.bookings.find(b => b.id === target.bookingId);
  const day = days.find(byId) ?? days.find(d => d.date === target.date);
  shown.view.goTo(day?.date ?? today, day && byId(day), true);
}

/** The day as it will be once the server drops these changes. */
const withoutHidden = (day, hidden) => ({
  ...day,
  bookings: day.bookings.flatMap(b => {
    if (!hidden.has(b.change?.seq)) return b;
    return b.change.kind === 'cancelled' ? [] : { ...b, change: undefined };
  }),
});

function buildView(schedule, status, now) {
  const { date: today, time } = kyiv(now);
  const hidden = hiddenChanges();
  // A saved schedule may start on an earlier day.
  const days = schedule.days.filter(day => day.date >= today).map(day => withoutHidden(day, hidden));
  if (days[0]?.date !== today) return;

  const focus = focusOf(days[0], time);
  return {
    now, today, time, days, status, focus,
    changes: days.flatMap(day => day.bookings.filter(b => b.change).map(b => ({ b, date: day.date }))),
    past: new Set(placed(days[0]).filter(i => i.to <= minutes(time)).map(i => i.booking)),
    updatedAt: new Date(schedule.updatedAt),
    isLate: isLate(schedule, now),
  };
}

/**
 * Draws the schedule into `root` and keeps the clock running.
 * `status`: 'fresh' from the server, 'saved' while the server is being asked, 'slow' if that takes long, 'offline'.
 * `onEarnings` is missing while there are no earnings to open.
 * `offset` is the difference between the shown clock and the phone's one; only the preview has one.
 */
export function showSchedule(root, { schedule, status, offset = 0, onSettings, onEarnings, onNoData }) {
  clearInterval(timer);
  // Only the server knows which changes are over; a saved schedule may still show old ones.
  if (status === 'fresh') forgetOldChanges(schedule);

  const draw = () => {
    const view = buildView(schedule, status, new Date(Date.now() + offset));
    if (!view) return onNoData();
    const key = JSON.stringify([view.days, view.time, freshnessText(view), Boolean(onEarnings)]);
    // Nothing new to see: leave the screen and its opening animation alone.
    if (key !== shown.key || !shown.shell.isConnected) shown = { shell: render(root, view, onSettings, onEarnings), view, key };
    followTarget();
    // Answered: a target left behind would pull the screen away much later.
    if (status === 'fresh' || status === 'offline') target = undefined;
  };

  redraw = draw;
  draw();
  timer = setInterval(() => {
    const shell = root.querySelector('.shell');
    if (!shell) return clearInterval(timer);
    if (shell.dataset.moving || document.hidden || document.querySelector('dialog[open]')) return;
    if (kyiv(new Date(Date.now() + offset)).time !== shown.view.time) draw();
  }, 5000);
}

/** Resolves when no day is on its way: drawing anew would stop it halfway. */
export async function swipeEnded() {
  while (shown.shell?.isConnected && shown.shell.dataset.moving) await new Promise(resolve => setTimeout(resolve, 100));
}

/** She tapped × on the chip at `index`. */
async function hide(seq, index, byKeyboard) {
  hideChange(seq);
  ignoreTapsUntil = Infinity;
  await swipeEnded();
  const isOpen = shown.shell.isConnected;
  if (isOpen) redraw();
  ignoreTapsUntil = performance.now() + AFTER_HIDING_MS;
  if (!isOpen) return;
  // The × that took its place, or the one before; without chips the chosen day right above.
  const others = shown.shell.querySelectorAll('.change .hide');
  const next = others[Math.min(index, others.length - 1)] ?? shown.shell.querySelector('.days [aria-pressed=true]');
  next.focus({ preventScroll: !byKeyboard, focusVisible: byKeyboard });
}

function render(root, view, onSettings, onEarnings) {
  const { days, today } = view;
  if (!days.some(day => day.date === selectedDate)) selectedDate = today;

  const known = seen;
  seen = new Set(view.changes.map(({ b }) => b.change.seq));
  view.arrived = booking => Boolean(known && booking.change && !known.has(booking.change.seq));

  const old = root.querySelector('.shell');
  const scrolled = new Map([...(old?.querySelectorAll('.page') ?? [])].map(p => [p.dataset.date, p.scrollTop]));
  const oldStrip = old?.querySelector('.changes');
  const stripLeft = oldStrip?.scrollLeft;
  const stripHeight = oldStrip?.offsetHeight;

  const title = h('h1', {});
  const subtitle = h('p', {});
  const back = h('button', { class: 'to-today', onclick: () => goTo(today) }, 'Сьогодні');
  view.goTo = goTo;
  const strip = changesStrip(view);
  const picker = h('nav', { class: 'days', 'aria-label': 'Дні' }, h('i', { class: 'thumb' }), days.map(day => dayButton(day, view)));
  const flow = h('div', { class: 'flow' }, days.map(day =>
    h('section', { class: 'page', 'data-date': day.date, 'aria-label': dayName(day.date, today) }, dayPage(day, view))));

  const shell = h('div', { class: `shell${old ? ' redrawn' : ''}` },
    h('header', { class: 'top' },
      h('div', { class: 'grow' }, title, subtitle),
      back,
      onEarnings && h('button', { class: 'icon-button earn-open', 'aria-label': 'Заробіток', onclick: onEarnings }, h('i', { class: 'hryvnia' }, '₴')),
      h('button', { class: 'icon-button', 'aria-label': 'Налаштування', onclick: onSettings }, icon('gear'))),
    picker,
    freshness(view),
    strip,
    flow);
  shell.addEventListener('click', event => performance.now() < ignoreTapsUntil && event.stopPropagation(), true);

  const buttons = [...picker.querySelectorAll('button')];
  const pages = [...flow.children];

  function settle(index) {
    const day = days[index];
    selectedDate = day.date;
    title.textContent = dayName(day.date, today);
    subtitle.textContent = daysBetween(today, day.date) < 2
      ? `${capital(weekday(day.date))}, ${dayAndMonth(day.date)}`
      : dayAndMonth(day.date);
    back.toggleAttribute('hidden', day.date === today);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    pages.forEach((page, i) => (page.inert = i !== index));
  }

  /** Which day is on screen; a fraction while the next one is coming in. */
  const position = () => flow.scrollLeft / flow.clientWidth;
  const scrollToDay = (index, behavior) => flow.scrollTo({ left: index * flow.clientWidth, behavior });

  function goTo(date, booking, fromTop) {
    const index = days.findIndex(day => day.date === date);
    const behavior = calm.matches ? 'instant' : 'smooth';
    const el = booking && pages[index].querySelector(`[data-booking="${CSS.escape(booking.id)}"]`);
    scrollToDay(index, behavior);
    if (fromTop && !el) pages[index].scrollTo({ top: 0, behavior });
    if (!el) return;
    bringIntoView(pages[index], el, behavior);
    el.classList.remove('spot');
    void el.offsetWidth;
    el.classList.add('spot');
  }

  // The mark on the chosen day follows the finger.
  let at = days.findIndex(day => day.date === selectedDate);
  let still;
  flow.addEventListener('scroll', () => {
    // Late news from a screen that has just been replaced.
    if (!flow.clientWidth) return;
    const now = position();
    picker.style.setProperty('--at', now);
    shell.dataset.moving = 'yes';
    clearTimeout(still);
    still = setTimeout(() => delete shell.dataset.moving, 250);
    if (Math.round(now) !== at) settle(at = Math.round(now));
  }, { passive: true });
  let width;
  new ResizeObserver(() => {
    if (width !== undefined && width !== flow.clientWidth) scrollToDay(at, 'instant');
    width = flow.clientWidth;
  }).observe(flow);

  picker.style.setProperty('--at', at);
  settle(at);
  root.replaceChildren(shell);
  scrollToDay(at, 'instant');
  for (const page of pages) page.scrollTop = scrolled.get(page.dataset.date) ?? 0;
  if (strip) {
    const arrived = strip.querySelector('.arrived');
    strip.scrollLeft = arrived ? arrived.offsetLeft - strip.offsetLeft - 20 : stripLeft ?? 0;
  } else if (stripHeight && !calm.matches) {
    flow.animate([{ transform: `translateY(${stripHeight}px)` }, {}], { duration: 250, easing: 'ease-out' });
  }
  return shell;
}

/** Layout position inside `scroller`; unlike getBoundingClientRect it ignores running animations. */
function topInside(scroller, el) {
  let top = 0;
  for (let node = el; node && node !== scroller; node = node.offsetParent) top += node.offsetTop;
  return top;
}

/** Scrolls as little as possible to show the whole booking, and stops at the edge of a booking. */
function bringIntoView(scroller, el, behavior) {
  const top = topInside(scroller, el);
  const lowest = top + el.offsetHeight + 12 - scroller.clientHeight;
  const isVisible = top >= scroller.scrollTop && lowest <= scroller.scrollTop;
  if (isVisible) return;
  const edges = [...el.parentElement.children].map(item => topInside(scroller, item) - 8);
  scroller.scrollTo({ top: Math.min(edges.find(edge => edge >= lowest) ?? top, top - 8), behavior });
}

function dayButton(day, view) {
  const count = active(day).length;
  const changed = day.bookings.some(b => b.change);
  return h('button', {
    class: [day.date === view.today && 'today', changed && 'has-change',
      day.bookings.some(view.arrived) && 'arrived'].filter(Boolean).join(' '),
    'aria-label': `${dayName(day.date, view.today)}, ${dayAndMonth(day.date)}, ${countLabel(count)}${changed ? ', є зміни' : ''}`,
    onclick: () => view.goTo(day.date),
  },
    h('small', {}, weekdayShort(day.date)),
    h('b', {}, String(utc(day.date).getUTCDate())),
    h('span', { class: 'count' }, count ? String(count) : '–'));
}

/** What to say about the age of the schedule; nothing when it is fresh. */
function freshnessText({ updatedAt, isLate, now, today, status }) {
  const when = whenText(updatedAt, today);
  const saved = `Розклад збережено ${when}, ${age(updatedAt, now)}.`;
  if (status === 'offline') return ['Немає звʼязку.', saved];
  if (status === 'slow') return ['Слабкий звʼязок, оновлюємо.', saved];
  if (status === 'fresh' && isLate) {
    return ['GBar не відповідає.', `Останнє оновлення ${when}, ${age(updatedAt, now)}.`];
  }
}

function freshness(view) {
  const text = freshnessText(view);
  return text && h('p', { class: 'notice', role: 'status' }, h('strong', {}, `${text[0]} `), text[1]);
}

/** Every recent change, one tap away from its booking, and a × to hide it on this phone. */
function changesStrip(view) {
  if (!view.changes.length) return;
  return h('div', { class: 'changes', role: 'group', 'aria-label': 'Останні зміни' }, view.changes.map(({ b, date }, index) => {
    const { kind, seq } = b.change;
    const text = `${date === view.today ? '' : `${weekdayShort(date)} `}${b.start} ${b.client.split(' ')[0]}`;
    return h('div', { class: `change${view.arrived(b) ? ' arrived' : ''}` },
      h('button', { class: 'open', onclick: () => view.goTo(date, b) }, tag(kind), h('span', {}, text)),
      // A schedule saved before changes had numbers has none.
      seq && h('button', {
        class: 'hide', 'aria-label': `Сховати: ${CHANGE_LABELS[kind]}, ${text}`,
        onclick: event => hide(seq, index, event.detail === 0),
      }, icon('cross')));
  }));
}
