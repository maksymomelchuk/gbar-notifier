// Preview only: picks the state from the address and adds the bar that opens every screen.
import { h } from '/kit.js';

const STATES = {
  'Розклад': {
    '': 'Звичайний день',
    busy: 'Завантажений день',
    empty: 'День без записів',
    done: 'Усі клієнти вже були',
    changes: 'Новий, змінений, скасований',
    arriving: 'Новий запис зʼявляється на очах',
    offline: 'Немає звʼязку',
    'offline-empty': 'Немає звʼязку, нічого не збережено',
    stale: 'GBar не відповідає',
    'time-only': 'Лише час початку та імʼя',
    'no-services': 'Послуги ще не прочитані',
    names: 'Довгі імена й послуги, без прізвища, двоє одночасно',
  },
  'Заробіток': {
    earn: 'Удень: суми станом на вчора',
    'earn-evening': 'Увечері, після 20:00',
    'earn-free': 'Сьогодні вільний день',
    'earn-first': 'Перші дні місяця',
    'earn-start': 'Місяць ще без сум',
    'earn-best': 'Дуже вдалий місяць',
    'earn-slower': 'Місяць повільніший за попередній',
    'earn-late': 'GBar не відповів, суми дводенної давнини',
    'earn-never': 'Ще жодної суми',
    'earn-offline': 'Немає звʼязку',
  },
  'Перший запуск': {
    install: 'Додати на початковий екран',
    'sign-in': 'Вхід',
    'sign-in-wrong': 'Вхід: пароль не підійшов',
    'sign-in-locked': 'Вхід: забагато спроб',
    notifications: 'Увімкнути сповіщення',
    'notifications-denied': 'Сповіщення заборонені',
  },
  'Налаштування': {
    settings: 'Налаштування',
    'settings-off': 'Налаштування: сповіщення вимкнені',
  },
};

/** The two versions of the earnings screen, each with its own way in from the schedule. */
const EARNINGS = {
  coin: ['Монета', 'Закрита монета, торкніться, і вона розкриється'],
  calendar: ['Календар', 'Що кращий день, то більше його коло'],
};

const params = new URLSearchParams(location.search);
window.PREVIEW = {
  state: params.get('state') ?? '',
  // "13:05" shows the day at that time instead of the real one.
  at: params.get('at') ?? '',
  earnings: params.get('earnings') in EARNINGS ? params.get('earnings') : 'coin',
};

if (window.PREVIEW.state === 'arriving') {
  setTimeout(() => {
    window.PREVIEW.state = 'arrived';
    window.dispatchEvent(new Event('preview-reload'));
  }, 2500);
}

function go(state, path, earnings = window.PREVIEW.earnings) {
  params.set('earnings', earnings);
  params.set('state', state);
  location.href = `${path}?${params}`;
}

if (!params.has('clean')) {
  const isWidget = location.pathname.includes('widget');
  const { state } = window.PREVIEW;
  const select = h('select', { 'aria-label': 'Екран', onchange: () => go(select.value, isWidget && STATES['Розклад'][select.value] ? location.pathname : '/') });
  for (const [group, states] of Object.entries(STATES)) {
    select.append(h('optgroup', { label: group },
      ...Object.entries(states).map(([value, label]) => new Option(label, value, false, value === state))));
  }
  const { earnings } = window.PREVIEW;
  document.body.append(h('aside', { id: 'preview-bar' },
    h('div', { class: 'looks' }, Object.entries(EARNINGS).map(([key, [name]]) =>
      h('button', { 'aria-pressed': String(key === earnings), onclick: () => go(state, '/', key) }, name))),
    h('p', {}, EARNINGS[earnings][1]),
    select,
    h('button', { onclick: () => go(state, isWidget ? '/' : '/preview/widget.html') }, isWidget ? 'Розклад' : 'Віджет')));
}
