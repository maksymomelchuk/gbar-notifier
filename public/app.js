// window.PREVIEW exists only in the local preview: it forces a screen, a data state and a layout.
const PREVIEW = window.PREVIEW;
// Push, sign-out and the widget: everything the preview only pretends to do.
const device = PREVIEW ? undefined : await import('/device.js');

const DAYS = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
const DAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MONTHS = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];
const CHANGE_LABELS = { new: 'Новий', changed: 'Змінено', cancelled: 'Скасовано' };
const SAVED_KEY = 'schedule';
const STALE_AFTER_MIN = 30;
// Assumed length, in minutes, of a booking without an end time.
const UNKNOWN_LENGTH = 60;

const root = document.getElementById('app');
const toastBox = document.getElementById('toast');

// ---------- helpers ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false));
  return el;
}

function icon(name) {
  const paths = {
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    share: 'M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2',
    plus: 'M4 4h16v16H4zM12 8v8M8 12h8',
    open: 'M7 3h10v18H7zM11 18h2',
    bell: 'M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  toastBox.className = 'shown';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastBox.className = ''), 3000);
}

let shownScreens = 0;
function show(...children) {
  shownScreens++;
  root.replaceChildren(...children);
  window.scrollTo(0, 0);
}

const kyivParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function kyiv(at) {
  const p = Object.fromEntries(kyivParts.formatToParts(at).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const utc = date => new Date(`${date}T12:00:00Z`);
const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 86_400_000);
const dayAndMonth = date => `${utc(date).getUTCDate()} ${MONTHS[utc(date).getUTCMonth()]}`;
const weekday = date => DAYS[utc(date).getUTCDay()];
const capital = text => text[0].toUpperCase() + text.slice(1);
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function dayName(date, today) {
  return ['Сьогодні', 'Завтра'][daysBetween(today, date)] ?? capital(weekday(date));
}

function plural(n, one, few, many) {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  if (last === 1 && !teen) return `${n}\u00a0${one}`;
  if (last >= 2 && last <= 4 && !teen) return `${n}\u00a0${few}`;
  return `${n}\u00a0${many}`;
}

const endMinutes = b => (b.end ? minutes(b.end) : minutes(b.start) + UNKNOWN_LENGTH);
const countLabel = n => (n ? plural(n, 'запис', 'записи', 'записів') : 'Немає записів');
const active = day => day.bookings.filter(b => b.change?.kind !== 'cancelled');

function age(from, now) {
  const min = Math.max(1, Math.round((now - from) / 60_000));
  if (min < 60) return `${plural(min, 'хвилину', 'хвилини', 'хвилин')} тому`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'годину', 'години', 'годин')} тому`;
  return `${plural(Math.floor(min / 1440), 'день', 'дні', 'днів')} тому`;
}

// ---------- data ----------

async function loadSchedule() {
  const query = PREVIEW ? `?state=${PREVIEW.state}` : '';
  try {
    const res = await fetch(`/api/schedule${query}`, { signal: AbortSignal.timeout(8000) });
    if (res.status === 401) {
      localStorage.removeItem(SAVED_KEY);
      return { signedOut: true };
    }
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

let selectedDate;

async function scheduleScreen() {
  const before = shownScreens;
  const { schedule, offline, signedOut } = await loadSchedule();
  // Another screen was opened while this one was loading.
  if (shownScreens !== before) return;
  if (signedOut) return signInScreen();
  if (!schedule) return noDataScreen();

  // `now` is sent only by the preview, which freezes the clock.
  const now = schedule.now ? new Date(schedule.now) : new Date();
  const today = kyiv(now).date;
  const view = {
    now,
    today,
    time: kyiv(now).time,
    updatedAt: new Date(schedule.updatedAt),
    // A saved schedule may start on an earlier day.
    days: schedule.days.filter(day => day.date >= today),
    offline,
  };
  if (!view.days.some(day => day.date === today)) return noDataScreen();
  if (!view.days.some(day => day.date === selectedDate)) selectedDate = today;

  if (PREVIEW?.layout === 'day') dayLayout(view);
  else listLayout(view);
}

/** A tapped notification leads here. */
async function openBooking(date, id) {
  selectedDate = date;
  await scheduleScreen();
  const target = document.querySelector(`[data-booking="${CSS.escape(id)}"]`) ?? document.getElementById(`day-${date}`);
  target?.scrollIntoView({ block: 'center' });
}

function noDataScreen() {
  show(
    h('section', { class: 'step center' },
      h('h1', {}, 'Немає звʼязку'),
      h('p', {}, 'Збереженого розкладу на цьому телефоні ще немає. Перевірте інтернет і спробуйте знову.'),
      h('button', { class: 'primary', onclick: scheduleScreen }, 'Спробувати знову')));
}

function settingsButton() {
  return h('button', { class: 'icon-button', 'aria-label': 'Налаштування', onclick: settingsScreen }, icon('gear'));
}

function freshness({ updatedAt, now, today, offline }) {
  const at = kyiv(updatedAt);
  const when = at.date === today ? `о ${at.time}` : `${dayAndMonth(at.date)} о ${at.time}`;
  if (offline) {
    return h('p', { class: 'notice', role: 'status' },
      h('strong', {}, 'Немає звʼязку. '), `Розклад збережено ${when}, ${age(updatedAt, now)}.`);
  }
  if (now - updatedAt > STALE_AFTER_MIN * 60_000) {
    return h('p', { class: 'notice', role: 'status' },
      h('strong', {}, 'GBar не відповідає. '), `Останнє оновлення ${when}, ${age(updatedAt, now)}.`);
  }
}

/** Recent changes on other days would otherwise be below the fold or behind a tab. */
function changesStrip({ days, today }, visibleDate, goTo) {
  const changes = days
    .filter(day => day.date !== visibleDate)
    .flatMap(day => day.bookings.filter(b => b.change).map(b => ({ ...b, date: day.date })));
  if (!changes.length) return;
  return h('div', { class: 'changes' }, changes.map(b =>
    h('button', { class: `change-link ${b.change.kind}`, onclick: () => goTo(b.date) },
      h('span', { class: 'tag' }, CHANGE_LABELS[b.change.kind]),
      h('span', { class: 'grow' }, `${b.date === today ? 'Сьогодні' : capital(weekday(b.date))}, ${b.start} · ${b.client}`),
      icon('next'))));
}

function wasText(booking, date) {
  const was = booking.change?.was;
  if (!was) return;
  return was.date === date ? `Було о ${was.start}` : `Було ${dayAndMonth(was.date)} о ${was.start}`;
}

function timing(booking, day, view) {
  if (day.date !== view.today || booking.change?.kind === 'cancelled') return '';
  const now = minutes(view.time);
  if (endMinutes(booking) <= now) return 'past';
  return booking.end && minutes(booking.start) <= now ? 'current' : '';
}

function bookingRow(booking, day, view) {
  const kind = booking.change?.kind;
  const when = timing(booking, day, view);
  const was = wasText(booking, day.date);
  return h('li', { class: ['booking', kind, when].filter(Boolean).join(' '), 'data-booking': booking.id },
    h('div', { class: 'time' },
      h('span', { class: 'start' }, booking.start),
      booking.end && h('span', { class: 'end' }, booking.end)),
    h('div', { class: 'who' },
      h('span', { class: 'client' }, booking.client),
      booking.service && h('span', { class: 'service' }, booking.service),
      was && h('span', { class: 'was' }, was)),
    kind ? h('span', { class: 'tag' }, CHANGE_LABELS[kind])
      : when === 'current' && h('span', { class: 'tag now' }, 'Зараз'));
}

function emptyDay(day, view) {
  const next = view.days.find(d => d.date > day.date && active(d).length);
  return h('div', { class: 'empty' },
    h('strong', {}, day.date === view.today ? 'Сьогодні записів немає' : 'Записів немає'),
    next && h('span', {},
      `Наступний: ${dayName(next.date, view.today).toLowerCase()} о ${active(next)[0].start}, ${active(next)[0].client}`));
}

// Layout "list": one scroll, today first, then every following day.
function listLayout(view) {
  const [today, ...rest] = view.days;
  const goTo = date => document.getElementById(`day-${date}`)
    .scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  show(
    h('header', { class: 'top' },
      h('div', { class: 'grow' },
        h('h1', {}, 'Сьогодні'),
        h('p', {}, `${capital(weekday(today.date))}, ${dayAndMonth(today.date)} · ${countLabel(active(today).length).toLowerCase()}`)),
      settingsButton()),
    ...[freshness(view), changesStrip(view, today.date, goTo)].filter(Boolean),
    today.bookings.length
      ? h('ul', { class: 'bookings today' }, today.bookings.map(b => bookingRow(b, today, view)))
      : emptyDay(today, view),
    ...rest.map(day => h('section', { class: 'day', id: `day-${day.date}` },
      h('h2', {},
        h('span', {}, dayName(day.date, view.today)),
        h('small', {}, `${daysBetween(view.today, day.date) === 1 ? `${weekday(day.date)}, ` : ''}${dayAndMonth(day.date)}`),
        h('small', { class: 'count' }, countLabel(active(day).length))),
      day.bookings.length > 0 && h('ul', { class: 'bookings' }, day.bookings.map(b => bookingRow(b, day, view))))),
    updatedLine(view));
}

// Layout "day": one day at a time on an hour scale, days are switched at the top.
const HOUR = 50;

function dayLayout(view) {
  const day = view.days.find(d => d.date === selectedDate);
  const select = date => {
    selectedDate = date;
    dayLayout(view);
  };

  show(
    h('header', { class: 'top' },
      h('div', { class: 'grow' },
        h('h1', {}, dayName(day.date, view.today)),
        h('p', {}, `${daysBetween(view.today, day.date) < 2 ? `${capital(weekday(day.date))}, ` : ''}${dayAndMonth(day.date)} · ${countLabel(active(day).length).toLowerCase()}`)),
      settingsButton()),
    h('nav', { class: 'days', 'aria-label': 'Дні' }, view.days.map(d =>
      h('button', {
        class: d.bookings.some(b => b.change) ? 'has-change' : undefined,
        'aria-pressed': String(d.date === day.date),
        'aria-label': `${dayName(d.date, view.today)}, ${dayAndMonth(d.date)}, ${countLabel(active(d).length)}`,
        onclick: () => select(d.date),
      },
        h('small', {}, DAYS_SHORT[utc(d.date).getUTCDay()]),
        h('b', {}, String(utc(d.date).getUTCDate())),
        h('small', { class: 'count' }, active(d).length ? String(active(d).length) : '–')))),
    ...[freshness(view), changesStrip(view, day.date, select)].filter(Boolean),
    day.bookings.length ? hourScale(day, view) : emptyDay(day, view),
    updatedLine(view));
}

function hourScale(day, view) {
  const items = day.bookings.map(booking => ({
    booking,
    from: minutes(booking.start),
    to: endMinutes(booking),
  }));
  const first = Math.min(9, ...items.map(i => Math.floor(i.from / 60)));
  const last = Math.max(18, ...items.map(i => Math.ceil(i.to / 60)));
  const y = min => `${((min - first * 60) / 60) * HOUR}px`;

  const scale = h('div', { class: 'scale' });
  scale.style.height = y(last * 60);
  for (let hour = first; hour <= last; hour++) {
    const line = h('div', { class: 'hour' }, h('span', {}, `${hour}:00`));
    line.style.top = y(hour * 60);
    scale.append(line);
  }
  if (day.date === view.today && minutes(view.time) >= first * 60 && minutes(view.time) <= last * 60) {
    const line = h('div', { class: 'now-line' }, h('span', {}, view.time));
    line.style.top = y(minutes(view.time));
    scale.append(line);
  }

  const list = h('ul', {});
  for (const item of items) {
    const { booking, from, to } = item;
    const clashes = items.filter(other => other.from < to && from < other.to);
    const kind = booking.change?.kind;
    const was = wasText(booking, day.date);
    const block = h('li', { class: ['block', kind, timing(booking, day, view)].filter(Boolean).join(' '), 'data-booking': booking.id },
      h('span', { class: 'client' }, booking.client),
      h('span', { class: 'service' },
        [booking.end ? `${booking.start}–${booking.end}` : booking.start, was?.toLowerCase() ?? booking.service].filter(Boolean).join(' · ')),
      kind && h('span', { class: 'tag' }, CHANGE_LABELS[kind]));
    block.style.top = y(from);
    block.style.height = `${((to - from) / 60) * HOUR - 3}px`;
    block.style.setProperty('--lane', String(clashes.indexOf(item)));
    block.style.setProperty('--lanes', String(clashes.length));
    list.append(block);
  }
  scale.append(list);
  return scale;
}

function updatedLine({ updatedAt, offline }) {
  if (offline) return '';
  return h('p', { class: 'updated' }, `Оновлено о ${kyiv(updatedAt).time}`);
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
    h('form', { class: 'step', onsubmit: submit },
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
      h('span', { class: 'badge big' }, icon('bell')),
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
  if (result === 'denied') return notificationsScreen({ denied: true });
  if (result !== 'on') return toast(FAILED);
  notificationsOn = true;
  await scheduleScreen();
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
          button('Перевірити', () => run(device?.sendTest, () => toast('Пробне сповіщення надіслано'))))
        : row('Вимкнені', 'Ви не дізнаєтесь про нові записи', button('Увімкнути', () => notificationsScreen()))),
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
  'notifications-denied': () => notificationsScreen({ denied: true }),
  settings: settingsScreen,
  'settings-off': settingsScreen,
};

function start() {
  if (PREVIEW) return (previewScreens[PREVIEW.state] ?? scheduleScreen)();
  // Safari and the Home Screen app don't share sign-in, so signing in before installing is wasted.
  if (isIPhone && !isInstalled) return installScreen();
  const refresh = () => root.querySelector('.days, .day, .step.center') && scheduleScreen();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  device.start({ refresh, openBooking, onSubscription: on => (notificationsOn = on) });
  const target = device.targetOf(location.href);
  if (target) openBooking(...target);
  else scheduleScreen();
}

start();
