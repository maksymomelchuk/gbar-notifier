// Preview only: picks the state and the design from the address and adds the switcher bar.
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
const LOOKS = {
  poster: ['Афіша', 'Кольори G.Bar на весь екран. Дні гортаються вбік.'],
  light: ['Світло', 'Колір запису залежить від години. Усі дні одним рухом вниз.'],
  journal: ['Журнал', 'Імена великі, як заголовки. Дні гортаються вбік.'],
};

const params = new URLSearchParams(location.search);
const look = params.get('look') in LOOKS ? params.get('look') : 'poster';
window.PREVIEW = {
  state: params.get('state') ?? '',
  // "13:05" shows the day at that time instead of the real one.
  at: params.get('at') ?? '',
  look,
};

if (window.PREVIEW.state === 'arriving') {
  setTimeout(() => {
    window.PREVIEW.state = 'arrived';
    window.dispatchEvent(new Event('preview-reload'));
  }, 2500);
}

function go(changes, path = '/') {
  for (const [key, value] of Object.entries(changes)) params.set(key, value);
  location.href = `${path}?${params}`;
}

if (!params.has('clean')) {
  const el = (tag, props, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  const looks = Object.entries(LOOKS).map(([value, [name]]) => {
    const button = el('button', { onclick: () => go({ look: value }, location.pathname) }, name);
    button.setAttribute('aria-pressed', String(value === look));
    return button;
  });

  const select = el('select', { ariaLabel: 'Екран', onchange: () => go({ state: select.value }) });
  for (const [group, states] of Object.entries(STATES)) {
    select.append(el('optgroup', { label: group },
      ...Object.entries(states).map(([value, label]) => new Option(label, value, false, value === window.PREVIEW.state))));
  }

  const isWidget = location.pathname.includes('widget');
  const more = el('div', { id: 'preview-more', hidden: true },
    ...Object.values(LOOKS).map(([name, text]) => el('p', {}, el('b', {}, `${name}. `), text)),
    select,
    el('button', { onclick: () => go({}, isWidget ? '/' : '/preview/widget.html') }, isWidget ? 'До розкладу' : 'Віджет'));
  const toggle = el('button', { onclick: () => (more.hidden = !more.hidden) }, 'Екрани');

  document.body.append(el('aside', { id: 'preview-bar' }, more, el('div', { className: 'looks' }, ...looks, toggle)));
}
