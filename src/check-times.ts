import { addDays, kyivDate, kyivInstant, kyivTime } from './app/dates';

// When GBar is read, in Kyiv time. The settings in public/app.js tell her the same in words.

/** Today and tomorrow. */
export const NEAR_DAYS = 2;
export const NEAR_DAYS_EVERY_MIN = 5;
export const OTHER_DAYS_EVERY_MIN = 30;
/** From midnight until then nothing is read and nobody is notified. */
export const NIGHT_ENDS_AT = '06:00';
/** GBar forgets a session 6 hours after the last request, and a login would message the account owner. */
export const KEEP_SESSION_AT = '03:00';
export const KEEP_SESSION_AGAIN_AFTER_MIN = 30;
/** Must be one of the times when all days are read. */
export const SUMMARY_AT = '20:00';

/** A day not read for so long, the night left out, means that GBar doesn't answer. */
const NEAR_DAYS_LATE_AFTER_MIN = 30;
const OTHER_DAYS_LATE_AFTER_MIN = 90;

const MINUTE_MS = 60 * 1000;

export const isNight = (at: Date): boolean => kyivTime(at) < NIGHT_ENDS_AT;

/** The latest moment at which the other days had to be read. */
export function otherDaysDueSince(now: Date): number {
  const every = OTHER_DAYS_EVERY_MIN * MINUTE_MS;
  return Math.floor(now.getTime() / every) * every;
}

/** When a day that was last read at `readAt` is late, unless it is read again before. */
export function lateAt(date: string, readAt: Date): Date {
  // At this midnight the day becomes "tomorrow". Until then nobody had to read it every 5 minutes.
  const nearFrom = kyivInstant(addDays(date, 1 - NEAR_DAYS), '00:00');
  const asNear = afterCheckTime(new Date(Math.max(readAt.getTime(), nearFrom.getTime())), NEAR_DAYS_LATE_AFTER_MIN);
  const asOther = afterCheckTime(readAt, OTHER_DAYS_LATE_AFTER_MIN);
  return asNear < asOther ? asNear : asOther;
}

/** If the time runs out at night, it starts again in the morning, so that the first check can finish. */
function afterCheckTime(from: Date, minutes: number): Date {
  const later = (at: Date) => new Date(at.getTime() + minutes * MINUTE_MS);
  const end = isNight(from) ? from : later(from);
  return isNight(end) ? later(kyivInstant(kyivDate(end), NIGHT_ENDS_AT)) : end;
}
