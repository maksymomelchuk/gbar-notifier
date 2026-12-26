import { h, icon, isLate, kyiv, plural, whenText } from './kit.js';
import { showSchedule, openDay, swipeEnded } from './schedule.js';
import { showEarnings, refreshEarnings } from './earnings.js';
import { askServer, createTips } from './tips-store.js';

// window.PREVIEW exists only in the local preview: it forces a screen and a data state.
const PREVIEW = window.PREVIEW;
// Push, sign-out and the widget: everything the preview only pretends to do.
const device = PREVIEW ? undefined : await import('./device.js');

const SAVED_KEY = 'schedule';
const TODAY_AGAIN_AFTER_MIN = 10;
const EARNINGS_AGAIN_MS = 60_000;
const OPENING_MS = 1200;
const SLOW_AFTER_MS = 3000;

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

/** Grows with every screen, so that a late answer doesn't replace what was opened after the question. */
let turn = 0;
function show(...children) {
  turn++;
  root.replaceChildren(...children);
  window.scrollTo(0, 0);
}

// ---------- data ----------

/** Throws without an answer. */
async function ask(path, params = {}) {
  const query = String(new URLSearchParams({ ...params, ...(PREVIEW && { state: PREVIEW.state, at: PREVIEW.at }) }));
  const res = await fetch(path + (query && `?${query}`), { signal: AbortSignal.timeout(8000) });
  if (res.status === 401) {
    localStorage.removeItem(SAVED_KEY);
    return { signedOut: true };
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { data: await res.json() };
}

async function loadSchedule() {
  try {
    const { data: schedule, signedOut } = await ask('/api/schedule');
    if (signedOut) return { signedOut };
    if (PREVIEW?.state === 'offline') return { schedule, status: 'offline' };
    if (PREVIEW?.state === 'offline-empty') return {};
    if (!PREVIEW) localStorage.setItem(SAVED_KEY, JSON.stringify(schedule));
    return { schedule, status: 'fresh' };
  } catch {
    return { schedule: savedSchedule(), status: 'offline' };
  }
}

/** `now` is sent only by the preview, which may show a daytime hour at night. */
const clockOffset = schedule => (schedule.now ? new Date(schedule.now) - Date.now() : 0);

function savedSchedule() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY)) ?? undefined;
  } catch {
    return undefined;
  }
}

// ---------- schedule ----------

/** Shows what the phone has saved at once and asks the server behind it. */
async function scheduleScreen() {
  const mine = ++turn;
  const draw = (schedule, status, onNoData = noDataScreen) => showSchedule(root, {
    schedule, status, onNoData,
    offset: clockOffset(schedule),
    onSettings: settingsScreen,
    onEarnings: event => earningsScreen(event, !schedule.hasEarnings),
  });

  const saved = !PREVIEW && !isSchedule() && savedSchedule();
  let opening;
  let answered = false;
  if (saved) {
    // Too old to show: keep waiting for the server.
    draw(saved, navigator.onLine ? 'saved' : 'offline', () => {});
    opening = isSchedule() && new Promise(resolve => setTimeout(resolve, OPENING_MS));
    setTimeout(async () => {
      if (!answered) await swipeEnded();
      if (!answered && turn === mine && isSchedule()) draw(saved, 'slow');
    }, SLOW_AFTER_MS);
  }

  const { schedule, status, signedOut } = await loadSchedule();
  answered = true;
  // News must not cut the opening animation or a swipe short.
  if (!signedOut) await opening;
  await swipeEnded();
  if (turn !== mine) return;
  if (signedOut) return signInScreen();
  if (!schedule) return noDataScreen();
  draw(schedule, status);
}

const isSchedule = () => Boolean(root.querySelector('.shell'));

function noDataScreen() {
  show(
    h('section', { class: 'step center', 'data-screen': 'no-data' },
      h('h1', {}, 'Немає звʼязку'),
      h('p', {}, 'Збереженого розкладу на цьому телефоні ще немає. Перевірте інтернет і спробуйте знову.'),
      h('button', { class: 'primary', onclick: scheduleScreen }, 'Спробувати знову')));
}

// ---------- earnings ----------

function earningsScreen(event, hasNoSums = false) {
  turn++;
  showEarnings(root, {
    load: () => loadEarnings('/api/earnings'),
    loadMonth: month => loadEarnings('/api/earnings/month', { month }),
    hasNoSums,
    tipsStore: createTips(PREVIEW && askPreview),
    onBack: scheduleScreen,
    onSignedOut: () => signInScreen(),
    from: event?.currentTarget,
  });
}

