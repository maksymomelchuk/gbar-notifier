import { addDays, kyivDate, kyivInstant, kyivTime, previousMonthStart } from './dates';
import { Earnings, EarningsRow } from './types';

// Invented amounts; some of GBar's real names are this long. [name, pay, how often]
const SERVICES: [string, number, number][] = [
  ['Ламінування/фарбування вій/брів паралельно ТОП', 780, 5],
  ['Ламі Сет (ламінування брів + ламінування вій)', 590, 5],
  ['Вечірній ТОП', 460, 4],
  ['Моделювання+фарбування брів ТОП', 240, 9],
  ['Фарбування брів або вій', 190, 8],
  ['Lips Wax Strips', 380, 3],
  ['Нарощування вій, ефект 2D', 640, 2],
  ['Зняття нарощених вій', 120, 1],
];
const LOTTERY = SERVICES.flatMap(([service, pay, often]) => Array.from({ length: often }, () => ({ service, pay })));

/** The same number for the same words, so the made-up month doesn't change between openings. */
function dice(seed: string, sides: number): number {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) % sides;
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

function dayRows(date: string, extra: number): EarningsRow[] {
  // Sundays and Wednesdays are free.
  if (weekday(date) === 0 || weekday(date) === 3) return [];
  const count = Math.max(1, 2 + dice(`${date} count`, 3) + (weekday(date) >= 5 ? 1 : 0) + extra);
  const rows: EarningsRow[] = Array.from({ length: count }, (_, i) => {
    const { service, pay } = LOTTERY[dice(`${date} service ${i}`, LOTTERY.length)];
    return { date, service, quantity: 1, pay: pay + dice(`${date} pay ${i}`, 5) * 10 };
  });
  if (dice(`${date} product`, 4) === 0) rows.push({ date, quantity: 1, pay: 87.5 });
  return rows;
}

/** Made-up earnings for a state of the preview, with the moment they are looked at. */
export function previewEarnings(state: string, realNow: Date): Earnings & { now: string } {
  let today = kyivDate(realNow);
  // A month needs some days to look like one.
  if (Number(today.slice(8)) < 12) today = addDays(`${today.slice(0, 7)}-01`, -4);
  const nextMonth = addDays(`${today.slice(0, 7)}-28`, 5).slice(0, 7);
  if (state === 'earn-first') today = `${nextMonth}-03`;
  if (state === 'earn-start') today = `${nextMonth}-01`;

  const isEvening = state === 'earn-evening' || state === 'earn-free';
  const now = kyivInstant(today, isEvening ? '20:40' : kyivTime(realNow));

  const lastDay = isEvening ? today : addDays(today, state === 'earn-late' ? -2 : -1);
  const month = today.slice(0, 7);
    const rows: EarningsRow[] = [];
  for (let date = previousMonthStart(today); date <= lastDay; date = addDays(date, 1)) {
    const isThisMonth = date.startsWith(month);
    const extra = state === 'earn-best' && isThisMonth ? 3 : state === 'earn-slower' && !isThisMonth ? 1 : 0;
    if (date === today && state === 'earn-free') continue;
    // The evening has to show a day with work, whatever weekday it is.
    const like = date === today && !dayRows(date, extra).length ? addDays(date, -1) : date;
    rows.push(...dayRows(like, extra).map(row => ({ ...row, date })));
  }
  if (state === 'earn-kinds') {
    rows.push({ date: `${month}-03`, other: 'Зарплата за місяць', quantity: 1, pay: 2950 });
    rows.push({ date: lastDay, other: 'Компенсація товарів', quantity: 1, pay: -3234 });
  }
  return { now: now.toISOString(), readAt: kyivInstant(lastDay, '20:00').toISOString(), rows };
}
