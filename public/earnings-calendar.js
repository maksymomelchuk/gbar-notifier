// «Календар»: the month as discs, a bigger one for a better day; under it the services
// are set like the names on a concert poster, the first one is the star.
import { h, icon, weekdayShort, utc } from './kit.js';
import { money, servicesLabel, times } from './earnings-figures.js';
import { eye, dayTitle, dayText, pickedTitle, emptyMonth, capitalMonth, amount, waitsForTonight, TODAY_LATER, aheadText, lastMonthButton } from './earnings.js';

/** Always the same number of discs, so that they don't tell how long the hidden number is. */
const COVER = 5;

export function calendar(view) {
  const content = view.revealed ? opened(view) : closed(view);
  return [h('div', { class: 'scroll' }, h('div', { class: 'sky' }, content),
    view.revealed ? view.services.length > 0 && lineUp(view) : closedLineUp())];
}

const cover = n => h('span', { class: 'cover', 'aria-hidden': 'true' }, Array.from({ length: n }, () => h('i', {})));

function closed(view) {
  return [
    h('button', { class: 'closed', onclick: view.reveal },
      h('span', { class: 'label' }, capitalMonth(view.month)),
      cover(COVER),
      h('span', { class: 'hint' }, eye(true), 'Показати суми')),
    grid(view),
  ];
}

function opened(view) {
  const line = h('p', { class: 'picked', role: 'status' });
  const other = h('button', { class: 'other', onclick: () => view.show(view.otherMonth) },
    view.isThisMonth && icon('back'), capitalMonth(view.otherMonth), !view.isThisMonth && icon('next'));
  const empty = !view.total.count && emptyMonth(view);
  return [
    lastMonthButton(view) ? undefined : h('div', { class: 'head' },
      h('p', { class: 'label' }, empty ? capitalMonth(view.month) : `Нараховано за ${view.span}`), other),
    empty
      ? h('p', { class: 'nothing', 'data-total': true, tabindex: '-1' }, empty.title, h('span', {}, empty.text))
      : h('p', { class: 'total', 'data-total': true, tabindex: '-1' }, amount(view.total.pay)),
    view.ahead && h('p', { class: 'ahead' }, aheadText(view.ahead)),
    view.isThisMonth && h('div', { class: 'recent' }, [view.recent, view.week].map(({ label, pay, count }) =>
      h('p', {}, h('span', {}, label), h('b', {}, count ? money(pay) : 'Вільний день')))),
    view.isThisMonth && !empty && waitsForTonight(view) && h('p', { class: 'later' }, TODAY_LATER),
    lastMonthButton(view),
    view.best && line,
    grid(view, line),
  ];
}

function grid(view, line) {
  const monday = (utc(view.days[0].date).getUTCDay() + 6) % 7;
  let chosen;
  const pick = (day, el) => {
    chosen?.setAttribute('aria-pressed', 'false');
    chosen = el;
    el.setAttribute('aria-pressed', 'true');
    line.replaceChildren(h('span', {}, pickedTitle(day, view)), h('b', {}, dayText(day, view)));
  };
  const cells = view.days.map(day => {
    const canPick = view.revealed && view.best && day.kind !== 'future';
    const el = h(canPick ? 'button' : 'div', {
      class: `cell ${day.kind}${day.date === view.today ? ' today' : ''}`,
      'aria-label': canPick && `${dayTitle(day)}: ${dayText(day, view)}`,
      'aria-pressed': canPick && 'false',
      onclick: canPick && (() => pick(day, el)),
    }, h('small', {}, String(day.day)), h('i', {}));
    // The area of a disc is the amount, so its width is a square root.
    if (view.revealed && day.count) el.style.setProperty('--v', Math.sqrt(Math.max(0, day.pay) / view.best.pay));
    el.style.setProperty('--n', day.day);
    return el;
  });
  if (monday) cells[0].style.setProperty('grid-column', monday + 1);
  if (view.revealed && view.best) pick(view.best, cells[view.best.day - 1]);
  return h('div', { class: 'month', 'aria-hidden': String(!view.revealed) },
    Array.from({ length: 7 }, (_, i) => h('span', { class: 'weekday' }, weekdayShort(`2026-06-0${i + 1}`))), cells);
}

const closedLineUp = () => h('div', { class: 'dome line-up', 'aria-hidden': 'true' },
  h('h2', {}, 'Що принесло найбільше'), h('div', { class: 'bars' }, h('i', {}), h('i', {}), h('i', {})));

function lineUp(view) {
  return h('section', { class: 'dome line-up' },
    h('h2', {}, 'Що принесло найбільше'),
    h('ol', {}, view.services.map(({ name, pay, count }) =>
      h('li', {}, h('strong', {}, name), h('span', {}, h('b', {}, money(pay)), `, ${times(count)}`)))),
    h('p', { class: 'sub' }, `Разом ${servicesLabel(view.total.count)}`));
}