function askPreview(method, path, body) {
  const isLost = PREVIEW.state === 'earn-offline' || (PREVIEW.state === 'tips-offline' && method === 'POST');
  if (isLost) return Promise.reject(new Error('offline'));
  return askServer(method, `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(PREVIEW)}`, body);
}

/** Never saved on the phone. Undefined without an answer, and after a sign-out, which opens the sign-in screen. */
async function loadEarnings(path, params) {
  const mine = turn;
  try {
    if (PREVIEW?.state === (params ? 'earn-no-month' : 'earn-offline')) throw new Error('offline');
    const { data, signedOut } = await ask(path, params);
    if (signedOut && turn === mine) signInScreen();
    return data;
  } catch {
    return undefined;
  }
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
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        notificationsOn = await device?.repairSubscription();
        return notificationsOn ? scheduleScreen() : notificationsScreen();
      }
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
    h('section', { class: 'step' },
      h('div', { class: 'home-art', 'aria-hidden': 'true' },
        Array.from({ length: 8 }, (_, i) => (i === 5 ? h('img', { src: '/icons/icon.svg', alt: '' }) : h('i', {})))),
      h('h1', {}, 'Додайте розклад на початковий екран'),
      h('p', {}, 'Так він відкриватиметься як застосунок і зможе надсилати сповіщення.'),
      h('ol', { class: 'guide' },
        step('share', 'Натисніть «Поділитися»', 'Кнопка внизу Safari. Якщо її не видно, спершу натисніть «…».'),
        step('plus', 'Оберіть «На початковий екран»', 'Прокрутіть список донизу. «Відкривати як вебпрограму» має бути увімкнено.'),
        step('open', 'Відкрийте «Розклад» з іконки', 'Там введіть пароль і дозвольте сповіщення.'))));
}

function notificationsDeniedScreen() {
  show(
    h('section', { class: 'step' },
      h('span', { class: 'badge big' }, icon('bell')),
      h('h1', {}, 'Сповіщення вимкнені на телефоні'),
      h('p', {}, 'Відкрийте «Параметри» iPhone, далі «Сповіщення», «Розклад», і увімкніть «Дозволити сповіщення».'),
      h('button', { class: 'primary', onclick: scheduleScreen }, 'До розкладу')));
}

function notificationsScreen() {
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
  const result = await device?.enableNotifications() ?? 'on';
  if (result === 'denied') return notificationsDeniedScreen();
  if (result !== 'on') return toast(FAILED);
  notificationsOn = true;
  scheduleScreen();
  toast('Сповіщення увімкнено');
}

// ---------- settings ----------

const FAILED = 'Не вдалося. Перевірте інтернет і спробуйте ще раз.';

/** Runs one of the actions in device.js and says how it went. */
async function run(action, done) {
  try {
    await action?.();
    done();
  } catch {
    toast(FAILED);
  }
}

const row = (title, text, action) => h('div', { class: 'row' },
  h('div', { class: 'grow' }, h('strong', {}, title), text && h('span', {}, text)), action);

function settingsScreen() {
  const button = (text, onclick, kind = 'small') => h('button', { class: kind, onclick }, text);
  const lastCheck = h('section', { class: 'group last-check' });

  show(
    h('header', { class: 'top settings-top', 'data-screen': 'settings' },
      h('button', { class: 'icon-button', 'aria-label': 'Назад до розкладу', onclick: scheduleScreen }, icon('back')),
      h('h1', {}, 'Налаштування')),
    h('section', { class: 'group' },
      h('h2', {}, 'Сповіщення'),
      notificationsOn
        ? row('Увімкнені', 'Зміни одразу, підсумок о 20:00',
          button('Перевірити', () => run(device?.sendTest, () => toast('Пробне сповіщення надіслано'))))
        : row('Вимкнені', 'Ви не дізнаєтесь про нові записи', button('Увімкнути', () => notificationsScreen()))),
    lastCheck,
    themeGroup(),
    h('section', { class: 'group' },
      h('h2', {}, 'Віджет'),
      row('Скрипт для Scriptable', 'Вставте його в застосунок Scriptable',
        button('Копіювати', () => run(device?.copyWidgetScript, () => toast('Скрипт скопійовано')))),
      row('Новий ключ', 'Старий віджет перестане оновлюватися',
        button('Замінити', () => confirmSheet('Замінити ключ віджета?',
          'Після цього скопіюйте скрипт у Scriptable ще раз.', 'Замінити', () => run(device?.replaceWidgetKey, () => toast('Ключ замінено')))))),
    h('section', { class: 'group' },
      h('h2', {}, 'Вхід'),
      button('Вийти на цьому телефоні', () => confirmSheet('Вийти на цьому телефоні?',
        'Сповіщення сюди більше не надходитимуть. Щоб увійти знову, потрібен пароль.', 'Вийти', () => run(device?.signOut, signedOut)), 'row link'),
      button('Вийти на всіх телефонах', () => confirmSheet('Вийти на всіх телефонах?',
        'На кожному телефоні доведеться знову ввести пароль і увімкнути сповіщення.', 'Вийти всюди', () => run(device?.signOutEverywhere, signedOut)), 'row link danger')));
  fillLastCheck(lastCheck);
}

