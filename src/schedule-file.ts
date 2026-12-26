import path from 'path';
import { kyivDate } from './app/dates';
import { ChangeKind, ScheduleBooking } from './app/types';
import { DATA_DIR, errorText, readJson, tryWriteJson } from './files';
import { Booking, BookingsByDate, DiffResult } from './types';

/** data/schedule.json: written by the notifier, read by gbar-app. */
export interface ScheduleFile {
  days: Record<string, { readAt: string; bookings: ScheduleBooking[] }>;
  changes: ScheduleChange[];
}

export interface ScheduleChange {
  /** Always grows, also across restarts, so the app knows what it has already announced. */
  seq: number;
  at: string;
  kind: ChangeKind;
  date: string;
  booking: ScheduleBooking;
  was?: { date: string; start: string };
}

export const SCHEDULE_FILE = path.join(DATA_DIR, 'schedule.json');
const KEEP_CHANGES_MS = 24 * 60 * 60 * 1000;

export class ScheduleWriter {
  private data: ScheduleFile = { days: {}, changes: [] };

  constructor(
    private serviceOf: (bookingId: string) => string | undefined,
    private file: string = SCHEDULE_FILE
  ) {
    try {
      this.data = readJson<ScheduleFile>(file) ?? this.data;
    } catch (error) {
      console.error('Schedule file is unreadable, starting a new one:', errorText(error));
    }
  }

  /** When this day was last read and believed, in milliseconds; 0 if never. */
  readAt(date: string): number {
    return Date.parse(this.data.days[date]?.readAt) || 0;
  }

  /** Never throws: the app's file must not get in the way of polling and Telegram. */
  record(current: BookingsByDate, diff: DiffResult, now: Date = new Date()): void {
    const at = now.toISOString();
    const today = kyivDate(now);

    for (const [date, bookings] of Object.entries(current)) {
      if (bookings) this.data.days[date] = { readAt: at, bookings: bookings.map(b => this.toScheduleBooking(b)) };
    }
    for (const date of Object.keys(this.data.days)) {
      if (date < today) delete this.data.days[date];
    }

    const kept = this.data.changes.filter(change => now.getTime() - Date.parse(change.at) < KEEP_CHANGES_MS);
    let seq = Math.max(now.getTime(), ...this.data.changes.map(change => change.seq + 1));
    const add = (kind: ChangeKind, booking: Booking, was?: ScheduleChange['was']) =>
      kept.push({ seq: seq++, at, kind, date: booking.rawDate, booking: this.toScheduleBooking(booking), was });

    diff.newBookings.forEach(booking => add('new', booking));
    diff.cancelledBookings.forEach(booking => add('cancelled', booking));
    for (const { before, after } of diff.changedBookings) {
      const was = { date: before.rawDate, start: parseTimes(before.time).start };
      const moved = was.date !== after.rawDate || was.start !== parseTimes(after.time).start;
      add('changed', after, moved ? was : undefined);
    }
    this.data.changes = kept;

    tryWriteJson(this.file, this.data);
  }

  /** Adds the services that became known after the bookings were recorded. This is not a change to announce. */
  updateServices(): void {
    const bookings = [
      ...Object.values(this.data.days).flatMap(day => day.bookings),
      ...this.data.changes.map(change => change.booking),
    ];
    const outdated = bookings.filter(booking => booking.service !== this.serviceOf(booking.id));
    if (!outdated.length) return;
    for (const booking of outdated) booking.service = this.serviceOf(booking.id);
    tryWriteJson(this.file, this.data);
  }

  private toScheduleBooking({ id, time, client }: Booking): ScheduleBooking {
    return { id, ...parseTimes(time), client, service: this.serviceOf(id) };
  }
}

/** "9:00 - 10:30" -> 09:00 and 10:30. Text without a time is kept as it is. */
function parseTimes(text: string): { start: string; end?: string } {
  const [start, end] = (text.match(/\d{1,2}:\d{2}/g) ?? []).map(time => time.padStart(5, '0'));
  if (!start) return { start: text };
  return end && end > start ? { start, end } : { start };
}
