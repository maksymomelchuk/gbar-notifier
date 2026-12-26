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
    'earn-kinds': 'Утримання і зарплата за місяць',
    'earn-late': 'Не оновилось, суми дводенної давнини',
    'no-earnings': 'Ще жодної суми: кнопки ₴ немає',
    'earn-long': 'Понад чотири роки, шестизначні суми',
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

/** The designs of the way to the past months. */
const MONTHS = {
  years: ['Роки', 'Кнопки внизу, усі місяці на окремому екрані'],
  strip: ['Стрічка', 'Місяці стовпчиками просто під сумою'],
  '': ['Як зараз', 'Лише цей і попередній місяць'],
};

const params = new URLSearchParams(location.search);
window.PREVIEW = {
  state: params.get('state') ?? '',
  // "13:05" shows the day at that time instead of the real one.
  at: params.get('at') ?? '',
  months: params.get('months') in MONTHS ? params.get('months') : 'years',
};

if (window.PREVIEW.state === 'arriving') {
  setTimeout(() => {
    window.PREVIEW.state = 'arrived';
    window.dispatchEvent(new Event('preview-reload'));
  }, 2500);
}

function go(state, path) {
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
  const { months } = window.PREVIEW;
  document.body.append(h('aside', { id: 'preview-bar' },
    h('div', { class: 'looks' }, Object.entries(MONTHS).map(([key, [name]]) =>
      h('button', { 'aria-pressed': String(key === months), onclick: () => { params.set('months', key); go(state.startsWith('earn') ? state : 'earn', '/'); } }, name))),
    h('p', {}, MONTHS[months][1]),
    select,
    h('button', { onclick: () => go(state, isWidget ? '/' : '/preview/widget.html') }, isWidget ? 'Розклад' : 'Віджет')));
}
