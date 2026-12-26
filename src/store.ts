import path from 'path';
import { kyivDate } from './app/dates';
import { DATA_DIR, errorText, readJson, tryWriteJson } from './files';
import { Booking, BookingsByDate, BookingMap, BookingChange, DiffResult } from './types';

// Two readings that are only moments apart, for example around a login, are one look, not two.
const CONFIRM_AFTER_MS = 4 * 60 * 1000;

export default class BookingStore {
  private filePath: string;
  private watchedPath: string;
  // The files are read once at startup. Comparing with memory afterwards means that a
  // failed write can't make every following poll announce the same changes again.
  private stored: BookingMap = {};
  // Dates that were read successfully at least once. Bookings on any other date (e.g. the
  // day that just entered the look-ahead window) aren't new — that date simply hasn't
  // been looked at before.
  private watchedDates = new Set<string>();
  private emptySince = new Map<string, number>();

  constructor(filePath: string = path.join(DATA_DIR, 'bookings.json')) {
    this.filePath = filePath;
    this.watchedPath = path.join(path.dirname(filePath), 'watched-dates.json');
    try {
      const stored = readJson<BookingMap>(this.filePath);
      // Without the bookings, "watched" would make every booking look new.
      if (stored) {
        this.stored = stored;
        this.watchedDates = new Set(readJson<string[]>(this.watchedPath) ?? []);
      }
    } catch (error) {
      console.error('Error loading store:', errorText(error));
    }
  }

  private save(): void {
    if (tryWriteJson(this.filePath, this.stored)) {
      tryWriteJson(this.watchedPath, [...this.watchedDates]);
    }
  }

  /** Every known booking from today on, also on days that were not read this time. */
  bookings(): Booking[] {
    return Object.values(this.stored);
  }

  /**
   * Whether a known booking is not on the day where it was. Was it moved or cancelled, or is GBar
   * showing empty pages? Only all days together can tell.
   */
  isAnyGone(currentByDate: BookingsByDate): boolean {
    const dateOf = new Map(Object.values(currentByDate).flatMap(day => day ?? []).map(b => [b.id, b.rawDate]));
    return this.bookings().some(({ id, rawDate }) =>
      dateOf.has(id) ? dateOf.get(id) !== rawDate : Boolean(currentByDate[rawDate]));
  }

  /**
   * Days that have just lost several bookings at once, alone or together. That is more likely
   * a GBar glitch than cancellations, so it counts only when a later check sees it too.
   */
  unconfirmedEmptyDays(currentByDate: BookingsByDate): string[] {
    const known = Object.values(this.stored).filter(b => currentByDate[b.rawDate]).map(b => b.rawDate);
    const allEmpty = Object.values(currentByDate).every(bookings => !bookings?.length);

    return Object.keys(currentByDate).filter(date => {
      if (!currentByDate[date]) return false;
      const lost = currentByDate[date].length ? 0 : known.filter(d => d === date).length;
      if (!lost || (allEmpty ? known.length : lost) < 2) {
        this.emptySince.delete(date);
        return false;
      }
      const since = this.emptySince.get(date) ?? Date.now();
      this.emptySince.set(date, since);
      return Date.now() - since < CONFIRM_AFTER_MS;
    });
  }

  diff(currentByDate: BookingsByDate): DiffResult {
    const stored = this.stored;

    const currentMap: BookingMap = {};
    for (const [, bookings] of Object.entries(currentByDate)) {
      if (!bookings) continue;
      for (const booking of bookings) {
        currentMap[booking.id] = booking;
      }
    }

    const newBookings: Booking[] = [];
    const changedBookings: BookingChange[] = [];

    for (const [id, current] of Object.entries(currentMap)) {
      if (!stored[id]) {
        if (this.watchedDates.has(current.rawDate)) {
          newBookings.push(current);
        }
      } else {
        const old = stored[id];
        if (old.time !== current.time || old.date !== current.date || old.client !== current.client) {
          changedBookings.push({
            id,
            oldTime: old.time,
            newTime: current.time,
            oldDate: old.date,
            newDate: current.date,
            oldClient: old.client,
            newClient: current.client,
            before: old,
            after: current,
          });
        }
      }
    }

    const fetchedDates = new Set(Object.keys(currentByDate).filter(d => currentByDate[d] !== null));
    const cancelledBookings: Booking[] = [];

    for (const [id, old] of Object.entries(stored)) {
      if (!currentMap[id] && fetchedDates.has(old.rawDate)) {
        cancelledBookings.push(old);
      }
    }

    return { newBookings, cancelledBookings, changedBookings };
  }

  update(currentByDate: BookingsByDate): void {
    const stored = this.stored;
    const fetchedDates = new Set(Object.keys(currentByDate).filter(d => currentByDate[d] !== null));

    for (const id of Object.keys(stored)) {
      if (fetchedDates.has(stored[id].rawDate)) {
        delete stored[id];
      }
    }

    for (const [, bookings] of Object.entries(currentByDate)) {
      if (!bookings) continue;
      for (const booking of bookings) {
        stored[booking.id] = booking;
      }
    }

    const today = kyivDate();
    for (const id of Object.keys(stored)) {
      if (stored[id].rawDate < today) {
        delete stored[id];
      }
    }

    for (const date of fetchedDates) {
      this.watchedDates.add(date);
    }
    for (const date of this.watchedDates) {
      if (date < today) {
        this.watchedDates.delete(date);
      }
    }

    this.save();
  }
}
