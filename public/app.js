import { h, icon, plural } from './kit.js';
import { showSchedule, openToday } from './schedule.js';

// window.PREVIEW exists only in the local preview: it forces a screen, a data state and a design.
const PREVIEW = window.PREVIEW;
const look = await import(`./looks/${PREVIEW?.look ?? 'poster'}.js`);

const SAVED_KEY = 'schedule';
const TODAY_AGAIN_AFTER_MIN = 10;

const root = document.getElementById('app');
const toastBox = document.getElementById('toast');

// ---------- helpers ----------

let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  toastBox.className = 'shown';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastBox.className = ''), 3000);
}

function show(...children) {
  root.replaceChildren(...children);
  window.scrollTo(0, 0);
}

// ---------- data ----------

async function loadSchedule() {
  const query = PREVIEW ? `?${new URLSearchParams({ state: PREVIEW.state, at: PREVIEW.at })}` : '';
  try {
    const res = await fetch(`/api/schedule${query}`);
    if (res.status === 401) return { signedOut: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const schedule = await res.json();
    if (PREVIEW?.state === 'offline') return { schedule, offline: true };
    if (PREVIEW?.state === 'offline-empty') return { offline: true };
    if (!PREVIEW) localStorage.setItem(SAVED_KEY, JSON.stringify(schedule));
    return { schedule };
  } catch {
    const saved = localStorage.getItem(SAVED_KEY);
    return { offline: true, schedule: saved ? JSON.parse(saved) : undefined };
  }
}

// ---------- schedule ----------

async function scheduleScreen() {
  const { schedule, offline, signedOut } = await loadSchedule();
  if (signedOut) return signInScreen();
  if (!schedule) return noDataScreen();
  showSchedule(root, {
    schedule, offline, look,
    // `now` is sent only by the preview, which may show a daytime hour at night.
    offset: schedule.now ? new Date(schedule.now) - Date.now() : 0,
    onSettings: settingsScreen,
    onNoData: noDataScreen,
  });
}

function noDataScreen() {
  show(
    h('section', { class: 'step center' },
      h('h1', {}, 'Немає звʼязку'),
      h('p', {}, 'Збереженого розкладу на цьому телефоні ще немає. Перевірте інтернет і спробуйте знову.'),
      h('button', { class: 'primary', onclick: scheduleScreen }, 'Спробувати знову')));
}

// ---------- sign-in and first setup ----------

function signInScreen(message = '') {
  const input = h('input', {
    type: 'password', id: 'password', name: 'password', autocomplete: 'current-password',
    autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', required: true,
    'aria-describedby': 'sign-in-error',
  });
  const error = h('p', { class: 'error', id: 'sign-in-error', role: 'alert' }, message);
  const button = h('button', { class: 'primary' }, 'Увійти');

  const submit = async event => {
    event.preventDefault();
    button.disabled = true;
    error.textContent = '';
    try {
      const res = await fetch('/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: input.value.trim() }),
      });
      if (res.ok) return notificationsScreen();
      if (res.status === 429) error.textContent = lockedText((await res.json()).retryMinutes);
      else if (res.status === 401) error.textContent = WRONG_PASSWORD;
      else error.textContent = 'Сервер не відповідає. Спробуйте за хвилину.';
    } catch {
      error.textContent = 'Немає звʼязку. Перевірте інтернет.';
    }
    button.disabled = false;
  };

  show(
    h('form', { class: 'step sign-in', onsubmit: submit },
      h('img', { src: '/icons/icon.svg', alt: '', class: 'logo' }),
      h('h1', {}, 'Мій розклад'),
      h('p', {}, 'Введіть пароль один раз, далі телефон його памʼятатиме.'),
      h('label', { for: 'password' }, 'Пароль'),
      input,
      error,
      button));
}

const WRONG_PASSWORD = 'Пароль не підійшов. Скопіюйте його повністю і вставте ще раз.';
const lockedText = min => `Забагато спроб. Спробуйте знову за ${plural(min, 'хвилину', 'хвилини', 'хвилин')}.`;

function installScreen() {
  const step = (name, title, text) => h('li', {}, h('span', { class: 'badge' }, icon(name)),
    h('div', {}, h('strong', {}, title), h('span', {}, text)));
  show(
    h('section', { class: 'step install' },
      h('div', { class: 'home-art', 'aria-hidden': 'true' },
        Array.from({ length: 8 }, (_, i) => (i === 5 ? h('img', { src: '/icons/icon.svg', alt: '' }) : h('i', {})))),
      h('h1', {}, 'Додайте розклад на початковий екран'),
      h('p', {}, 'Так він відкриватиметься як застосунок і зможе надсилати сповіщення.'),
      h('ol', { class: 'guide' },
        step('share', 'Натисніть «Поділитися»', 'Кнопка внизу Safari. Якщо її не видно, спершу натисніть «…».'),
        step('plus', 'Оберіть «На початковий екран»', 'Прокрутіть список донизу. «Відкривати як вебпрограму» має бути увімкнено.'),
        step('open', 'Відкрийте «Розклад» з іконки', 'Там введіть пароль і дозвольте сповіщення.'))));
}

