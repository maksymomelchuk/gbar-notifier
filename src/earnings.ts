import { kyivDate, kyivInstant, kyivTime, previousMonthStart } from './app/dates';
import { Earnings, EarningsRow } from './app/types';
import { Alert, Attempts } from './attempts';
import { SUMMARY_AT } from './check-times';
import { EARNINGS_FILE, errorText, readJson, writeJson } from './files';
import { FinishedVisits } from './finished-visits';
import { OldMonths } from './old-months';
import { parseBalance, parseSalary } from './salary-page';
import { BookingsByDate } from './types';

// Right after the evening summary.
const READ_AT = SUMMARY_AT;
const READING = { what: 'the earnings', problem: 'Заробіток не оновлено', meanwhile: 'У застосунку лишилися попередні суми.' };

export type FetchSalary = (from: string, to: string) => Promise<string>;

/**
 * Reads what she earned, both this month and the previous one, soon after each visit and always once in the
 * evening, which catches corrections too. Sees to it that the months before them are kept. A bonus: it never logs in, and a failure keeps the last good numbers.
 * Amounts and names never go to the log or to Telegram.
 */
export class EarningsReader {
  private saved?: Earnings;
  private old: OldMonths;
  private visits = new FinishedVisits();
  /** Of the evening, and of the first reading ever. A failure after a visit doesn't count here. */
  private attempts: Attempts;
  private isReading = false;

  constructor(private fetchSalary: FetchSalary, alert: Alert, private file: string = EARNINGS_FILE) {
    this.attempts = new Attempts(alert);
    this.old = new OldMonths(fetchSalary, alert);
    try {
      this.saved = readJson<Earnings>(file);
    } catch (error) {
      console.error('Earnings file is unreadable, starting a new one:', errorText(error));
    }
  }

  /** After every check, with the bookings it has read: at most one request, and only if something is due. Never throws. */
  async update(now: Date, bookings: BookingsByDate = {}): Promise<void> {
    // The last request may still be running.
    if (this.isReading) return;
    this.isReading = true;
    try {
      if (this.saved) this.old.keep(this.saved, now);
      const today = kyivDate(now);
      this.visits.add(today, (bookings[today] ?? []).filter(b => b.isFinished).map(b => b.id));
      if (this.isDue(now)) await this.attempts.run(now, READING, () => this.read(now));
      else if (this.visits.isPayAwaited()) await this.readAfterVisit(now);
      else await this.old.readNext(now);
    } finally {
      this.isReading = false;
    }
  }

  private isDue(now: Date): boolean {
    const today = kyivDate(now);
    const isEvening = kyivTime(now) >= READ_AT;
    if (!this.attempts.mayTry(`${today} ${isEvening}`, now)) return false;
    if (!this.saved) return true;
    return isEvening && Date.parse(this.saved.readAt) < kyivInstant(today, READ_AT).getTime();
  }

  /** Tried again at the next check, or in the evening. Only a failure in the evening is worth an alert. */
  private async readAfterVisit(now: Date): Promise<void> {
    try {
      await this.read(now);
      this.attempts.worked();
    } catch (error) {
      console.error('Could not read the earnings after a visit:', errorText(error));
    }
  }

  private async read(now: Date): Promise<void> {
    this.visits.countReading();
    const to = kyivDate(now);
    const from = previousMonthStart(to);
    const html = await this.fetchSalary(from, to);
    const rows = parseSalary(html);
    if (!rows.length && this.saved?.rows.some(row => row.date >= from)) throw new Error('all earnings are gone at once');

    const earnings: Earnings = { readAt: now.toISOString(), rows, ...parseBalance(html) };
    writeJson(this.file, earnings);
    const rowsOfToday = (all: EarningsRow[] = []) => all.filter(row => row.date === to).length;
    this.visits.wasRead(rowsOfToday(this.saved?.rows), rowsOfToday(rows));
    this.saved = earnings;
    console.log('Earnings updated');
    if (earnings.balance === undefined || !earnings.payouts) console.log('Earnings: the balance or the payouts could not be read');
  }
}
