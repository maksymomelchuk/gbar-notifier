// The schedule screen: a row of 8 days on top and their bookings below.
// A design in looks/ decides how a day looks and how days follow each other:
//   flow 'pages'  - one day at a time, swiped left and right
//   flow 'scroll' - all days in one vertical scroll, the row on top follows it
import {
  h, icon, tag, kyiv, daysBetween, dayAndMonth, weekday, weekdayShort, capital, dayName, countLabel, active, age,
  placed, focusOf, utc, monthName,
} from './kit.js';

const STALE_AFTER_MIN = 30;

// In one long scroll the mark moves to the next day over the last px before it.
const HANDOVER = 120;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
let selectedDate;
/** Changes that were on screen last time; undefined before the first schedule. */
let seen;
let timer;

const signature = (b, date) => [date, b.client, b.start, b.change.kind].join('|');

/** Shows today again the next time the schedule is drawn. */
export function openToday() {
  selectedDate = undefined;
}

export function buildView(schedule, offline, now) {
  const { date: today, time } = kyiv(now);
  // A saved schedule may start on an earlier day.
  const days = schedule.days.filter(day => day.date >= today);
  if (days[0]?.date !== today) return;

  const focus = focusOf(days[0], time);
  const clockNow = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return {
    now, today, time, days, offline, focus,
    past: new Set(placed(days[0]).filter(i => i.to <= clockNow).map(i => i.booking)),
    updatedAt: new Date(schedule.updatedAt),
  };
}

/**
 * Draws the schedule into `root` and keeps the clock running.
 * `offset` is the difference between the shown clock and the phone's one; only the preview has one.
 */
export function showSchedule(root, { schedule, offline, offset, look, onSettings, onNoData }) {
  clearInterval(timer);
  let minute;

  const draw = quiet => {
    const now = new Date(Date.now() + offset);
    const view = buildView(schedule, offline, now);
    if (!view) return onNoData();
    minute = view.time;
    render(root, view, look, onSettings, quiet);
  };

  draw(false);
  timer = setInterval(() => {
    const shell = root.querySelector('.shell');
    if (!shell) return clearInterval(timer);
    if (shell.dataset.moving || document.hidden || document.querySelector('dialog[open]')) return;
    if (kyiv(new Date(Date.now() + offset)).time !== minute) draw(true);
  }, 5000);
}

