import axios, { AxiosInstance } from 'axios';
import * as cheerio from 'cheerio';
import { addDays, kyivDate } from './app/dates';
import { errorText } from './files';
import { Booking, BookingsByDate, ScraperConfig, ConnectionTestResult } from './types';

/** Today and the days after it. */
export function upcomingDates(daysAhead: number, now: Date = new Date()): string[] {
  return Array.from({ length: daysAhead + 1 }, (_, i) => addDays(kyivDate(now), i));
}

/** In the <title> of the bookings page, with or without a table on it. */
const BOOKINGS_TITLE = 'Записи до мене';
const CONNECTION_LIMIT_MS = 20_000;
const DETAILS_LIMIT_MS = 10_000;
const SALARY_LIMIT_MS = 30_000;

export default class GBarScraper {
  private baseUrl: string;
  private cookieString: string;
  private client: AxiosInstance;
  /** The pages of the current check, for the one-time structure check. */
  readonly pages = new Map<string, string>();

  constructor(config: ScraperConfig) {
    this.baseUrl = config.baseUrl || 'https://pro.gbar.com.ua';
    this.cookieString = config.cookieString;

    this.client = axios.create({
      baseURL: this.baseUrl,
      headers: {
        'Cookie': this.cookieString,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
      },
      timeout: 15000,
      maxRedirects: 5,
    });
  }

  async fetchBookingsForDate(date: string): Promise<Booking[]> {
    try {
      const response = await this.client.get(`/issue/master?date=${date}`);

      if (response.data.includes('/login') || response.data.includes('Увійти') || response.request?.path?.includes('login')) {
        throw new Error('SESSION_EXPIRED: Cookie is no longer valid. Please update GBAR_COOKIE_STRING in .env');
      }

      const html = String(response.data);
      this.pages.set(date, html);
      const problem = pageProblem(html);
      if (problem) throw new Error(problem);

      // A day without bookings may come as a page without a table: zero rows, zero bookings.
      return this.parseBookings(html, date);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('SESSION_EXPIRED')) throw error;
      console.error(`Error fetching bookings for ${date}:`, error instanceof Error ? error.message : error);
      throw error;
    }
  }

  parseBookings(html: string, date: string): Booking[] {
    const $ = cheerio.load(html);
    const bookings: Booking[] = [];

    $('table tbody tr').each((_, row) => {
      const $row = $(row);
      const cells = $row.find('td');

      if (cells.length < 3) return;

      const idLink = $row.find('a').first();
      const id = idLink.text().trim();

      if (!id || isNaN(Number(id))) return;

      const dateTimeCell = $(cells[1]);
      const cellText = dateTimeCell.text().replace(/\s+/g, ' ').trim();
      const isoDate = cellText.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      const dateText = isoDate ?? dateTimeCell.contents().first().text().replace(/\s+/g, ' ').trim();
      const timeText = cellText.replace(dateText, '').trim();

      const clientName = $(cells[2]).text().trim();

      if (id && clientName) {
        bookings.push({
          id,
          date: dateText || date,
          time: timeText,
          client: clientName,
          rawDate: date,
          isFinished: $row.hasClass('visit-completed') || undefined,
        });
      }
    });

    return bookings;
  }

  /**
   * The names of the services of one booking, from what GBar loads when its number is tapped.
   * That page also has buttons that change the booking: nothing but this GET may be used.
   */
  async fetchServices(bookingId: string): Promise<string[]> {
    return parseServices(await this.fetchPart(`/issue/details/${encodeURIComponent(bookingId)}`, DETAILS_LIMIT_MS));
  }

  /** The table of the "Зарплата" page for these dates, both included. */
  async fetchSalary(from: string, to: string): Promise<string> {
    const query = new URLSearchParams({ date: to, worker_salary_date_start: from, worker_salary_date_end: to });
    return this.fetchPart(`/worker-schedule-salary?${query}`, SALARY_LIMIT_MS);
  }

  /** A part of a page, as GBar's own scripts load it. */
  private async fetchPart(url: string, limitMs: number): Promise<string> {
    const { data } = await this.client.get(url, {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      // An expired session redirects to the login page. The next poll deals with that.
      maxRedirects: 0,
      timeout: limitMs,
      signal: AbortSignal.timeout(limitMs),
    });
    if (data?.success !== true || typeof data.data !== 'string') throw new Error('unexpected answer');
    return data.data;
  }

  /** Null for a day that could not be read. Throws if that is every one of them. */
  async fetchDays(dates: string[]): Promise<BookingsByDate> {
    const allBookings: BookingsByDate = {};
    let lastError = '';

    for (const [i, dateStr] of dates.entries()) {
      try {
        const bookings = await this.fetchBookingsForDate(dateStr);
        allBookings[dateStr] = bookings;

        if (i < dates.length - 1) {
          await new Promise(r => setTimeout(r, 500));
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('SESSION_EXPIRED')) throw error;
        console.error(`Failed to fetch ${dateStr}, skipping...`);
        lastError = errorText(error);
        allBookings[dateStr] = null;
      }
    }

    if (Object.values(allBookings).every(bookings => bookings === null)) {
      throw new Error(`Не вдалося прочитати жодного дня. ${lastError}`);
    }

    return allBookings;
  }

  updateCookies(newCookieString: string): void {
    this.cookieString = newCookieString;
    this.client.defaults.headers['Cookie'] = newCookieString;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const today = kyivDate();
      const response = await this.client.get(`/issue/master?date=${today}`, { signal: AbortSignal.timeout(CONNECTION_LIMIT_MS) });

      if (response.data.includes('/login') || response.data.includes('Увійти')) {
        return { success: false, error: 'Session expired - need new cookies' };
      }

      const $ = cheerio.load(response.data);
      const bodyClass = $('body').attr('class') || '';

      return {
        success: true,
        message: `Connected successfully. Page title: ${$('title').text()}`,
        bodyClass,
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

/**
 * Why a page can't be trusted, if it can't. Reading an error page or a cut-off page as "no
 * bookings" would announce every booking of that day as cancelled.
 */
function pageProblem(html: string): string | undefined {
  const title = cleanText(cheerio.load(html)('title').first().text());
  if (!title.replace(/\s/g, '').includes(BOOKINGS_TITLE.replace(/\s/g, ''))) {
    return `Заголовок сторінки «${title.slice(0, 80)}», а має бути «${BOOKINGS_TITLE}». ` +
      'Відкрий список записів у GBar: якщо він працює, GBar змінив заголовок, і треба виправити BOOKINGS_TITLE у src/scraper.ts.';
  }
  if (!/<\/html\s*>/i.test(html) || (/<table\b/i.test(html) && !/<\/table\s*>/i.test(html))) {
    return 'Сторінка записів прийшла не повністю.';
  }
  return undefined;
}

/** Rows are "ID | Назва | Кількість | хв"; the last one has no ID and holds the total time. */
function parseServices(html: string): string[] {
  const $ = cheerio.load(html);
  const [header, ...rows] = $('table.table-master-issue').first().find('tr').toArray()
    .map(row => cellTexts($, $(row)));
  const id = header?.indexOf('ID') ?? -1;
  const name = header?.indexOf('Назва') ?? -1;
  if (id < 0 || name < 0) throw new Error('the table of services looks different');
  return rows.filter(cells => /^\d+$/.test(cells[id]) && cells[name]).map(cells => cells[name]);
}

export function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function cellTexts($: cheerio.CheerioAPI, $row: ReturnType<cheerio.CheerioAPI>): string[] {
  return $row.find('th, td').toArray().map(cell => cleanText($(cell).text()));
}
