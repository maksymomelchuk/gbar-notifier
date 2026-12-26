// Her tips on the earnings screen: the button in the bar under her thumb, the sheet it opens, and the lines beside
// the sums of GBar, which are only read here. tips-store.js talks to the server.
import { h, kyiv, dayAndMonth } from './kit.js';
import { addDays, mondayOf, money, monthBefore, monthOf } from './earnings-figures.js';
import { newTipId } from './tips-store.js';

const QUICK = [50, 100, 200];
const MOST_DIGITS = 5;
const UNDO_MS = 6000;
/** The second half of a double tap must not hit what has just appeared under the finger. */
const DOUBLE_TAP_MS = 300;

/** What to say when something was not saved. */
const FAILURES = {
  offline: 'Немає звʼязку. Спробуйте ще раз, двічі не додасться.',
  'not-saved': 'Сервер поки не може зберегти. Спробуйте ще раз за кілька хвилин.',
  refused: 'Сервер не прийняв цей день. Перевірте дату й час на телефоні.',
};
/** Another phone was faster. Its change stays, and trying again would make no sense. */
const OUTDATED = {
  changed: 'Цю суму вже змінили на іншому телефоні',
  gone: 'Цю суму вже видалили на іншому телефоні',
};

const sum = tips => tips.reduce((all, { pay }) => all + pay, 0);
const line = (name, pay) => h('p', { class: 'tip-line' }, h('span', {}, name), h('b', {}, money(pay)));

/**
 * `clock` gives the time of the screen, `redraw` draws the page again after every change, `onSignedOut` leaves it.
 * The methods that return elements take the view of figures(), or only { today, month, isThisMonth } if there are none.
 */