function render(root, view, look, onSettings, quiet) {
  const { days, today } = view;
  if (!days.some(day => day.date === selectedDate)) selectedDate = today;

  const known = seen;
  seen = new Set(days.flatMap(day => day.bookings.filter(b => b.change).map(b => signature(b, day.date))));
  view.arrived = (booking, date) =>
    Boolean(known && !quiet && booking.change && !known.has(signature(booking, date)));

  const old = root.querySelector('.shell');
  const scrolled = new Map([...(old?.querySelectorAll('.page') ?? [])].map(p => [p.dataset.date, p.scrollTop]));

  const scrollTop = old?.querySelector('.flow').scrollTop;

  const title = h('h1', {});
  const subtitle = h('p', {});
  const back = h('button', { class: 'to-today', onclick: () => goTo(today) }, 'Сьогодні');
  view.goTo = goTo;
  const picker = h('nav', { class: 'days', 'aria-label': 'Дні' }, h('i', { class: 'thumb' }), days.map(day => dayButton(day, view, goTo)));
  const flow = h('div', { class: 'flow' }, days.map(day =>
    h('section', { class: 'page', 'data-date': day.date, 'aria-label': dayName(day.date, today) }, look.dayPage(day, view))));
  const paged = look.flow === 'pages';
  const footer = look.footer?.(view, goTo);

  const shell = h('div', { class: `shell ${look.flow}${old || quiet ? ' quiet' : ''}` },
    h('header', { class: 'top' },
      h('div', { class: 'grow' }, title, subtitle),
      back,
      h('button', { class: 'icon-button', 'aria-label': 'Налаштування', onclick: onSettings }, icon('gear'))),
    picker,
    freshness(view),
    changesStrip(view, goTo),
    flow,
    footer);

  const buttons = [...picker.querySelectorAll('button')];
  const pages = [...flow.children];

  function settle(index) {
    const day = days[index];
    selectedDate = day.date;
    if (paged) {
      title.textContent = dayName(day.date, today);
      subtitle.textContent = daysBetween(today, day.date) < 2
        ? `${capital(weekday(day.date))}, ${dayAndMonth(day.date)}`
        : dayAndMonth(day.date);
    } else {
      title.textContent = monthName(day.date);
    }
    back.toggleAttribute('hidden', day.date === today);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    if (paged) pages.forEach((page, i) => (page.inert = i !== index));
  }

  /** Which day is on screen; a fraction while the next one is coming in. */
  function position() {
    if (paged) return flow.scrollLeft / flow.clientWidth;
    const index = Math.max(0, pages.findLastIndex(page => page.offsetTop <= flow.scrollTop + 1));
    const left = pages[index].offsetTop + pages[index].offsetHeight - flow.scrollTop;
    const handover = Math.min(HANDOVER, pages[index].offsetHeight / 2);
    return pages[index + 1] ? index + Math.max(0, 1 - left / handover) : index;
  }

  function scrollToDay(index, behavior) {
    if (paged) flow.scrollTo({ left: index * flow.clientWidth, behavior });
    else flow.scrollTo({ top: pages[index].offsetTop, behavior });
  }

  function goTo(date, booking) {
    const index = days.findIndex(day => day.date === date);
    const behavior = calm.matches ? 'instant' : 'smooth';
    const el = booking && pages[index].querySelector(`[data-booking="${CSS.escape(booking.id)}"]`);
    if (paged || !el) scrollToDay(index, behavior);
    if (!el) return;
    bringIntoView(paged ? pages[index] : flow, el, behavior);
    el.classList.remove('spot');
    void el.offsetWidth;
    el.classList.add('spot');
  }

  // The mark on the chosen day follows the finger.
  let at = days.findIndex(day => day.date === selectedDate);
  let still;
  flow.addEventListener('scroll', () => {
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
  if (!paged && old) {
    flow.scrollTop = scrollTop;
  } else {
    scrollToDay(at, 'instant');
    if (!paged) bringIntoView(flow, pages[at].querySelector('.focus'), 'instant');
  }
  if (paged) {
    for (const page of pages) {
      if (scrolled.has(page.dataset.date)) page.scrollTop = scrolled.get(page.dataset.date);
      else bringIntoView(page, page.querySelector('.focus'), 'instant');
    }
  }
  look.ready?.(shell, flow, view);
}

/** Layout position inside `scroller`; unlike getBoundingClientRect it ignores running animations. */
function topInside(scroller, el) {
  let top = 0;
  for (let node = el; node && node !== scroller; node = node.offsetParent) top += node.offsetTop;
  return top;
}

/** Scrolls as little as possible to show the whole booking, and stops at the edge of a booking. */
function bringIntoView(scroller, el, behavior) {
  if (!el) return;
  const top = topInside(scroller, el);
  const covered = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  const lowest = top + el.offsetHeight + 12 - (scroller.clientHeight - covered);
  const isVisible = top >= scroller.scrollTop && lowest <= scroller.scrollTop;
  if (isVisible) return;
  const edges = [...el.parentElement.children].map(item => topInside(scroller, item) - 8);
  scroller.scrollTo({ top: Math.min(edges.find(edge => edge >= lowest) ?? top, top - 8), behavior });
}

function dayButton(day, view, goTo) {
  const count = active(day).length;
  const changed = day.bookings.some(b => b.change);
  return h('button', {
    class: [day.date === view.today && 'today', changed && 'has-change', !count && 'free',
      day.bookings.some(b => view.arrived(b, day.date)) && 'arrived'].filter(Boolean).join(' '),
    'aria-label': `${dayName(day.date, view.today)}, ${dayAndMonth(day.date)}, ${countLabel(count)}${changed ? ', є зміни' : ''}`,
    onclick: () => goTo(day.date),
  },
    h('small', {}, weekdayShort(day.date)),
    h('b', {}, String(utc(day.date).getUTCDate())),
    h('span', { class: 'count' }, count ? String(count) : '–'));
}

function freshness({ updatedAt, now, today, offline }) {
  const at = kyiv(updatedAt);
  const when = at.date === today ? `о ${at.time}` : `${dayAndMonth(at.date)} о ${at.time}`;
  if (offline) {
    return h('p', { class: 'notice', role: 'status' },
      h('strong', {}, 'Немає звʼязку. '), `Розклад збережено ${when}, ${age(updatedAt, now)}.`);
  }
  if (now - updatedAt > STALE_AFTER_MIN * 60_000) {
    return h('p', { class: 'notice', role: 'status' },
      h('strong', {}, 'GBar не відповідає. '), `Останнє оновлення ${when}, ${age(updatedAt, now)}.`);
  }
}

/** Every recent change, one tap away from its booking. */
function changesStrip(view, goTo) {
  const changes = view.days.flatMap(day => day.bookings.filter(b => b.change).map(b => ({ b, date: day.date })));
  if (!changes.length) return;
  return h('div', { class: 'changes', role: 'group', 'aria-label': 'Останні зміни' }, changes.map(({ b, date }) =>
    h('button', { class: `change${view.arrived(b, date) ? ' arrived' : ''}`, onclick: () => goTo(date, b) },
      tag(b.change.kind),
      h('span', {}, `${date === view.today ? '' : `${weekdayShort(date)} `}${b.start} ${b.client.split(' ')[0]}`))));
}
