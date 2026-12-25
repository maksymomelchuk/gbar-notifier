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

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The instant at which clocks in Kyiv show this date and time. */
export function kyivInstant(date: string, time: string): Date {
  const offset = offsetFormat
    .formatToParts(new Date(`${date}T${time}:00Z`))
    .find(part => part.type === 'timeZoneName')!
    .value.replace('GMT', '');
  return new Date(`${date}T${time}:00${offset}`);
}