export function tipsOn(screen, { store, clock, redraw, onSignedOut }) {
  /** While the sheet is open: closes it. */
  let closeSheet;
  /** The entry that has just come, for its little jump. */
  let fresh;
  /** The id of an entry that may have been saved although no answer came. Used again until the server says what it has. */
  let unsure;
  let deafUntil = 0;
  let barTimer;
  const bar = h('div', { class: 'tip-bar', role: 'status' });
  screen.append(bar);

  const today = () => kyiv(clock()).date;
  const tap = action => () => {
    if (performance.now() < deafUntil) return;
    deafUntil = performance.now() + DOUBLE_TAP_MS;
    action();
  };

  /** Reads this month and the previous one, and `month` if it is older. */
  async function load(month) {
    const isOlder = month && month < monthBefore(monthOf(today()));
    const results = await Promise.all([store.read(), isOlder && store.read(month)]);
    if (results.some(result => result?.reason === 'signed-out')) return leave();
    if (results.every(result => !result || result.ok)) unsure = undefined;
  }
  function leave() {
    closeSheet?.();
    if (screen.isConnected) onSignedOut();
  }

  // ---------- after a change ----------

  /** With `isUndo` there is a way back beside the text. */
  function say(text, isUndo) {
    clearTimeout(barTimer);
    const button = isUndo && h('button', { onclick: tap(undo) }, 'Скасувати');
    bar.replaceChildren(h('div', {}, h('span', {}, text), button || ''));
    barTimer = setTimeout(() => bar.replaceChildren(), UNDO_MS);
  }
  async function undo() {
    clearTimeout(barTimer);
    bar.firstChild.classList.add('is-busy');
    const { ok, reason } = await store.undo();
    if (reason === 'signed-out') return leave();
    if (ok) bar.replaceChildren();
    else if (OUTDATED[reason]) say(OUTDATED[reason]);
    else say('Не вдалося скасувати', true);
    redraw();
  }

  // ---------- choosing a sum ----------

  const ofDay = date => (date === today() ? 'за сьогодні' : date === addDays(today(), -1) ? 'за вчора' : `за ${dayAndMonth(date)}`);

  /** For a new tip on `date`, or to fix `entry`. With `isSwitchable` she can still go over to yesterday. */
  function openSheet({ date, entry, isSwitchable }) {
    const id = entry?.id ?? unsure ?? newTipId();
    let isOpen = true;
    let isBusy = false;
    let hasFailed = false;
    const choices = h('div', {});
    const problem = h('p', { class: 'tip-problem', role: 'alert' });
    const sheet = h('dialog', { class: 'tip-sheet', 'aria-labelledby': 'tip-title' },
      // Takes the focus, or Safari draws a ring around the first button.
      h('h2', { id: 'tip-title', tabindex: '-1', autofocus: true }, entry ? `Чайові ${money(entry.pay)}` : 'Чайові'),
      isSwitchable ? daySwitch() : h('p', {}, ofDay(date)),
      choices, problem,
      h('button', { class: 'quiet', onclick: tap(() => close()) }, 'Закрити'));

    /** Both days are those of the moment of opening: midnight doesn't move the entry. */
    function daySwitch() {
      const days = [[date, 'Сьогодні'], [addDays(date, -1), 'Вчора']];
      const buttons = days.map(([day, name]) => h('button', {
        'aria-pressed': String(day === date),
        onclick: () => {
          if (isBusy) return;
          date = day;
          buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(days[i][0] === day)));
        },
      }, name));
      return h('div', { class: 'choices', role: 'group', 'aria-label': 'День' }, buttons);
    }

    const saveWith = (button, pay) => send(button, () => (entry ? store.fix(entry, pay) : store.add({ id, date, pay })),
      `${entry ? 'Тепер' : 'Додано'} ${money(pay)}${entry || date === today() ? '' : ` ${ofDay(date)}`}`, pay);

    /** The sheet stays until the server has answered, so that nothing is shown as saved before it is. */
    async function send(button, change, text, pay) {
      if (isBusy) return;
      if (entry?.pay === pay) return close();
      isBusy = true;
      problem.textContent = '';
      sheet.setAttribute('aria-busy', 'true');
      button.classList.add('is-busy');
      const [result] = await Promise.all([change(), new Promise(resolve => setTimeout(resolve, DOUBLE_TAP_MS))]);
      isBusy = false;
      sheet.setAttribute('aria-busy', 'false');
      button.classList.remove('is-busy');
      if (result.reason === 'signed-out') return leave();
      const isFinal = result.ok || OUTDATED[result.reason];
      hasFailed = !isFinal;
      if (isFinal) {
        if (!entry) unsure = undefined;
        fresh = result.tip?.id;
        say(OUTDATED[result.reason] ?? text, result.ok);
        return isOpen ? close() : redraw();
      }
      const failed = pay ? `${money(pay)} не збережено.` : 'Не видалено.';
      if (isOpen) return void (problem.textContent = `${failed} ${FAILURES[result.reason]}`);
      // A tapped notification has closed the sheet meanwhile.
      say(failed);
      settle();
    }

    function choose(isTyping) {
      if (isTyping) {
        choices.replaceChildren(ownSum(saveWith, entry));
        // Inside the tap, or the iPhone shows no keyboard.
        choices.querySelector('.tip-input').focus();
        return;
      }
      choices.replaceChildren(h('div', { class: 'tip-choices' },
        QUICK.map(pay => {
          const coin = h('button', {
            class: 'tip-coin', 'aria-label': money(pay), 'aria-pressed': entry && String(entry.pay === pay), onclick: tap(() => saveWith(coin, pay)),
          }, String(pay));
          return coin;
        }),
        h('button', { class: 'tip-other', onclick: tap(() => isBusy || choose(true)) }, 'Інша сума'),
        entry && removeButton()));
    }
    function removeButton() {
      const remove = () => send(button, () => store.remove(entry), `Видалено ${money(entry.pay)}`);
      const button = h('button', { class: 'tip-remove', onclick: tap(remove) }, 'Видалити');
      return button;
    }

    /** After a failure only a new reading can tell whether the entry has arrived all the same. */
    async function settle() {
      if (!entry) unsure = id;
      await load(monthOf(date));
      redraw();
    }
    function close() {
      if (isBusy) return;
      sheet.close();
      closed();
    }
    function closed() {
      if (!isOpen) return;
      isOpen = false;
      closeSheet = undefined;
      stopWatching();
      sheet.remove();
      redraw();
      fresh = undefined;
      if (hasFailed) settle();
    }

    choose(false);
    const stopWatching = watchKeyboard(hidden => sheet.style.setProperty('--keyboard', `${hidden}px`));
    sheet.addEventListener('click', event => event.target === sheet && tap(close)());
    sheet.addEventListener('cancel', event => isBusy && event.preventDefault());
    sheet.addEventListener('close', closed);
    closeSheet = () => { sheet.close(); closed(); };
    document.body.append(sheet);
    sheet.showModal();
  }

  // ---------- on the page ----------

  const between = (from, to) => store.list().filter(tip => tip.date >= from && tip.date <= to);
  const ofMonth = month => store.list().filter(tip => monthOf(tip.date) === month);
  /** What the chart can open, with the tips under the services. */
  const isInChart = (view, date) => Boolean(view.best) && view.days.some(day => day.date === date && day.kind !== 'unknown');
  const entries = tips => h('ul', { class: 'tip-entries' }, tips.map(entry => h('li', {},
    h('button', {
      class: entry.id === fresh && 'is-fresh', 'aria-label': `Чайові ${money(entry.pay)}, змінити`,
      onclick: tap(() => openSheet({ date: entry.date, entry })),
    }, money(entry.pay)))));

  return {
    load,
    /** Whether the tips of a month are known. If not, nothing here may look like "no tips". */
    hasRead: store.hasRead,
    /** While she chooses or types, the page stays as it is. */
    get isChoosing() { return Boolean(closeSheet); },
    /** Changes whenever something here would look different. */
    keyOf: month => [store.list(), store.hasRead(month)],

    barButton: () => store.hasRead(monthOf(today()))
      && h('button', { class: 'tip-add in-bar', onclick: tap(() => openSheet({ date: today(), isSwitchable: true })) }, '+ Чайові'),

    notice({ month }) {
      if (store.hasRead(month)) return;
      const again = h('button', {
        onclick: async () => {
          again.disabled = true;
          await load(month);
          again.disabled = false;
          redraw();
        },
      }, 'Оновити');
      return h('p', { class: 'notice tip-notice' }, h('strong', {}, 'Чайові не завантажились'), again);
    },

    month(view) {
      const tips = sum(ofMonth(view.month));
      return tips > 0 && h('div', { class: 'tip-month' }, line('Чайові', tips),
        view.total && !view.total.isEmpty && line('Разом із чайовими', view.total.pay + tips));
    },

    /** Under the sum of the days from `from` to `to`. */
    tile({ pay, isEmpty }, from, to) {
      const tips = sum(between(from, to));
      return tips > 0 && h('div', { class: 'tip-tile' }, line('Чайові', tips), !isEmpty && line('Разом', pay + tips));
    },

    /** Today, and every other day of this page that has tips and can't be opened in the chart. */
    days(view) {
      const isShown = ({ date }) => (view.isThisMonth && date === view.today)
        || ((monthOf(date) === view.month || (!view.days && date === addDays(view.today, -1))) && !isInChart(view, date));
      const dates = [...new Set(store.list().filter(isShown).map(({ date }) => date))].sort().reverse();
      return dates.map(date => {
        const tips = between(date, date);
        return h('div', { class: 'day tip-of-day' }, line(date === today() ? 'Чайові сьогодні' : `Чайові ${ofDay(date)}`, sum(tips)), entries(tips));
      });
    },

    /** Under the services of the day she has picked in the chart. */
    day({ date, pay, kind }) {
      if (!store.hasRead(monthOf(date))) return;
      const tips = between(date, date);
      return h('div', { class: 'tip-day' },
        tips.length > 0 && [line('Чайові', sum(tips)), kind === 'worked' && line('Разом із чайовими', pay + sum(tips)), entries(tips)],
        h('button', { class: 'tip-add', onclick: tap(() => openSheet({ date })) }, '+ Чайові'));
    },
  };
}

