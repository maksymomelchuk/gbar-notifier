// Preview only: picks the state and the layout from the address and adds the switcher bar.
const STATES = {
  'Розклад': {
    '': 'Звичайний день',
    busy: 'Завантажений день',
    empty: 'День без записів',
    changes: 'Новий, змінений, скасований',
    offline: 'Немає звʼязку',
    'offline-empty': 'Немає звʼязку, нічого не збережено',
    stale: 'GBar не відповідає',
    'time-only': 'Якщо GBar дає лише час і клієнта',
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
const LAYOUTS = {
  list: ['А. Список', 'Усі дні одним списком, гортаєте вниз.'],
  day: ['Б. День', 'Один день на шкалі годин, видно вільні проміжки.'],
};

const params = new URLSearchParams(location.search);
window.PREVIEW = {
  state: params.get('state') ?? '',
  layout: params.get('layout') === 'day' ? 'day' : 'list',
};

function go(changes) {
  for (const [key, value] of Object.entries(changes)) params.set(key, value);
  location.search = params;
}

if (!params.has('clean')) {
  const bar = document.createElement('aside');
  bar.id = 'preview-bar';

  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Екран');
  for (const [group, states] of Object.entries(STATES)) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group;
    for (const [value, label] of Object.entries(states)) {
      optgroup.append(new Option(label, value, false, value === window.PREVIEW.state));
    }
    select.append(optgroup);
  }
  select.addEventListener('change', () => go({ state: select.value }));

  const layouts = document.createElement('div');
  for (const [value, [label]] of Object.entries(LAYOUTS)) {
    const button = document.createElement('button');
    button.textContent = label;
    button.setAttribute('aria-pressed', String(value === window.PREVIEW.layout));
    button.addEventListener('click', () => go({ layout: value }));
    layouts.append(button);
  }

  const widget = document.createElement('a');
  widget.href = '/preview/widget.html';
  widget.textContent = 'Віджет';
  layouts.append(widget);

  const difference = document.createElement('p');
  difference.textContent = LAYOUTS[window.PREVIEW.layout][1];

  bar.append(layouts, difference, select);
  document.body.append(bar);
}
