// Helpers shared by the screens: dates and words in Ukrainian, icons, and who is next.

const DAYS = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота'];
const DAYS_SHORT = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTHS = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];
export const CHANGE_LABELS = { new: 'Новий', changed: 'Змінено', cancelled: 'Скасовано' };
// Assumed length, in minutes, of a booking without an end time.
const UNKNOWN_LENGTH = 60;

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false));
  return el;
}

export function icon(name) {
  const paths = {
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    share: 'M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2',
    plus: 'M4 4h16v16H4zM12 8v8M8 12h8',
    open: 'M7 3h10v18H7zM11 18h2',
    cross: 'M6 6l12 12M18 6L6 18',
    spark: 'M12 4v16M4 12h16',
    swap: 'M5 9h13l-4-4M19 15H6l4 4',
    check: 'M5 12.5l4.5 4.5L19 7.5',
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

const kyivParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function kyiv(at) {
  const p = Object.fromEntries(kyivParts.formatToParts(at).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export const utc = date => new Date(`${date}T12:00:00Z`);
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 86_400_000);
export const dayAndMonth = date => `${utc(date).getUTCDate()} ${MONTHS[utc(date).getUTCMonth()]}`;
export const weekday = date => DAYS[utc(date).getUTCDay()];
export const weekdayShort = date => DAYS_SHORT[utc(date).getUTCDay()];
export const capital = text => text[0].toUpperCase() + text.slice(1);
export const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function dayName(date, today) {
  return ['Сьогодні', 'Завтра'][daysBetween(today, date)] ?? capital(weekday(date));
}

/** "о 14:35", with the day if that was not today. */
export function whenText(instant, today) {
  const at = kyiv(new Date(instant));
  return at.date === today ? `о ${at.time}` : `${dayAndMonth(at.date)} о ${at.time}`;
}

/** Whether a check of GBar that should have happened didn't. The server knows the times and counts in the night pause. */
export const isLate = ({ checks }, now) =>
  Object.values(checks ?? {}).some(check => now >= new Date(check.lateAt));

export function plural(n, one, few, many) {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  if (last === 1 && !teen) return `${n}\u00a0${one}`;
  if (last >= 2 && last <= 4 && !teen) return `${n}\u00a0${few}`;
  return `${n}\u00a0${many}`;
}

export const countLabel = n => (n ? plural(n, 'запис', 'записи', 'записів') : 'Немає записів');
export const active = day => day.bookings.filter(b => b.change?.kind !== 'cancelled');

/** 130 → "2 год 10 хв" */
export function duration(min) {
  const hours = Math.floor(min / 60);
  return [hours && `${hours}\u00a0год`, min % 60 && `${min % 60}\u00a0хв`].filter(Boolean).join(' ');
}

export function age(from, now) {
  const min = Math.max(1, Math.round((now - from) / 60_000));
  if (min < 60) return `${plural(min, 'хвилину', 'хвилини', 'хвилин')} тому`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'годину', 'години', 'годин')} тому`;
  return `${plural(Math.floor(min / 1440), 'день', 'дні', 'днів')} тому`;
}

/** Bookings of a day with their minutes; a missing end is guessed and never runs into the next booking. */
export function placed(day) {
  const sorted = [...day.bookings].sort((a, b) => minutes(a.start) - minutes(b.start));
  return sorted.map(booking => {
    const from = minutes(booking.start);
    if (booking.end) return { booking, from, to: Math.max(minutes(booking.end), from + 10) };
    const next = sorted.find(b => minutes(b.start) > from);
    return { booking, from, to: Math.min(from + UNKNOWN_LENGTH, next ? minutes(next.start) : 24 * 60) };
  });
}

/** "past", "current" or "next" for today's bookings, otherwise ''. */
export function timing(booking, view) {
  const { current, next } = view.focus;
  // Without an end time nobody knows whether the client is still here.
  if (current?.together.includes(booking)) return booking.end ? 'current' : '';
  if (next?.together.includes(booking)) return 'next';
  return view.past.has(booking) ? 'past' : '';
}

/** Who is in the chair now and who comes next today; `together` lists all of them if there are several. */
export function focusOf(today, time) {
  const now = minutes(time);
  const items = placed({ bookings: active(today) });
  const next = items.find(i => i.from > now);
  const inChair = items.filter(i => i.from <= now && now < i.to);
  return {
    current: inChair[0] && { ...inChair[0], together: inChair.map(i => i.booking) },
    next: next && { ...next, wait: next.from - now, together: sameStart(items, next) },
  };
}

const sameStart = (items, first) => items.filter(i => i.from === first.from).map(i => i.booking);
const names = bookings => bookings.map(b => b.client).join(' і ');
/** Only for a client who comes alone: with two names nobody could tell whose service it is. */
const serviceOf = bookings => (bookings.length === 1 ? bookings[0].service : undefined);

/** When the last of these clients leaves; undefined if GBar gives no end time for one of them. */
const endOf = bookings => (bookings.every(b => b.end) ? bookings.map(b => b.end).sort().at(-1) : undefined);

/** How much of a booking has passed, 0 to 1. */
export function elapsed({ start, end }, time) {
  return (minutes(time) - minutes(start)) / (minutes(end) - minutes(start));
}

/** The one thing a day has to say: the next client today, the span of any other day. */
export function headline(day, view) {
  const list = placed({ bookings: active(day) });
  const following = view.days.find(d => d.date > day.date && active(d).length);
  const firstThen = following && placed({ bookings: active(following) });
  const then = following && { date: following.date, bookings: sameStart(firstThen, firstThen[0]) };

  if (!list.length) return { big: 'Вільний день', then };
  if (day.date !== view.today) {
    return {
      label: capital(countLabel(list.length)),
      time: list[0].booking.start,
      until: list.every(i => i.booking.end) ? clock(Math.max(...list.map(i => i.to))) : undefined,
    };
  }
  const { current, next } = view.focus;
  if (next) {
    return {
      label: `Далі через ${duration(next.wait)}`,
      time: next.booking.start,
      name: names(next.together),
      service: serviceOf(next.together),
      sub: current && endOf(current.together) && `Зараз ${names(current.together)}, до ${endOf(current.together)}`,
    };
  }
  if (current) {
    return {
      isLast: true,
      label: current.together.length > 1 ? 'Останні записи сьогодні' : 'Останній запис сьогодні',
      time: endOf(current.together) ? `до ${endOf(current.together)}` : `з ${current.booking.start}`,
      name: names(current.together),
      service: serviceOf(current.together),
      then,
    };
  }
  return { big: 'На сьогодні все', then };
}

/** After the last client the next question is tomorrow: one tap to that day. */
export function thenButton({ then }, view) {
  if (!then) return;
  return h('button', { class: 'then', onclick: () => view.goTo(then.date) },
    h('span', {}, h('small', {}, 'Наступний запис'), h('b', {}, `${dayName(then.date, view.today)} о ${then.bookings[0].start}`), names(then.bookings)),
    icon('next'));
}

const clock = min => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const CHANGE_ICONS = { new: 'spark', changed: 'swap', cancelled: 'cross' };

export function tag(kind) {
  return h('span', { class: `tag ${kind}` }, icon(CHANGE_ICONS[kind]), CHANGE_LABELS[kind]);
}

export function wasText(booking, date) {
  const was = booking.change?.was;
  if (!was) return;
  return was.date === date ? `було о ${was.start}` : `було ${dayAndMonth(was.date)} о ${was.start}`;
}
