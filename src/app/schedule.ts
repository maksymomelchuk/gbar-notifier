import { ScheduleChange, ScheduleFile } from '../schedule-file';
import { addDays, kyivDate } from './dates';
import { Schedule, ScheduleBooking, ScheduleDay } from './types';

const byStart = (a: ScheduleBooking, b: ScheduleBooking) => a.start.localeCompare(b.start);

/** What the screens receive: today and the next 7 days, with the last day's changes marked. */
export function buildSchedule(file: ScheduleFile, now: Date = new Date()): Schedule {
  const today = kyivDate(now);
  const latest = new Map<string, ScheduleChange>(file.changes.map(change => [change.booking.id, change]));
  const days: ScheduleDay[] = [];
  const readTimes: string[] = [];

  for (let i = 0; i <= 7; i++) {
    const date = addDays(today, i);
    const day = file.days[date];
    // Not read yet, so we can't claim it is free.
    if (!day) continue;

    readTimes.push(day.readAt);
    const bookings = day.bookings.map(booking => {
      const change = latest.get(booking.id);
      return change && change.kind !== 'cancelled'
        ? { ...booking, change: { kind: change.kind, was: change.was } }
        : booking;
    });
    for (const change of latest.values()) {
      if (change.kind === 'cancelled' && change.date === date && !day.bookings.some(b => b.id === change.booking.id)) {
        bookings.push({ ...change.booking, change: { kind: 'cancelled' } });
      }
    }
    days.push({ date, bookings: bookings.sort(byStart) });
  }

  // The oldest day decides: the screen must not call a day fresh when it isn't.
  return { updatedAt: readTimes.sort()[0] ?? new Date(0).toISOString(), days };
}

/** What the Home Screen widget gets. Undefined if today was never read. */
export function widgetData(schedule: Schedule, today: string) {
  const bookings = activeBookings(schedule, today);
  return bookings && {
    updatedAt: schedule.updatedAt,
    date: today,
    bookings: bookings.map(({ start, end, client, service }) => ({ start, end, client, service })),
  };
}

export function activeBookings(schedule: Schedule, date: string): ScheduleBooking[] | undefined {
  return schedule.days.find(day => day.date === date)?.bookings.filter(b => b.change?.kind !== 'cancelled');
}
