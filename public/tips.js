// Prototype: her tips on the earnings screen, in one of two places. Nothing is saved, a reload brings the made-up ones back.
//   'bar':  the button is in the bar under the thumb and opens a sheet; the tips stand beside the sums they belong to.
//   'card': one card holds the button, the entries and all the totals; a sum is chosen in place.
// The sums of GBar are only read here, never changed.
import { h, icon, dayAndMonth, capital } from './kit.js';
import { mondayOf, money, monthName } from './earnings-figures.js';

const QUICK = [50, 100, 200];
const MOST_DIGITS = 5;
const UNDO_MS = 6000;
/** The second half of a double tap must not hit what has just appeared under the finger. */
const DOUBLE_TAP_MS = 300;

/** Outlives the screen, so that a look at the schedule doesn't lose them. */
let list;
let nextId = 1;

/** `redraw` draws the page again after every change. */
export function tipsOn(screen, place, redraw) {
  /** What is being added or fixed in the card: { at: 'card' | 'chart', date, entry, isTyping }. */
  let editing;
  /** The entry that has just come, for its little jump. */
  let fresh;
  let deafUntil = 0;
  let undoTimer;
  const undoBar = h('div', { class: 'tip-undo', role: 'status' });
  screen.append(undoBar);

  const tap = action => () => {
    if (performance.now() < deafUntil) return;
    deafUntil = performance.now() + DOUBLE_TAP_MS;
    action();
  };
  const between = (from, to) => list.filter(tip => tip.date >= from && tip.date <= to);
  const sum = tips => tips.reduce((all, { pay }) => all + pay, 0);
  const ofMonth = ({ month }) => sum(list.filter(({ date }) => date.startsWith(month)));
  const ofWeek = monday => sum(list.filter(({ date }) => mondayOf(date) === monday));

  // ---------- changes ----------

  function change(next, text) {
    const before = list;
    list = next;
    editing = undefined;
    redraw();
    fresh = undefined;
    clearTimeout(undoTimer);
    const hide = () => undoBar.replaceChildren();
    undoBar.replaceChildren(h('div', {}, h('span', {}, text),
      h('button', { onclick: tap(() => { list = before; clearTimeout(undoTimer); hide(); redraw(); }) }, 'Скасувати')));
    undoTimer = setTimeout(hide, UNDO_MS);
  }
  function save({ date, entry }, pay) {
    if (entry?.pay === pay) return close();
    if (entry) {
      fresh = entry.id;
      return change(list.map(tip => (tip === entry ? { ...tip, pay } : tip)), `Було ${money(entry.pay)}, тепер ${money(pay)}`);
    }
    fresh = `new-${nextId++}`;
    change([...list, { id: fresh, date, pay }], `Додано ${money(pay)}`);
  }
  const remove = ({ entry }) => change(list.filter(tip => tip !== entry), `Видалено ${money(entry.pay)}`);
  function close() {
    editing = undefined;
    redraw();
  }

  function edit(wanted, today) {
    if (place === 'bar') return openSheet(wanted, today);
    editing = wanted;
    redraw();
  }

  // ---------- choosing a sum ----------

  const dayText = (date, today) => (date === today ? 'за сьогодні' : `за ${dayAndMonth(date)}`);

  /** The sums, or the field for her own one. `type` switches to the field, inside the tap, or the iPhone shows no keyboard. */
  function choices({ entry, isTyping }, { onSave, onRemove, type }) {
    if (isTyping) {
      const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', 'aria-label': 'Сума чайових, гривень' });
      const done = h('button', { class: 'tip-done', disabled: true }, entry ? 'Зберегти' : 'Додати');
      const value = () => Number(input.value);
      input.addEventListener('input', () => {
        input.value = input.value.replace(/[.,].*/, '').replace(/\D/g, '').replace(/^0+/, '').slice(0, MOST_DIGITS);
        done.disabled = !value();
      });
      const submit = tap(() => value() && onSave(value()));
      return h('form', { class: 'tip-own', onsubmit: event => { event.preventDefault(); submit(); } },
        h('label', {}, input, h('span', { 'aria-hidden': 'true' }, '₴')), done);
    }
    return h('div', { class: 'tip-choices' },
      QUICK.map(pay => h('button', { class: 'tip-coin', 'aria-label': money(pay), 'aria-pressed': entry && String(entry.pay === pay), onclick: tap(() => onSave(pay)) }, String(pay))),
      h('button', { class: 'tip-other', onclick: tap(type) }, 'Інша сума'),
      entry && h('button', { class: 'tip-remove', onclick: tap(onRemove) }, 'Видалити'));
  }

  function openSheet(wanted, today) {
    const { entry, date } = wanted;
    const inside = h('div', {});
    const sheet = h('dialog', { class: 'tip-sheet', 'aria-labelledby': 'tip-title' },
      h('h2', { id: 'tip-title' }, entry ? `Чайові ${money(entry.pay)}` : 'Чайові'),
      h('p', {}, dayText(date, today)), inside,
      h('button', { class: 'quiet', onclick: tap(() => sheet.close()) }, 'Закрити'));
    const draw = isTyping => inside.replaceChildren(choices({ entry, isTyping }, {
      onSave: pay => { sheet.close(); save(wanted, pay); },
      onRemove: () => { sheet.close(); remove(wanted); },
      type: () => { draw(true); inside.querySelector('input').focus(); },
    }));
    draw(false);
    const stop = aboveKeyboard(hidden => sheet.style.setProperty('--keyboard', `${hidden}px`));
    sheet.addEventListener('click', event => event.target === sheet && tap(() => sheet.close())());
    sheet.addEventListener('close', () => { stop(); sheet.remove(); });
    document.body.append(sheet);
    sheet.showModal();
  }

  /** The same in the card, where the button was. */
  function inPlace(today) {
    const { entry, date } = editing;
    const el = h('div', { class: 'tip-edit' },
      h('header', {}, h('strong', {}, `${entry ? `Чайові ${money(entry.pay)}` : 'Чайові'} ${dayText(date, today)}`),
        h('button', { class: 'icon-button', 'aria-label': 'Закрити', onclick: tap(close) }, icon('cross'))),
      choices(editing, {
        onSave: pay => save(editing, pay), onRemove: () => remove(editing),
        type: () => { editing.isTyping = true; redraw(); screen.querySelector('.tip-own input').focus(); },
      }));
    return el;
  }
  if (place === 'card') {
    const stop = aboveKeyboard((hidden, bottom) => {
      if (!screen.isConnected) return stop();
      screen.style.setProperty('--keyboard', `${hidden}px`);
      const form = hidden && screen.querySelector('.tip-own');
      const covered = form ? form.getBoundingClientRect().bottom + 14 - bottom : 0;
      if (covered > 0) screen.querySelector('.scroll').scrollTop += covered;
    });
  }

  // ---------- on the page ----------

  const addButton = (at, date, today, kind = '') => h('button', { class: `tip-add ${kind}`, onclick: tap(() => edit({ at, date }, today)) }, '+ Чайові');
  const entries = (at, tips, today) => tips.length > 0 && h('ul', { class: 'tip-entries' }, tips.map(entry => h('li', {},
    h('button', {
      class: entry.id === fresh && 'is-fresh', 'aria-label': `Чайові ${money(entry.pay)}, змінити`,
      'aria-pressed': editing?.at === at && editing.entry === entry && 'true', onclick: tap(() => edit({ at, date: entry.date, entry }, today)),
    }, money(entry.pay)))));
  const line = (name, pay) => h('p', { class: 'tip-line' }, h('span', {}, name), h('b', {}, money(pay)));

  return {
    /** Changes whenever something here would look different. */
    get key() { return [list, editing]; },
    start(tips) { list ??= tips; },
    forget() { editing = undefined; },

    barButton: ({ today, isThisMonth }) => place === 'bar' && isThisMonth && addButton('sheet', today, today, 'in-bar'),

    hero(view) {
      const tips = ofMonth(view);
      return place === 'bar' && tips > 0 && h('div', { class: 'tip-month' }, line('Чайові', tips),
        !view.total.isEmpty && line('Разом із чайовими', view.total.pay + tips));
    },

    /** Under the sum of a day or a week. */
    tile(view, { pay, isEmpty }, isWeek) {
      const tips = isWeek ? ofWeek(mondayOf(view.lastDay)) : sum(between(view.lastDay, view.lastDay));
      return place === 'bar' && tips > 0 && h('div', { class: 'tip-tile' }, line('Чайові', tips), !isEmpty && line('Разом', pay + tips));
    },

    today({ today }) {
      const tips = between(today, today);
      return place === 'bar' && tips.length > 0 && h('div', { class: 'day tip-today' }, line('Чайові сьогодні', sum(tips)), entries('sheet', tips, today));
    },

    card(view) {
      if (place !== 'card') return;
      const { today, isThisMonth, month } = view;
      const tips = ofMonth(view);
      const thisDay = between(today, today);
      const day = view.days.find(({ date }) => date === today);
      const monday = mondayOf(today);
      const isWeekKnown = monday === mondayOf(view.lastDay);
      // [name, tips, with the pay of GBar if that is there]
      const rows = [
        isThisMonth && ['Сьогодні', sum(thisDay), day.kind === 'worked' && day.pay],
        isThisMonth && ['Цього тижня', ofWeek(monday), isWeekKnown && !view.week.isEmpty && view.week.pay],
        [capital(monthName(month)), tips, !view.total.isEmpty && view.total.pay],
      ].filter(row => row && row[1] > 0);
      if (!isThisMonth && !rows.length) return;
      return h('section', { class: 'tip-card', 'aria-label': 'Чайові' },
        isThisMonth && (editing?.at === 'card' ? inPlace(today) : addButton('card', today, today)),
        isThisMonth && entries('card', thisDay, today),
        rows.length > 0 && h('table', {},
          h('thead', {}, h('tr', {}, h('td', {}), h('th', { scope: 'col' }, 'Чайові'), h('th', { scope: 'col' }, 'Разом із чайовими'))),
          h('tbody', {}, rows.map(([name, some, pay]) => h('tr', {}, h('th', { scope: 'row' }, name), h('td', {}, money(some)),
            h('td', {}, pay === false ? '–' : money(pay + some)))))));
    },

    /** Under the services of the day she has picked in the chart. */
    day({ date, pay, kind }, today) {
      const tips = between(date, date);
      return h('div', { class: 'tip-day' },
        tips.length > 0 && [line('Чайові', sum(tips)), kind === 'worked' && line('Разом із чайовими', pay + sum(tips)), entries('chart', tips, today)],
        editing?.at === 'chart' && editing.date === date ? inPlace(today) : addButton('chart', date, today, 'is-small'));
    },
  };
}

/** The iPhone lays its keyboard over the page. Calls back with the height it hides and where it begins; returns a stop. */
function aboveKeyboard(onChange) {
  const seen = window.visualViewport;
  const tell = () => {
    const bottom = seen.offsetTop + seen.height;
    onChange(Math.max(0, Math.round(document.documentElement.clientHeight - bottom)), bottom);
  };
  for (const type of ['resize', 'scroll']) seen.addEventListener(type, tell);
  return () => { for (const type of ['resize', 'scroll']) seen.removeEventListener(type, tell); };
}
