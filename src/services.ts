import path from 'path';
import { kyivDate } from './app/dates';
import { DATA_DIR, errorText, readJson, tryWriteJson } from './files';
import { Booking } from './types';

const SERVICES_FILE = path.join(DATA_DIR, 'services.json');
const MAX_PER_ROUND = 5;
const PAUSE_MS = 1500;
// The service of a booking can change while its time stays the same.
const READ_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000;
const PAUSE_AFTER_FAILURE_MS = 60 * 60 * 1000;

interface Known {
  date: string;
  triedAt: number;
  /** The booking as it was at that time; missing if the attempt failed. */
  readFor?: string;
  service?: string;
}

const describe = ({ rawDate, time, client }: Booking) => [rawDate, time, client].join('|');

/**
 * The services of the bookings, kept in data/services.json. GBar shows them only on the details of
 * each booking, so they are read rarely and a few at a time. A bonus: failures are only logged.
 */
export class Services {
  private known: Record<string, Known> = {};
  private pausedUntil = 0;

  constructor(
    private fetchServices: (bookingId: string) => Promise<string[]>,
    private file: string = SERVICES_FILE,
    private pauseMs: number = PAUSE_MS
  ) {
    try {
      this.known = readJson<Record<string, Known>>(file) ?? {};
    } catch (error) {
      console.error('Services file is unreadable, starting a new one:', errorText(error));
    }
  }

  of(bookingId: string): string | undefined {
    return this.known[bookingId]?.service;
  }

  /** Reads the details of the few bookings that need it most. */
  async update(bookings: Booking[]): Promise<void> {
    const now = Date.now();
    if (now < this.pausedUntil) return;

    const lastTry = (booking: Booking) => this.known[booking.id]?.triedAt ?? 0;
    // Oldest attempt first, so one booking that always fails can't keep the others waiting.
    const due = bookings.filter(booking => this.isDue(booking, now)).sort((a, b) => lastTry(a) - lastTry(b));
    if (!due.length) return;

    for (const booking of due.slice(0, MAX_PER_ROUND)) {
      await new Promise(resolve => setTimeout(resolve, this.pauseMs));
      const known: Known = { date: booking.rawDate, triedAt: now, service: this.of(booking.id) };
      this.known[booking.id] = known;
      try {
        const names = await this.fetchServices(booking.id);
        if (names.length) known.service = names.join(', ');
        known.readFor = describe(booking);
      } catch (error) {
        console.error(`Could not read the service of booking ${booking.id}, pausing for an hour:`, errorText(error));
        this.pausedUntil = now + PAUSE_AFTER_FAILURE_MS;
        break;
      }
    }

    const today = kyivDate();
    for (const [id, { date }] of Object.entries(this.known)) {
      if (date < today) delete this.known[id];
    }
    tryWriteJson(this.file, this.known);
  }

  private isDue(booking: Booking, now: number): boolean {
    const known = this.known[booking.id];
    return known?.readFor !== describe(booking) || now - known.triedAt >= READ_AGAIN_AFTER_MS;
  }
}
