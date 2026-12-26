import { lateAt, NEAR_DAYS } from '../check-times';
import { ScheduleChange, ScheduleFile } from '../schedule-file';
import { addDays, kyivDate } from './dates';
import { LastCheck, Schedule, ScheduleBooking, ScheduleDay } from './types';

const byStart = (a: ScheduleBooking, b: ScheduleBooking) => a.start.localeCompare(b.start);

/** What the screens receive: today and the next 7 days, with the last day's changes marked. */
export function buildSchedule(file: ScheduleFile, now: Date = new Date()): Schedule {
  const today = kyivDate(now);
  const latest = new Map<string, ScheduleChange>(file.changes.map(change => [change.booking.id, change]));
  const days: ScheduleDay[] = [];
  const readTimes: Record<string, string> = {};

  for (let i = 0; i <= 7; i++) {
    const date = addDays(today, i);
    const day = file.days[date];
    // Not read yet, so we can't claim it is free.
    if (!day) continue;

    readTimes[date] = day.readAt;
    const bookings = day.bookings.map(booking => {
      const change = latest.get(booking.id);
      return change && change.kind !== 'cancelled'
        ? { ...booking, change: { kind: change.kind, seq: change.seq, was: change.was } }
        : booking;
    });
    for (const change of latest.values()) {
      if (change.kind === 'cancelled' && change.date === date && !day.bookings.some(b => b.id === change.booking.id)) {
        bookings.push({ ...change.booking, change: { kind: 'cancelled', seq: change.seq } });
      }
    }
    days.push({ date, bookings: bookings.sort(byStart) });
  }

  return { ...freshness(readTimes, today), days };
}

/** How old the days are, by the time each was read. The oldest decides: the screen must not call a day fresh when it isn't. */
export function freshness(readTimes: Record<string, string>, today: string): Pick<Schedule, 'updatedAt' | 'checks'> {
  const firstOther = addDays(today, NEAR_DAYS);
  const earliest = (times: string[]) => times.sort()[0];
  const lastCheck = (dates: string[]): LastCheck | undefined => (dates.length ? {
    at: earliest(dates.map(date => readTimes[date])),
    lateAt: earliest(dates.map(date => lateAt(date, new Date(readTimes[date])).toISOString())),
  } : undefined);

  const dates = Object.keys(readTimes);
  return {
    updatedAt: earliest(Object.values(readTimes)) ?? new Date(0).toISOString(),
    checks: {
      near: lastCheck(dates.filter(date => date < firstOther)),
      others: lastCheck(dates.filter(date => date >= firstOther)),
    },
  };
}

/** What the Home Screen widget gets. Undefined if today was never read. */
export function widgetData(schedule: Schedule, today: string) {
  const bookings = activeBookings(schedule, today);
  return bookings && {
    updatedAt: schedule.checks.near?.at,
    date: today,
    bookings: bookings.map(({ start, end, client, service }) => ({ start, end, client, service })),
  };
}

export function activeBookings(schedule: Schedule, date: string): ScheduleBooking[] | undefined {
  return schedule.days.find(day => day.date === date)?.bookings.filter(b => b.change?.kind !== 'cancelled');
}
