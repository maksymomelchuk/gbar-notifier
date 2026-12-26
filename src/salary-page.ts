// What GBar's "Зарплата" page says, as rows of the app.
import * as cheerio from 'cheerio';
import { Earnings, EarningsRow } from './app/types';
import { cellTexts, cleanText } from './scraper';

/** Hryvnias; the sum of many rounded amounts may be off by a little. */
const TOLERANCE = 1;

/** GBar puts the category right after the name, with only a space between them. */
const CATEGORIES = ['Макіяж', 'Брови та вії', 'Дитячий макіяж', 'Додаткові матеріали', 'Пакети', 'Пакети послуг'];
/** The class of a row with money paid out to her. */
const PAYOUT = 'worker-balance-salary-paid';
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
export class Unreliable extends Error {}

/** Everything GBar counts as her pay, deductions included; throws if it doesn't add up to GBar's own total. */
export function parseSalary(html: string): EarningsRow[] {
  const $ = cheerio.load(html);
  const rows: EarningsRow[] = [];
  for (const { $row, cells, header, date, pay } of paidRows($)) {
    // Money paid out to her, not earned.
    if ($row.hasClass(PAYOUT)) continue;

    const quantity = Math.max(1, Math.round(parseAmount(cells[header.indexOf('Кільк.')] ?? '') ?? 1));
    rows.push({ date, ...kindOf($, $row, header.indexOf('Назва')), quantity, pay });
  }

  const total = parseAmount($('.salary-amount-assessment').first().text());
  if (total === undefined) throw new Unreliable('на сторінці немає суми «Нараховано»');
  if (!addsUp(rows, total)) throw new Unreliable('сума рядків не збігається з «Нараховано»');
  return rows;
}

/**
 * What GBar still owes her at the end of these dates, whatever the first of them is, and what it paid her
 * in between. Never calculated here: what can't be read, or doesn't add up, is left out.
 */
export function parseBalance(html: string): Pick<Earnings, 'balance' | 'payouts'> {
  const $ = cheerio.load(html);
  const text = cleanText($('.salary-amount-saldo .salary-common-value').first().text());
  // Nothing on the page confirms this figure, so it is taken only in the one form that is known.
  const balance = /^-?\d+(\.\d{1,2})?$/.test(text) ? Number(text) : undefined;
  const payouts = paidRows($).filter(({ $row }) => $row.hasClass(PAYOUT)).map(({ date, pay }) => ({ date, pay }));
  const total = parseAmount($('.salary-amount-paid').first().text());
  return { balance, payouts: total !== undefined && addsUp(payouts, total) ? payouts : undefined };
}

const addsUp = (rows: { pay: number }[], total: number) => Math.abs(rows.reduce((sum, row) => sum + row.pay, 0) - total) <= TOLERANCE;

/** The rows with a date and an amount. A row without them is noticed when the sum is compared. */
function paidRows($: cheerio.CheerioAPI) {
  const table = $('table.table-stripped').toArray().map(el => $(el)).find($table => $table.find('.salary_value').length);
  const header = table ? cellTexts($, table.find('tr').first()) : [];
  return (table?.find('tr').toArray() ?? []).flatMap(el => {
    const $row = $(el);
    const cells = cellTexts($, $row);
    const date = parseDate(cells[header.indexOf('Дата')] ?? '');
    const pay = parseAmount($row.find('.salary_value').first().text());
    return date && pay !== undefined ? [{ $row, cells, header, date, pay }] : [];
  });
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
