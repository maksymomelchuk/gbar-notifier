// «Світло»: every booking has the colour of its hour, from apricot morning to blue evening.
import {
  h, icon, tag, active, capital, countLabel, dayAndMonth, dayName, daysBetween, duration, headline, bookingProps,
  minutes, thenButton, wasText, weekday, elapsed,
} from '../kit.js';

export const flow = 'scroll';

// Hour, colour on a light background, colour on a dark one.
const LIGHT = [
  [8, [255, 211, 145], [150, 82, 38]],
  [11, [255, 187, 160], [156, 56, 72]],
  [14, [255, 170, 201], [146, 42, 112]],
  [17, [221, 178, 250], [104, 54, 166]],
  [20, [168, 180, 255], [48, 66, 190]],
];

function colourAt(min, theme) {
  const hour = Math.min(20, Math.max(8, min / 60));
  const next = Math.max(1, LIGHT.findIndex(([h]) => h >= hour));
  const [from, to] = [LIGHT[next - 1], LIGHT[next]];
  const share = (hour - from[0]) / (to[0] - from[0]);
  return `rgb(${from[theme].map((c, i) => Math.round(c + (to[theme][i] - c) * share)).join(' ')})`;
}

export function dayPage(day, view) {
  const isToday = day.date === view.today;
  const name = dayName(day.date, view.today);
  const date = `${daysBetween(view.today, day.date) < 2 ? `${weekday(day.date)}, ` : ''}${dayAndMonth(day.date)}`;
  const quietDay = !day.bookings.length || (isToday && !view.focus.current && !view.focus.next);
  const head = quietDay && headline(day, view);
  return [
    h('h2', {}, name, h('small', {}, date), h('small', { class: 'total' }, active(day).length > 0 && countLabel(active(day).length))),
    head && h('div', { class: 'rest' }, h('strong', {}, head.big), isToday && thenButton(head, view)),
    day.bookings.length > 0 && h('ul', {}, day.bookings.map((b, i) => card(b, i, day, view))),
  ];
}

function card(booking, order, day, view) {
  const props = bookingProps(booking, day, view);
  const kind = booking.change?.kind;
  const isNext = props.class.includes('next');
  const isCurrent = props.class.includes('current');
  if (isNext) props.class += ' focus';
  const note = wasText(booking, day.date) ?? booking.service;

  const el = h('li', props,
    isNext && h('p', { class: 'label' }, h('span', {}, 'Далі'), h('b', {}, `через ${duration(view.focus.next.wait)}`)),
    isCurrent && h('p', { class: 'label' }, h('span', {}, 'Зараз'), h('b', {}, `ще ${duration(view.focus.current.to - minutes(view.time))}`)),
    h('div', { class: 'time' }, h('b', {}, booking.start), booking.end && h('span', {}, `– ${booking.end}`)),
    h('strong', {}, booking.client),
    note && h('span', { class: 'note' }, note),
    kind && tag(kind));

  const from = minutes(booking.start);
  const to = booking.end ? minutes(booking.end) : from + 60;
  for (const [theme, name] of [[1, 'light'], [2, 'dark']]) {
    el.style.setProperty(`--${name}-from`, colourAt(from, theme));
    // The far end runs ahead by an hour, so that even a short booking shows the light moving on.
    el.style.setProperty(`--${name}-to`, colourAt(to + 60, theme));
  }
  // A longer visit is a slightly taller card.
  if (booking.end) el.style.setProperty('--tall', `${Math.min(120, 40 + (to - from) * 0.42)}px`);
  el.style.setProperty('--order', order);
  if (isCurrent) el.style.setProperty('--elapsed', elapsed(view));
  return el;
}

/** The next client stays at the thumb while other days are on screen. */
export function footer(view, goTo) {
  const { next } = view.focus;
  if (!next) return;
  return h('button', { class: 'next-bar', onclick: () => goTo(view.today, next.booking) },
    h('b', {}, next.booking.start),
    h('span', {}, h('small', {}, `Далі через ${duration(next.wait)}`), h('strong', {}, next.booking.client)),
    icon('up'));
}

export function ready(shell, flow, view) {
  // The top of the screen has the light of this very hour.
  const now = minutes(view.time);
  shell.style.setProperty('--now-light', colourAt(now, 1));
  shell.style.setProperty('--now-dark', colourAt(now, 2));

  const card = flow.querySelector('.focus');
  const bar = shell.querySelector('.next-bar');
  if (!card || !bar) return;
  new IntersectionObserver(([entry]) => {
    bar.inert = entry.isIntersecting;
    bar.classList.toggle('shown', !entry.isIntersecting);
  }, { root: flow, threshold: 0.4 }).observe(card);
}
