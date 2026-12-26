// Preview only: picks the state from the address and adds the bar that opens every screen.
import { h } from '/kit.js';

const STATES = {
  'Розклад': {
    '': 'Звичайний день',
    busy: 'Завантажений день',
    empty: 'День без записів',
    done: 'Усі клієнти вже були',
    changes: 'Новий, змінений, скасований',
    'one-change': 'Лише одна зміна',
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
    'earn-today-first': 'Удень: після першого візиту',
    'earn-today': 'Удень: кілька візитів, товар і утримання',
    'earn-evening': 'Увечері, після 20:00',
    'earn-free': 'Сьогодні вільний день',
    'earn-first': 'Перші дні місяця',
    'earn-start': 'Місяць ще без сум',
    'earn-best': 'Дуже вдалий місяць',
    'earn-slower': 'Місяць повільніший за попередній',
    'earn-kinds': 'Утримання і зарплата за місяць',
    'earn-unpaid': 'Цього місяця ще не виплачували',
    'earn-settled': 'Усе виплачено',
    'earn-ahead': 'Виплачено наперед',
    'earn-late': 'Не оновилось, суми дводенної давнини',
    'no-earnings': 'Ще жодної суми: кнопки ₴ немає',
    'earn-long': 'Понад чотири роки, шестизначні суми',
    'earn-filling': 'Старі місяці ще читаються',
    'earn-no-month': 'Старий місяць не завантажився',
    'earn-offline': 'Немає звʼязку',
  },
  'Чайові: два варіанти': {
    'tips-a': 'А: кнопка внизу, під пальцем',
    'tips-a-new': 'А: ще без чайових',
    'tips-b': 'Б: окрема картка з чайовими',
    'tips-b-new': 'Б: ще без чайових',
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
    'settings-night': 'Налаштування: вночі',
    'settings-late': 'Налаштування: GBar не відповідає',
  },
};

const params = new URLSearchParams(location.search);
window.PREVIEW = {
  state: params.get('state') ?? '',
  // "13:05" shows the day at that time instead of the real one.
  at: params.get('at') ?? '',
  tipsPlace: { a: 'bar', b: 'card' }[/^tips-(a|b)/.exec(params.get('state'))?.[1]],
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
  document.body.append(h('aside', { id: 'preview-bar' }, select,
    h('button', { onclick: () => go(state, isWidget ? '/' : '/preview/widget.html') }, isWidget ? 'Розклад' : 'Віджет')));
}
