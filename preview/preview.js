// Preview only: picks the state from the address and adds the bar that opens every screen.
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
    services: 'Якщо GBar даватиме ще й послугу',
    names: 'Довгі імена, без прізвища, двоє одночасно',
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
const params = new URLSearchParams(location.search);
window.PREVIEW = {
  state: params.get('state') ?? '',
  // "13:05" shows the day at that time instead of the real one.
  at: params.get('at') ?? '',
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
  const el = (tag, props, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const isWidget = location.pathname.includes('widget');
  const { state } = window.PREVIEW;
  const select = el('select', { ariaLabel: 'Екран', onchange: () => go(select.value, isWidget && STATES['Розклад'][select.value] ? location.pathname : '/') });
  for (const [group, states] of Object.entries(STATES)) {
    select.append(el('optgroup', { label: group },
      ...Object.entries(states).map(([value, label]) => new Option(label, value, false, value === state))));
  }
  document.body.append(el('aside', { id: 'preview-bar' }, select,
    el('button', { onclick: () => go(state, isWidget ? '/' : '/preview/widget.html') }, isWidget ? 'Розклад' : 'Віджет')));
}
