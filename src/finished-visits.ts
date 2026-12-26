import path from 'path';
import { DATA_DIR, errorText, readJson, tryWriteJson } from './files';

/** One reading as soon as a visit is finished, and four more while its pay has not come. */
const MAX_READS = 5;

interface Saved {
  date: string;
  /** Every visit of that day that was seen finished, so that a restart doesn't read for it again. */
  visits: string[];
  readsLeft: number;
  /** Visits whose pay is awaited. */
  waiting: number;
}

/** Decides when the finished visits of a day are worth a look at her pay. */
export class FinishedVisits {
  private saved: Saved = { date: '', visits: [], readsLeft: 0, waiting: 0 };

  constructor(private file: string = path.join(DATA_DIR, 'finished-visits.json')) {
    try {
      this.saved = readJson<Saved>(file) ?? this.saved;
    } catch (error) {
      console.error('File of finished visits is unreadable, starting a new one:', errorText(error));
    }
  }

  /** The visits of this day that GBar shows as finished now. */
  add(date: string, visits: string[]): void {
    if (this.saved.date !== date) this.saved = { date, visits: [], readsLeft: 0, waiting: 0 };
    const added = visits.filter(id => !this.saved.visits.includes(id));
    if (!added.length) return;
    const waiting = (this.isPayAwaited() ? this.saved.waiting : 0) + added.length;
    this.save({ visits: [...this.saved.visits, ...added], readsLeft: MAX_READS, waiting });
  }

  isPayAwaited(): boolean {
    return this.saved.readsLeft > 0;
  }

  /** Before a reading, so that one that crashes counts too. */
  countReading(): void {
    if (this.isPayAwaited()) this.save({ readsLeft: this.saved.readsLeft - 1 });
  }

  /**
   * With the number of today's rows in the last reading and in this one: more of them is the pay that was awaited.
   * Of several visits it may be the pay of only one, so then the next check reads once more.
   */
  wasRead(rowsBefore: number, rowsNow: number): void {
    if (!this.saved.waiting || rowsNow <= rowsBefore) return;
    const left = this.saved.waiting > 1 ? 1 : 0;
    this.save({ readsLeft: left, waiting: left });
  }

  private save(change: Partial<Saved>): void {
    this.saved = { ...this.saved, ...change };
    tryWriteJson(this.file, this.saved);
  }
}
