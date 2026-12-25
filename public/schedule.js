// The schedule screen: a row of 8 days on top and one day below, swiped left and right.
import {
  h, icon, tag, kyiv, daysBetween, dayAndMonth, weekday, weekdayShort, capital, dayName, countLabel, active, age,
  placed, focusOf, utc, minutes,
} from './kit.js';
import { dayPage } from './day.js';

const STALE_AFTER_MIN = 30;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let selectedDate;
/** Changes that were on screen last time; undefined before the first schedule. */
let seen;
let timer;
/** The day and booking a notification or a return after a long time asked for. */
let target;
/** What is on screen: `key` tells whether new data would look any different. */
let shown = {};

const signature = (b, date) => [date, b.client, b.start, b.change.kind].join('|');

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

function buildView(schedule, status, now) {
  const { date: today, time } = kyiv(now);
  // A saved schedule may start on an earlier day.
  const days = schedule.days.filter(day => day.date >= today);
  if (days[0]?.date !== today) return;

  const focus = focusOf(days[0], time);
  return {
    now, today, time, days, status, focus,
    past: new Set(placed(days[0]).filter(i => i.to <= minutes(time)).map(i => i.booking)),
    updatedAt: new Date(schedule.updatedAt),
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

  draw();
  timer = setInterval(() => {
    const shell = root.querySelector('.shell');
    if (!shell) return clearInterval(timer);
    if (shell.dataset.moving || document.hidden || document.querySelector('dialog[open]')) return;
    if (kyiv(new Date(Date.now() + offset)).time !== shown.view.time) draw();
  }, 5000);
}

function render(root, view, onSettings, onEarnings) {
  const { days, today } = view;
  if (!days.some(day => day.date === selectedDate)) selectedDate = today;

  const known = seen;
  seen = new Set(days.flatMap(day => day.bookings.filter(b => b.change).map(b => signature(b, day.date))));
  view.arrived = (booking, date) =>
    Boolean(known && booking.change && !known.has(signature(booking, date)));

  const old = root.querySelector('.shell');
  const scrolled = new Map([...(old?.querySelectorAll('.page') ?? [])].map(p => [p.dataset.date, p.scrollTop]));
  const stripLeft = old?.querySelector('.changes')?.scrollLeft;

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
      day.bookings.some(b => view.arrived(b, day.date)) && 'arrived'].filter(Boolean).join(' '),
    'aria-label': `${dayName(day.date, view.today)}, ${dayAndMonth(day.date)}, ${countLabel(count)}${changed ? ', є зміни' : ''}`,
    onclick: () => view.goTo(day.date),
  },
    h('small', {}, weekdayShort(day.date)),
    h('b', {}, String(utc(day.date).getUTCDate())),
    h('span', { class: 'count' }, count ? String(count) : '–'));
}

/** What to say about the age of the schedule; nothing when it is fresh. */
function freshnessText({ updatedAt, now, today, status }) {
  const at = kyiv(updatedAt);
  const when = at.date === today ? `о ${at.time}` : `${dayAndMonth(at.date)} о ${at.time}`;
  const saved = `Розклад збережено ${when}, ${age(updatedAt, now)}.`;
  if (status === 'offline') return ['Немає звʼязку.', saved];
  if (status === 'slow') return ['Слабкий звʼязок, оновлюємо.', saved];
  if (status === 'fresh' && now - updatedAt > STALE_AFTER_MIN * 60_000) {
    return ['GBar не відповідає.', `Останнє оновлення ${when}, ${age(updatedAt, now)}.`];
  }
}

function freshness(view) {
  const text = freshnessText(view);
  return text && h('p', { class: 'notice', role: 'status' }, h('strong', {}, `${text[0]} `), text[1]);
}

/** Every recent change, one tap away from its booking. */
function changesStrip(view) {
  const changes = view.days.flatMap(day => day.bookings.filter(b => b.change).map(b => ({ b, date: day.date })));
  if (!changes.length) return;
  return h('div', { class: 'changes', role: 'group', 'aria-label': 'Останні зміни' }, changes.map(({ b, date }) =>
    h('button', { class: `change${view.arrived(b, date) ? ' arrived' : ''}`, onclick: () => view.goTo(date, b) },
      tag(b.change.kind),
      h('span', {}, `${date === view.today ? '' : `${weekdayShort(date)} `}${b.start} ${b.client.split(' ')[0]}`))));
}