function notificationsScreen({ denied } = {}) {
  if (denied) {
    return show(
      h('section', { class: 'step' },
        h('span', { class: 'badge big' }, icon('bell')),
        h('h1', {}, 'Сповіщення вимкнені на телефоні'),
        h('p', {}, 'Відкрийте «Параметри» iPhone, далі «Сповіщення», «Розклад», і увімкніть «Дозволити сповіщення».'),
        h('button', { class: 'primary', onclick: scheduleScreen }, 'До розкладу')));
  }
  show(
    h('section', { class: 'step' },
      h('div', { class: 'push-art', 'aria-hidden': 'true' },
        h('img', { src: '/icons/icon.svg', alt: '' }),
        h('div', {}, h('strong', {}, 'Новий запис'), h('span', {}, 'Завтра о 14:30'))),
      h('h1', {}, 'Увімкніть сповіщення'),
      h('ul', { class: 'plain' },
        h('li', {}, 'Новий, змінений або скасований запис: одразу'),
        h('li', {}, 'О 20:00: скільки записів завтра і о котрій перший')),
      h('p', {}, 'Телефон запитає дозвіл. Натисніть «Дозволити».'),
      h('button', { class: 'primary', onclick: enableNotifications }, 'Увімкнути сповіщення'),
      h('button', { class: 'quiet', onclick: scheduleScreen }, 'Пізніше')));
}

let notificationsOn = PREVIEW ? PREVIEW.state !== 'settings-off' : false;

async function enableNotifications() {
  // Subscribing to Web Push comes with the next stage; the preview only shows the result.
  notificationsOn = true;
  await scheduleScreen();
  toast('Сповіщення увімкнено');
}

// ---------- settings ----------

function settingsScreen() {
  const row = (title, text, action) => h('div', { class: 'row' },
    h('div', { class: 'grow' }, h('strong', {}, title), text && h('span', {}, text)), action);
  const button = (text, onclick, kind = 'small') => h('button', { class: kind, onclick }, text);

  show(
    h('header', { class: 'top settings-top' },
      h('button', { class: 'icon-button', 'aria-label': 'Назад до розкладу', onclick: scheduleScreen }, icon('back')),
      h('h1', {}, 'Налаштування')),
    h('section', { class: 'group' },
      h('h2', {}, 'Сповіщення'),
      notificationsOn
        ? row('Увімкнені', 'Зміни одразу, підсумок о 20:00',
          button('Перевірити', () => toast('Пробне сповіщення надіслано')))
        : row('Вимкнені', 'Ви не дізнаєтесь про нові записи', button('Увімкнути', () => notificationsScreen()))),
    h('section', { class: 'group' },
      h('h2', {}, 'Віджет'),
      row('Скрипт для Scriptable', 'Вставте його в застосунок Scriptable',
        button('Копіювати', () => toast('Скрипт скопійовано'))),
      row('Новий ключ', 'Старий віджет перестане оновлюватися',
        button('Замінити', () => confirmSheet('Замінити ключ віджета?',
          'Після цього скопіюйте скрипт у Scriptable ще раз.', 'Замінити', () => toast('Ключ замінено'))))),
    h('section', { class: 'group' },
      h('h2', {}, 'Вхід'),
      button('Вийти на цьому телефоні', () => confirmSheet('Вийти на цьому телефоні?',
        'Сповіщення сюди більше не надходитимуть. Щоб увійти знову, потрібен пароль.', 'Вийти', () => signInScreen()), 'row link'),
      button('Вийти на всіх телефонах', () => confirmSheet('Вийти на всіх телефонах?',
        'На кожному телефоні доведеться знову ввести пароль і увімкнути сповіщення.', 'Вийти всюди', () => signInScreen()), 'row link danger')));
}

function confirmSheet(title, text, action, onConfirm) {
  const dialog = h('dialog', { 'aria-labelledby': 'sheet-title' },
    h('h2', { id: 'sheet-title' }, title),
    h('p', {}, text),
    h('button', { class: 'primary danger', onclick: () => { dialog.close(); onConfirm(); } }, action),
    h('button', { class: 'quiet', onclick: () => dialog.close() }, 'Скасувати'));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// ---------- start ----------

const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIPhone = /iPhone|iPad/.test(navigator.userAgent);

const previewScreens = {
  install: installScreen,
  'sign-in': signInScreen,
  'sign-in-wrong': () => signInScreen(WRONG_PASSWORD),
  'sign-in-locked': () => signInScreen(lockedText(15)),
  notifications: notificationsScreen,
  'notifications-denied': () => notificationsScreen({ denied: true }),
  settings: settingsScreen,
  'settings-off': settingsScreen,
};

function start() {
  if (PREVIEW) {
    (previewScreens[PREVIEW.state] ?? scheduleScreen)();
    window.addEventListener('preview-reload', scheduleScreen);
    return;
  }
  // Safari and the Home Screen app don't share sign-in, so signing in before installing is wasted.
  if (isIPhone && !isInstalled) return installScreen();
  scheduleScreen();
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void (hiddenAt = Date.now());
    if (!root.querySelector('.shell')) return;
    if (Date.now() - hiddenAt > TODAY_AGAIN_AFTER_MIN * 60_000) openToday();
    scheduleScreen();
  });
}

start();
