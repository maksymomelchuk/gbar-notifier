// The way to the other months: a bar under the thumb, and a wall of years one step away.
import { h, icon, capital } from './kit.js';
import { fullMonth, monthName, money } from './earnings-figures.js';

/** The months next to this one, and all of them. In this month her thumb finds the button for tips here. */
export function monthsBar(view, openAll) {
  const step = (month, kind) => (month
    ? h('button', { class: kind, 'aria-label': capital(fullMonth(month)), onclick: () => view.show(month) },
      kind === 'before' && icon('back'), capital(monthName(month)), kind === 'after' && icon('next'))
    : h('span', {}));
  return h('nav', { class: 'months-bar', 'aria-label': 'Місяці' },
    step(view.before, 'before'),
    view.years.length ? h('button', { class: 'all', onclick: openAll }, 'Усі місяці') : h('span', {}),
    (view.isThisMonth && view.tips.barButton()) || step(view.after, 'after'));
}

/** Every year has the same twelve places, so summers stand under summers. */
export function yearsWall(view) {
  const most = Math.max(1, ...view.years.flatMap(({ places }) => places.map(({ pay }) => pay ?? 0)));

  const place = (m, best) => {
    const name = monthName(m.month);
    // Still to come, from before her first day, or not read yet: only its name.
    if (!m.isShown) return h('span', { class: 'place', 'aria-hidden': 'true' }, name);
    const [amount, spoken] = !m.isEmpty ? [money(m.pay).slice(0, -2), money(m.pay)] : m.isThis ? ['…', 'ще без сум'] : ['–', 'без сум'];
    const el = h('button', {
      class: `place${m === best ? ' best' : ''}`, 'aria-label': `${capital(fullMonth(m.month))}: ${spoken}`,
      'aria-current': m.month === view.month && 'true', onclick: () => view.show(m.month),
    }, h('small', {}, name), h('b', { class: amount.length > 6 && 'is-long' }, amount));
    el.style.setProperty('--v', Math.max(0, m.pay / most));
    return el;
  };

  return h('div', { class: 'dome wall' }, view.years.map(({ year, places, pay, best }) => {
    // Whole rows without a month are left out: before the first one and after this one.
    const rows = [0, 4, 8].map(i => places.slice(i, i + 4)).filter(row => row.some(m => m.isShown));
    return h('section', { class: 'year' },
      h('header', {}, h('h2', {}, year), pay !== undefined && h('b', {}, money(pay)),
        best && h('p', {}, `Найкращий місяць: ${monthName(best.month)}`)),
      h('div', { class: 'grid' }, rows.flat().map(m => place(m, best))));
  }));
}
