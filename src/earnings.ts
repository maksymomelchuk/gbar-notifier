import * as cheerio from 'cheerio';
import { kyivDate, kyivInstant, kyivTime, previousMonthStart } from './app/dates';
import { Earnings, EarningsRow } from './app/types';
import { EARNINGS_FILE, errorText, readJson, writeJson } from './files';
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
/** GBar's words for pay that is neither a service nor a product, and ours. Others are shown as they are. */
const OTHER_LABELS: Record<string, string> = {
  'Зарплата за месяц': 'Зарплата за місяць',
  'Компенсація товарів майстрами': 'Компенсація товарів',
};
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
  private isReading = false;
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
    // A first reading may still be running when the evening begins.
    if (this.isReading || !this.isDue(now)) return;
    this.isReading = true;
    this.attempts++;
    this.triedAt = now.getTime();
    const to = kyivDate(now);
    const from = previousMonthStart(to);
    try {
      const rows = parseSalary(await this.fetchSalary(from, to));
      if (!rows.length && this.saved?.rows.some(row => row.date >= from)) {
        throw new Error('all earnings are gone at once');
      }
      const earnings = { readAt: now.toISOString(), rows };
      writeJson(this.file, earnings);
      this.saved = earnings;
      this.alerted = false;
      console.log('Earnings updated');
    } catch (error) {
      console.error(`Could not read the earnings (attempt ${this.attempts} of ${MAX_ATTEMPTS}):`, errorText(error));
      if (error instanceof Unreliable && !this.alerted) this.alerted = await this.alert(error.message);
    } finally {
      this.isReading = false;
    }
  }
}

/** Everything GBar counts as her pay, deductions included; throws if it doesn't add up to GBar's own total. */
export function parseSalary(html: string): EarningsRow[] {
  const $ = cheerio.load(html);
  const table = $('table.table-stripped').toArray().map(el => $(el)).find($table => $table.find('.salary_value').length);
  const header = table ? cellTexts($, table.find('tr').first()) : [];
  const rows: EarningsRow[] = [];

  for (const el of table?.find('tr').toArray() ?? []) {
    const $row = $(el);
    // Money paid out to her, not earned.
    if ($row.hasClass('worker-balance-salary-paid')) continue;

    const cells = cellTexts($, $row);
    const date = parseDate(cells[header.indexOf('Дата')] ?? '');
    const pay = parseAmount($row.find('.salary_value').first().text());
    // The comparison below notices the missing amount.
    if (!date || pay === undefined) continue;

    const quantity = Math.max(1, Math.round(parseAmount(cells[header.indexOf('Кільк.')] ?? '') ?? 1));
    rows.push({ date, ...kindOf($, $row, header.indexOf('Назва')), quantity, pay });
  }

  const total = parseAmount($('.salary-amount-assessment').first().text());
  if (total === undefined) throw new Unreliable('на сторінці немає суми «Нараховано»');
  const sum = rows.reduce((all, row) => all + row.pay, 0);
  if (Math.abs(sum - total) > TOLERANCE) throw new Unreliable('сума рядків не збігається з «Нараховано»');
  return rows;
}

function kindOf($: cheerio.CheerioAPI, $row: ReturnType<cheerio.CheerioAPI>, nameColumn: number): Pick<EarningsRow, 'service' | 'other'> {
  const $service = $row.find('.service_name').first();
  if (!$row.attr('class')?.trim() && $service.length) return { service: serviceName($service.text()) };
  // Only the first line of the cell: details of the payment follow.
  const label = $row.find('td').eq(nameColumn).contents().toArray().map(node => cleanText($(node).text())).find(Boolean) ?? 'Інше';
  return label === PRODUCT_LABEL ? {} : { other: OTHER_LABELS[label] ?? label };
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