function themeGroup() {
  const button = (text, theme) => h('button', {
    'aria-pressed': String(window.theme.choice() === theme),
    onclick: ({ currentTarget }) => {
      window.theme.choose(theme);
      for (const other of currentTarget.parentElement.children) other.setAttribute('aria-pressed', String(other === currentTarget));
    },
  }, text);
  return h('section', { class: 'group' },
    h('h2', { id: 'theme-title' }, 'Тема'),
    h('div', { class: 'choices', role: 'group', 'aria-labelledby': 'theme-title' },
      button('Як на телефоні', null), button('Світла', 'light'), button('Темна', 'dark')));
}

/** When GBar was last read: what the phone has saved at once, then what the server says. */
async function fillLastCheck(section) {
  const mine = turn;
  const draw = ({ schedule, status } = {}) => {
    const now = new Date(Date.now() + (schedule ? clockOffset(schedule) : 0));
    const { near, others } = schedule?.checks ?? {};
    const time = check => h('span', {}, check ? whenText(check.at, kyiv(now).date) : '–');
    section.replaceChildren(
      h('h2', {}, 'Остання перевірка GBar'),
      row('Сьогодні й завтра', undefined, time(near)),
      row('Решта днів', undefined, time(others)),
      h('p', { class: 'hint' },
        status === 'offline' && h('strong', {}, 'Немає звʼязку, час може бути не останній. '),
        status === 'fresh' && isLate(schedule, now) && h('strong', {}, 'GBar не відповідає. '),
        // The times are in src/check-times.ts.
        'Перевіряємо кожні 5 хвилин, решту днів кожні пів години. З 00:00 до 06:00 перерва.'));
  };
  draw(PREVIEW ? undefined : { schedule: savedSchedule() });
  const answer = await loadSchedule();
  if (turn !== mine) return;
  if (answer.signedOut) return signInScreen();
  draw({ status: 'offline', ...answer });
}

function signedOut() {
  if (!PREVIEW) localStorage.removeItem(SAVED_KEY);
  signInScreen();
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
  'notifications-denied': notificationsDeniedScreen,
  settings: settingsScreen,
  'settings-off': settingsScreen,
  'settings-night': settingsScreen,
  'settings-late': settingsScreen,
};

function start() {
  if (PREVIEW) {
    (/^(earn|tips)/.test(PREVIEW.state) ? earningsScreen : previewScreens[PREVIEW.state] ?? scheduleScreen)();
    window.addEventListener('preview-reload', scheduleScreen);
    return;
  }
  // Safari and the Home Screen app don't share sign-in, so signing in before installing is wasted.
  if (isIPhone && !isInstalled) return installScreen();

  let hiddenAt = Date.now();
  // While hidden nobody would see a new booking arrive; becoming visible refreshes anyway.
  const refresh = () => !document.hidden && root.querySelector('.shell, [data-screen=no-data]') && scheduleScreen();
  /** A tapped notification leads here. */
  const openBooking = (date, id) => {
    hiddenAt = Date.now();
    document.querySelector('dialog[open]')?.close();
    openDay(date, id);
    scheduleScreen();
  };
  const onSubscription = on => {
    const changed = on !== notificationsOn;
    notificationsOn = on;
    if (changed && root.querySelector('[data-screen=settings]') && !document.querySelector('dialog[open]')) settingsScreen();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void (hiddenAt = Date.now());
    if (isSchedule() && Date.now() - hiddenAt > TODAY_AGAIN_AFTER_MIN * 60_000) openDay();
    refresh();
    refreshEarnings();
    const lastCheck = root.querySelector('.last-check');
    if (lastCheck) fillLastCheck(lastCheck);
  });
  // Her pay comes without a notification, so an open screen has to look for it.
  setInterval(() => !document.hidden && refreshEarnings(), EARNINGS_AGAIN_MS);
  device.start({ refresh, openBooking, onSubscription });
  const target = device.targetOf(location.href);
  if (target) openBooking(...target);
  else scheduleScreen();
}

start();
