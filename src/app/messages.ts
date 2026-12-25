import { ScheduleChange } from '../schedule-file';
import { addDays, kyivDate, kyivTime } from './dates';
import { activeBookings } from './schedule';
import { Schedule } from './types';

export interface Message {
  title: string;
  body: string;
  /** Opened by a tap. */
  url: string;
}

const MAX_LINES = 4;
const STALE_AFTER_MS = 30 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const dateFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long' });
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

function dayName(date: string, today: string): string {
  if (date === today) return 'сьогодні';
  if (date === addDays(today, 1)) return 'завтра';
  return dayFormat.format(new Date(`${date}T12:00:00Z`));
}

const dayUrl = (date: string, bookingId = '') => `/#day=${date}&booking=${encodeURIComponent(bookingId)}`;

const TITLES = { new: 'Новий запис', changed: 'Запис змінено', cancelled: 'Запис скасовано' };

function describe({ kind, date, booking, was }: ScheduleChange, today: string): string {
  const when = was && was.date !== date
    ? `${dayName(was.date, today)}, ${was.start} → ${dayName(date, today)}, ${booking.start}`
    : `${dayName(date, today)}, ${was ? `${was.start} → ` : ''}${booking.start}`;
  const service = kind === 'new' && booking.service ? `. ${booking.service}` : '';
  return `${booking.client}: ${when}${service}`;
}

/** One notification, however many changes one poll has found. */
export function changesMessage(changes: ScheduleChange[], now: Date = new Date()): Message {
  const today = kyivDate(now);
  const url = dayUrl(changes[0].date, changes[0].booking.id);
  if (changes.length === 1) {
    return { title: TITLES[changes[0].kind], body: describe(changes[0], today), url };
  }
  const lines = changes.slice(0, MAX_LINES).map(c => `${TITLES[c.kind]}. ${describe(c, today)}`);
  if (changes.length > MAX_LINES) lines.push(`І ще ${changes.length - MAX_LINES}`);
  return { title: `Зміни в розкладі: ${changes.length}`, body: lines.join('\n'), url };
}

function countLabel(n: number): string {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  if (last === 1 && !teen) return `${n} запис`;
  if (last >= 2 && last <= 4 && !teen) return `${n} записи`;
  return `${n} записів`;
}

export function summaryMessage(schedule: Schedule | undefined, now: Date = new Date()): Message {
  const tomorrow = addDays(kyivDate(now), 1);
  const bookings = schedule && activeBookings(schedule, tomorrow);
  if (!schedule || !bookings) {
    return { title: 'Розклад на завтра невідомий', body: 'GBar не відповідає. Перевірте записи в GBar.', url: '/' };
  }

  const updatedAt = new Date(schedule.updatedAt);
  const stale = now.getTime() - updatedAt.getTime() > STALE_AFTER_MS;
  return {
    title: bookings.length
      ? `Завтра ${countLabel(bookings.length)}, ${bookings.length > 1 ? 'перший ' : ''}о ${bookings[0].start}`
      : 'Завтра записів немає',
    body: stale
      ? `GBar не відповідає. Дані станом на ${dateFormat.format(updatedAt)}, ${kyivTime(updatedAt)}`
      : capital(dayFormat.format(new Date(`${tomorrow}T12:00:00Z`))),
    url: dayUrl(tomorrow, bookings[0]?.id),
  };
}
