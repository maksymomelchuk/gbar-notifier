import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { DATA_DIR } from './files';
import { cellTexts, cleanText } from './scraper';

const DONE_FILE = path.join(DATA_DIR, 'structure-check-done');

/** Letters become x and digits become 9, so no client data can leave the server. */
function mask(text: string): string {
  return cleanText(text).replace(/[\p{L}\p{M}]/gu, 'x').replace(/\p{N}/gu, '9');
}

/** What the GBar list page looks like. Undefined until some day has a booking to look at. */
function describePages(pages: Map<string, string>): string | undefined {
  let sample: string[] | undefined;
  const withoutTable: string[] = [];

  for (const html of pages.values()) {
    const $ = cheerio.load(html);
    if (!html.includes('</table>')) {
      $('script, style').remove();
      withoutTable.push(mask($('body').text()).slice(0, 200));
      continue;
    }
    const row = $('table tbody tr').toArray().find(tr => $(tr).find('td').length >= 3 && $(tr).find('a').length);
    if (!row || sample) continue;
    const titles = cellTexts($, $(row).closest('table').find('thead tr').last());
    sample = $(row).find('td').toArray().map((cell, i) =>
      `${i + 1}. ${titles[i]?.slice(0, 40) || '(без назви)'}: ${mask($(cell).text()).slice(0, 60)}`);
    if (titles.length !== sample.length) sample.push(`Назв колонок: ${titles.length}`);
  }

  if (!sample) return undefined;
  return [
    'Перевірка сторінки GBar (одноразово, дані приховано)',
    ...sample,
    `Днів без таблиці: ${withoutTable.length} з ${pages.size}`,
    ...withoutTable.slice(0, 1),
  ].join('\n');
}

let done = fs.existsSync(DONE_FILE);

/** Reports the page structure once per server, not once per start. */
export async function runStructureCheck(
  pages: Map<string, string>,
  send: (text: string) => Promise<void>
): Promise<void> {
  if (done) return;
  const report = describePages(pages);
  if (!report) return;

  done = true;
  // Marked before sending: if this fails, the report must not go out at every start.
  fs.writeFileSync(DONE_FILE, '');
  try {
    await send(report);
  } catch (error) {
    fs.rmSync(DONE_FILE, { force: true });
    done = false;
    throw error;
  }
}