/** The field for a sum of her own. A failed one stays in it. */
function ownSum(saveWith, entry) {
  const input = h('input', { class: 'tip-input', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', 'aria-label': 'Сума чайових, гривень' });
  const done = h('button', { class: 'tip-done', disabled: true }, entry ? 'Зберегти' : 'Додати');
  input.addEventListener('input', () => {
    input.value = input.value.replace(/[.,].*/, '').replace(/\D/g, '').replace(/^0+/, '').slice(0, MOST_DIGITS);
    done.disabled = !input.value;
  });
  return h('form', {
    class: 'tip-own',
    onsubmit: event => {
      event.preventDefault();
      if (input.value) saveWith(done, Number(input.value));
    },
  }, h('label', {}, input, h('span', { 'aria-hidden': 'true' }, '₴')), done);
}

/** The iPhone lays its keyboard over the page. Calls back with the height it hides; returns a stop. */
function watchKeyboard(onChange) {
  const seen = window.visualViewport;
  const tell = () => onChange(Math.max(0, Math.round(document.documentElement.clientHeight - seen.offsetTop - seen.height)));
  for (const type of ['resize', 'scroll']) seen.addEventListener(type, tell);
  return () => { for (const type of ['resize', 'scroll']) seen.removeEventListener(type, tell); };
}
