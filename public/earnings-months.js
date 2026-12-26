// Ways to the past months: a wall of years one step away, or a strip of months under the total.
import { h, icon, capital } from './kit.js';
import { monthName, money } from './earnings-figures.js';

const yearOf = month => month.slice(0, 4);
const isLong = text => (text.length > 6 ? ' is-long' : '');
const digits = n => money(n).slice(0, -2);
const fullName = month => `${capital(monthName(month))} ${yearOf(month)}`;
const spoken = m => `${fullName(m.month)}: ${m.isEmpty ? 'без сум' : money(m.pay)}`;

/** Newest year first; the months of each in order. */
function byYear(months) {
  const years = new Map();
  for (const m of months) years.set(yearOf(m.month), [...(years.get(yearOf(m.month)) ?? []), m]);
  return [...years].reverse().map(([year, list]) => ({
    year, list,
    pay: list.reduce((all, m) => all + m.pay, 0),
    best: list.reduce((top, m) => (m.pay > (top?.pay ?? 0) ? m : top), undefined),
  }));
}
const share = (m, months) => Math.max(0, m.pay / Math.max(1, ...months.map(({ pay }) => pay)));

// ---------- «Роки» ----------

/** Under the thumb: the months next to this one, and all of them. */
export function monthsBar(view, openAll) {
  const at = view.months.findIndex(m => m.month === view.month);
  const step = (m, kind) => (m
    ? h('button', { class: kind, 'aria-label': fullName(m.month), onclick: () => view.show(m.month) },
      kind === 'before' && icon('back'), capital(monthName(m.month)), kind === 'after' && icon('next'))
    : h('span', {}));
  return h('nav', { class: 'months-bar', 'aria-label': 'Місяці' },
    step(view.months[at - 1], 'before'),
    h('button', { class: 'all', onclick: openAll }, 'Усі місяці'),
    step(view.months[at + 1], 'after'));
}

/** Every year has the same twelve places, so summers stand under summers. */
export function yearsWall(view) {
  return h('div', { class: 'dome wall' }, byYear(view.months).map(({ year, list, pay, best }) => {
    const known = new Map(list.map(m => [m.month, m]));
    const places = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    // Whole rows without a month are left out: before the first one and after this one.
    const rows = [0, 4, 8].map(i => places.slice(i, i + 4)).filter(row => row.some(month => known.has(month)));
    return h('section', { class: 'year' },
      h('header', {}, h('h2', {}, year), list.some(m => !m.isEmpty) && h('b', {}, money(pay)),
        best && list.length > 1 && h('p', {}, `Найкращий місяць: ${monthName(best.month)}`)),
      h('div', { class: 'grid' }, rows.flat().map(month => {
        const m = known.get(month);
        if (!m) return h('span', { class: 'place', 'aria-hidden': 'true' }, monthName(month));
        const el = h('button', {
          class: `place${m === best && list.length > 1 ? ' best' : ''}`, 'aria-label': spoken(m), 'aria-current': month === view.month && 'true',
          onclick: () => view.show(month),
        }, h('small', {}, monthName(month)), h('b', { class: isLong(digits(m.pay)).trim() }, m.isEmpty ? '–' : digits(m.pay)));
        el.style.setProperty('--v', share(m, view.months));
        return el;
      })));
  }));
}

// ---------- «Стрічка» ----------

/** All months as columns, this one at the right end. The line above speaks of the year in sight. */
export function monthsStrip(view) {
  const years = byYear(view.months);
  const year = h('span', {});
  const total = h('b', {});
  const say = name => {
    // On the first days of January the finished year says more than an empty one.
    const shown = years.find(y => y.year <= name && y.list.some(m => !m.isEmpty)) ?? years[0];
    year.textContent = `${shown.year} рік`;
    total.textContent = money(shown.pay);
  };
  const columns = view.months.map((m, i) => {
    const el = h('button', {
      class: m.isEmpty && 'free', 'aria-label': spoken(m), 'aria-pressed': String(m.month === view.month),
      onclick: () => view.show(m.month),
    }, h('i', {}, h('u', {})), h('span', {}, monthName(m.month).slice(0, 3)),
    h('small', {}, i === 0 || m.month.endsWith('-01') ? yearOf(m.month) : ''));
    el.style.setProperty('--v', share(m, view.months));
    return el;
  });
  const strip = h('div', { class: 'strip', role: 'group', 'aria-label': 'Місяці' }, columns);
  strip.addEventListener('scroll', () => {
    const from = strip.scrollLeft;
    const inSight = el => el.offsetLeft >= from - 10 && el.offsetLeft + el.offsetWidth <= from + strip.clientWidth + 10;
    if (inSight(columns[view.months.findIndex(m => m.month === view.month)])) return say(yearOf(view.month));
    const middle = columns.findLastIndex(el => el.offsetLeft <= from + strip.clientWidth / 2);
    say(yearOf(view.months[Math.max(0, middle)].month));
  }, { passive: true });
  say(yearOf(view.month));
  return h('section', { class: 'by-month' }, h('p', { class: 'year-line' }, year, total), strip);
}

/** Puts the strip where it was, and then the chosen month into sight. */
export function placeStrip(root, before) {
  const strip = root.querySelector('.strip');
  if (!strip) return;
  const chosen = strip.querySelector('[aria-pressed=true]');
  const middle = chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2;
  strip.scrollLeft = before ?? middle;
  if (before !== undefined) strip.scrollTo({ left: middle, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
