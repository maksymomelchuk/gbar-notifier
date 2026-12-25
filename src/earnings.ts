import * as cheerio from 'cheerio';
import { kyivDate, kyivInstant, kyivTime, previousMonthStart } from './app/dates';
import { Earnings, EarningsRow } from './app/types';
import { EARNINGS_FILE, errorText, readJson, tryWriteJson } from './files';
import { cellTexts, cleanText } from './scraper';

const READ_AT = '20:00';
const MAX_ATTEMPTS = 3;
// A little under half an hour, so that the check at the half hour is not a moment too early.
const RETRY_AFTER_MS = 29 * 60 * 1000;
/** Hryvnias; the sum of many rounded amounts may be off by a little. */
const TOLERANCE = 1;

/** GBar puts the category right after the name, with only a space between them. */
const CATEGORIES = ['Макіяж', 'Брови та вії', 'Дитячий макіяж', 'Додаткові матеріали'];
const PRODUCT_LABEL = 'Процент от продаж';
const MONTHS = [
  'січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень',
];

/** GBar answered, but the answer can't be trusted. The message is for Maksym and never holds an amount. */
class Unreliable extends Error {}

/**
 * Reads what she earned once an evening, both this month and the previous one. A bonus: it never logs
 * in, and a failure keeps the last good numbers. Amounts and names never go to the log or to Telegram.
 */
export class EarningsReader {
  private saved?: Earnings;
  private attempts = 0;
  private triedAt = 0;
  /** The day or evening the attempts belong to. */
  private period = '';
  private alerted = false;

  constructor(
    private fetchSalary: (from: string, to: string) => Promise<string>,
    private alert: (text: string) => Promise<boolean>,
    private file: string = EARNINGS_FILE
  ) {
    try {
      this.saved = readJson<Earnings>(file);
    } catch (error) {
      console.error('Earnings file is unreadable, starting a new one:', errorText(error));
    }
  }

  private isDue(now: Date): boolean {
    const today = kyivDate(now);
    const isEvening = kyivTime(now) >= READ_AT;
    const period = `${today} ${isEvening}`;
    if (period !== this.period) {
      this.period = period;
      this.attempts = 0;
      this.triedAt = 0;
    }
    if (this.attempts >= MAX_ATTEMPTS || now.getTime() - this.triedAt < RETRY_AFTER_MS) return false;
    if (!this.saved) return true;
    return isEvening && Date.parse(this.saved.readAt) < kyivInstant(today, READ_AT).getTime();
  }

  /** Reads only when it is time to. Never throws. */
  async update(now: Date = new Date()): Promise<void> {
    if (!this.isDue(now)) return;
    this.attempts++;
    this.triedAt = now.getTime();
    const to = kyivDate(now);
    const from = previousMonthStart(to);
    try {
      const rows = parseSalary(await this.fetchSalary(from, to));
      if (!rows.length && this.saved?.rows.some(row => row.date >= from)) {
        throw new Error('all earnings are gone at once');
      }
      this.saved = { readAt: now.toISOString(), rows };
      this.alerted = false;
      tryWriteJson(this.file, this.saved);
      console.log('Earnings updated');
    } catch (error) {
      console.error(`Could not read the earnings (attempt ${this.attempts} of ${MAX_ATTEMPTS}):`, errorText(error));
      if (error instanceof Unreliable && !this.alerted) this.alerted = await this.alert(error.message);
    }
  }
}

/** Her pay for services and sold products; throws if it doesn't add up to GBar's own total. */
export function parseSalary(html: string): EarningsRow[] {
  const $ = cheerio.load(html);
  const table = $('table.table-stripped').toArray().map(el => $(el)).find($table => $table.find('.salary_value').length);
  const header = table ? cellTexts($, table.find('tr').first()) : [];
  const rows: EarningsRow[] = [];

  for (const el of table?.find('tr').toArray() ?? []) {
    const $row = $(el);
    // Money paid out to her, not earned.
    if ($row.hasClass('worker-balance-salary-paid')) continue;

    const isService = !$row.attr('class')?.trim() && $row.find('.service_name').length > 0;
    const isProduct = $row.hasClass('worker-balance-salaryroll') && $row.text().includes(PRODUCT_LABEL);
    const cells = cellTexts($, $row);
    const date = parseDate(cells[header.indexOf('Дата')] ?? '');
    const pay = parseAmount($row.find('.salary_value').first().text());
    // Anything unknown is left out, and the comparison below notices the missing amount.
    if ((!isService && !isProduct) || !date || pay === undefined) continue;

    const quantity = Math.max(1, Math.round(parseAmount(cells[header.indexOf('Кільк.')] ?? '') ?? 1));
    rows.push({ date, ...(isService && { service: serviceName($row.find('.service_name').first().text()) }), quantity, pay });
  }

  const total = parseAmount($('.salary-amount-assessment').first().text());
  if (total === undefined) throw new Unreliable('на сторінці немає суми «Нараховано»');
  const sum = rows.reduce((all, row) => all + row.pay, 0);
  if (Math.abs(sum - total) > TOLERANCE) throw new Unreliable('сума рядків не збігається з «Нараховано»');
  return rows;
}

function serviceName(text: string): string {
  const name = cleanText(text);
  const category = CATEGORIES.find(c => name.endsWith(` ${c}`));
  return category ? name.slice(0, -category.length - 1) : name;
}

/** "24.12.2026 13:30:00" or "24 грудень 2026 13:30" -> "2026-12-24" */
function parseDate(text: string): string | undefined {
  const [, day, monthText, year] = text.match(/(\d{1,2})[. ](\d{2}|[а-яіїєґ]+)[. ](\d{4})/i) ?? [];
  const month = Number(monthText) || MONTHS.indexOf(monthText?.toLowerCase()) + 1;
  return month ? `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}` : undefined;
}

/** "87.5", "1234.5" or "12 345.50"; undefined unless there is exactly one number. */
function parseAmount(text: string): number | undefined {
  const numbers = text.match(/-?(?:\d{1,3}(?:\s\d{3})+|\d+)(?:[.,]\d{1,2})?(?!\d)/g);
  return numbers?.length === 1 ? Number(numbers[0].replace(/\s/g, '').replace(',', '.')) : undefined;
}
