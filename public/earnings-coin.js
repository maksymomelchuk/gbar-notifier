// «Монета»: the disc is a closed coin; one tap and it grows into the page with the numbers.
import { h } from './kit.js';
import { money, servicesLabel, times } from './earnings-figures.js';
import { hryvnia, eye, dayTitle, dayText, pickedTitle, emptyMonth, capitalMonth, amount, waitsForTonight, TODAY_LATER, aheadText, lastMonthButton } from './earnings.js';

const TOP_SERVICES = 5;

export function coin(view) {
  if (!view.revealed) {
    return [h('button', { class: 'closed', onclick: view.reveal },
      h('span', { class: 'coin' }, hryvnia()),
      h('span', { class: 'hint' }, eye(true), 'Показати суми'))];
  }
  return [h('div', { class: 'scroll' }, h('div', { class: 'dome' },
    months(view),
    hero(view),
    view.isThisMonth && recent(view),
    lastMonthButton(view),
    view.best && chart(view),
    view.services.length > 0 && services(view)))];
}

function months(view) {
  const pair = [view.month, view.otherMonth].sort();
  return h('div', { class: 'months', role: 'group', 'aria-label': 'Місяць' }, pair.map(month =>
    h('button', { 'aria-pressed': String(month === view.month), onclick: () => month !== view.month && view.show(month) }, capitalMonth(month))));
}

function hero(view) {
  if (!view.total.count) {
    const { title, text } = emptyMonth(view);
    return h('div', { class: 'hero' }, h('p', { class: 'big', 'data-total': true, tabindex: '-1' }, title), h('p', { class: 'sub' }, text));
  }
  return h('div', { class: 'hero' },
    h('p', { class: 'label' }, `Нараховано за ${view.span}`),
    h('p', { class: 'total', 'data-total': true, tabindex: '-1' }, amount(view.total.pay)),
    h('p', { class: 'sub' }, view.ahead
      ? aheadText(view.ahead)
      : servicesLabel(view.total.count)));
}

function recent(view) {
  const tile = ({ label, pay, count }) => h('div', { class: 'tile' },
    h('span', {}, label),
    count ? amount(pay) : h('b', {}, 'Вільний день'),
    count > 0 && h('span', {}, servicesLabel(count)));
  return h('div', { class: 'recent' },
    h('div', { class: 'tiles' }, tile(view.recent), tile(view.week)),
    view.total.count > 0 && waitsForTonight(view) && h('p', {}, TODAY_LATER));
}

/** One column a day. A finger anywhere on the chart picks the nearest day. */
function chart(view) {
  const title = h('span', {});
  const value = h('b', {});
  const columns = view.days.map(day => {
    const el = h('i', { class: day.kind }, h('u', {}));
    el.style.setProperty('--v', Math.max(0, day.pay) / view.best.pay);
    el.style.setProperty('--n', day.day);
    return el;
  });
  const known = view.days.filter(d => d.date <= view.lastDay);
  const plot = h('div', {
    class: 'plot', role: 'slider', tabindex: '0', 'aria-label': 'Суми по днях',
    'aria-valuemin': 1, 'aria-valuemax': known.length,
    // Not on touch itself: the same finger may be about to scroll the page.
    onclick: event => pointed(event),
    onpointerdown: event => (from = event),
    onpointermove: event => {
      if (!event.buttons || !from) return;
      const [x, y] = [Math.abs(event.clientX - from.clientX), Math.abs(event.clientY - from.clientY)];
      if (x > 6 && x > y) pointed(event);
    },
    onkeydown: event => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      pick(known[Math.min(known.length - 1, Math.max(0, chosen + step))]);
    },
  }, columns);
  let chosen;
  let from;
  function pick(day) {
    columns[chosen]?.classList.remove('chosen');
    chosen = day.day - 1;
    columns[chosen].classList.add('chosen');
    title.textContent = pickedTitle(day, view);
    value.textContent = dayText(day, view);
    plot.setAttribute('aria-valuenow', day.day);
    plot.setAttribute('aria-valuetext', `${dayTitle(day)}: ${dayText(day, view)}`);
  }
  function pointed(event) {
    const { left, width } = plot.getBoundingClientRect();
    const at = Math.floor(((event.clientX - left) / width) * view.days.length);
    pick(known[Math.min(known.length - 1, Math.max(0, at))]);
  }
  pick(view.best);
  return h('section', { class: 'by-day' },
    h('h2', {}, 'По днях'),
    h('p', { class: 'picked' }, title, value),
    plot,
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, view.days.map(({ day }) => h('span', {}, day % 7 === 1 ? String(day) : ''))));
}

function services(view) {
  const row = ({ name, pay, count }) => {
    const el = h('li', { class: 'service' },
      h('div', { class: 'who' }, h('strong', {}, name), h('span', {}, times(count))),
      h('b', {}, money(pay)));
    el.style.setProperty('--v', Math.max(0, pay) / view.services[0].pay);
    return el;
  };
  const rest = view.services.slice(TOP_SERVICES);
  const list = h('ul', { class: 'list' }, view.services.slice(0, TOP_SERVICES).map(row));
  const more = rest.length > 0 && h('button', { class: 'more', onclick: () => { more.remove(); list.append(...rest.map(row)); } }, `Ще ${servicesLabel(rest.length)}`);
  return h('section', { class: 'services' }, h('h2', {}, 'Що принесло найбільше'), list, more);
}
