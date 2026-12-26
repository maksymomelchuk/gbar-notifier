import { addMonths, kyivDate, lastDayOf, monthOf } from './app/dates';
import { Earnings, OldEarnings } from './app/types';
import { loadOldEarnings } from './app/earnings';
import { Alert, Attempts } from './attempts';
import type { FetchSalary } from './earnings';
import { OLD_EARNINGS_FILE, tryWriteJson, writeJson } from './files';
import { parseSalary, Unreliable } from './salary-page';

/** With so many failing years in a row the trouble is GBar, not a year: no use asking for older ones. */
const MAX_FAILING_YEARS = 3;

/** A calendar year, or its part that is old already. */
interface Stretch {
  year: string;
  lastMonth: string;
  missing: string[];
}

/**
 * The months before the previous one. They don't change any more, so each is read once and stays.
 * One rule for the first time and for gaps after a long pause: a month that is missing gets read,
 * a year at a time, back to a year without any pay.
 */
export class OldMonths {
  private saved: OldEarnings;
  private attempts = new Map<string, Attempts>();

  constructor(private fetchSalary: FetchSalary, private alert: Alert, private file: string = OLD_EARNINGS_FILE) {
    this.saved = loadOldEarnings(file);
  }

  /**
   * Takes over a month that has just become old. Of the two months in an evening reading only the earlier
   * one had ended by then; the later one may lack its last days, so after a long pause it is read again.
   */
  keep({ readAt, rows }: Earnings, now: Date): void {
    const month = addMonths(monthOf(kyivDate(new Date(readAt))), -1);
    if (month > this.lastOldMonth(now) || this.saved.months[month]) return;
    const months = { ...this.saved.months, [month]: rows.filter(row => monthOf(row.date) === month) };
    if (tryWriteJson(this.file, { ...this.saved, months })) this.saved.months = months;
  }

  /** At most one request. Never throws. */
  async readNext(now: Date): Promise<void> {
    const stretch = this.nextStretch(now);
    if (!stretch) return;
    const { year } = stretch;
    await this.attemptsOf(year).run(now, {
      what: `the old earnings of ${year}`,
      problem: `Заробіток за ${year} рік не прочитано`,
      meanwhile: 'У застосунку цих місяців поки немає.',
    }, () => this.read(stretch));
  }

  private async read({ year, lastMonth, missing }: Stretch): Promise<void> {
    const [from, to] = [`${year}-01-01`, lastDayOf(lastMonth)];
    const rows = parseSalary(await this.fetchSalary(from, to));
    // Such a row would belong to no month here, and its amount would silently be lost.
    if (rows.some(row => row.date < from || row.date > to)) throw new Unreliable('на сторінці є рядки за інші дати');

    const { months } = this.saved;
    const worked = Object.keys(months).filter(month => months[month].length);
    if (!rows.length && worked.some(month => month.startsWith(year))) throw new Error('all earnings are gone at once');

    const isBeforeAll = !rows.length && lastMonth.endsWith('-12') && !worked.some(month => month < year);
    const read = Object.fromEntries(missing.map(month => [month, rows.filter(row => monthOf(row.date) === month)]));
    const next = isBeforeAll ? { ...this.saved, emptyYear: year } : { ...this.saved, months: { ...months, ...read } };
    writeJson(this.file, next);
    this.saved = next;
    console.log(`Old earnings read: ${year}`);
  }

  /** The newest year with a missing month; a failing one lets the others go first. */
  private nextStretch(now: Date): Stretch | undefined {
    const lastOld = this.lastOldMonth(now);
    let failing = 0;
    for (let y = Number(lastOld.slice(0, 4)); y > Number(this.saved.emptyYear ?? 0) && failing < MAX_FAILING_YEARS; y--) {
      const year = String(y);
      const lastMonth = lastOld.startsWith(year) ? lastOld : `${year}-12`;
      const missing: string[] = [];
      for (let month = lastMonth; month.startsWith(year); month = addMonths(month, -1)) {
        if (!this.saved.months[month]) missing.push(month);
      }
      if (!missing.length) failing = 0;
      else if (this.attemptsOf(year).mayTry(kyivDate(now), now)) return { year, lastMonth, missing };
      else failing++;
    }
    return undefined;
  }

  private lastOldMonth(now: Date): string {
    return addMonths(monthOf(kyivDate(now)), -2);
  }

  private attemptsOf(year: string): Attempts {
    if (!this.attempts.has(year)) this.attempts.set(year, new Attempts(this.alert));
    return this.attempts.get(year)!;
  }
}
