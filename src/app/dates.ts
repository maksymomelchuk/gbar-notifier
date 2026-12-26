const TIME_ZONE = 'Europe/Kyiv';

const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  timeZoneName: 'longOffset',
});

/** Calendar date in Kyiv, whatever timezone the server runs in. */
export function kyivDate(at: Date = new Date()): string {
  return dateFormat.format(at);
}

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Clock time in Kyiv, "20:00". */
export function kyivTime(at: Date = new Date()): string {
  return timeFormat.format(at);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "2027-01-15" -> "2027-01" */
export const monthOf = (date: string): string => date.slice(0, 7);

/** "2027-01", -1 -> "2026-12" */
export function addMonths(month: string, months: number): string {
  const d = new Date(`${month}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return monthOf(d.toISOString());
}

/** "2027-02" -> "2027-02-28" */
export const lastDayOf = (month: string): string => addDays(`${addMonths(month, 1)}-01`, -1);

/** "2027-01-15" -> "2026-12-01" */
export const previousMonthStart = (date: string): string => `${addMonths(monthOf(date), -1)}-01`;

/** The instant at which clocks in Kyiv show this date and time. */
export function kyivInstant(date: string, time: string): Date {
  const offset = offsetFormat
    .formatToParts(new Date(`${date}T${time}:00Z`))
    .find(part => part.type === 'timeZoneName')!
    .value.replace('GMT', '');
  return new Date(`${date}T${time}:00${offset}`);
}
