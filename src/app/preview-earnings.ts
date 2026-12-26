import { addDays, addMonths, kyivDate, kyivInstant, kyivTime, monthOf, previousMonthStart } from './dates';
import { Earnings, EarningsRow, OldEarnings } from './types';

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

/** How many rows some months have; the others are made up, with more work in summer and in December. */
const ROWS: Record<string, number> = { '2024-05': 21, '2024-11': 4, '2024-08': 61, '2025-02': 0, '2025-12': 104, '2026-08': 105 };
const SEASON = [30, 38, 46, 44, 58, 76, 82, 88, 66, 48, 34, 62];

/** Months before the previous one: uneven, with an empty one, a deduction and a first one that begins in the middle. */
function oldMonths(first: string, end: string, factor: number): OldEarnings {
  const months: OldEarnings['months'] = {};
  for (let start = `${first.slice(0, 4)}-01-01`; start < end; start = `${addMonths(monthOf(start), 1)}-01`) {
    const month = monthOf(start);
    const rows: EarningsRow[] = (months[month] = []);
    if (month < first) continue;
    const count = ROWS[month] ?? SEASON[Number(month.slice(5)) - 1] + dice(month, 24) - 12;
    const from = month === first ? 13 : 0;
    for (let i = 0; i < count; i++) {
      const day = from + dice(`${month} day ${i}`, 28 - from) + 1;
      const { service, pay } = LOTTERY[dice(`${month} service ${i}`, LOTTERY.length)];
      rows.push({ date: `${month}-${String(day).padStart(2, '0')}`, service, quantity: 1, pay: pay * factor });
    }
    if (month === '2025-10') rows.push({ date: `${month}-28`, other: 'Компенсація товарів', quantity: 1, pay: -3234 });
    if (count > 40) rows.push({ date: `${month}-12`, quantity: 1, pay: 187.5 });
  }
  return { months, emptyYear: String(Number(first.slice(0, 4)) - 1) };
}

/** Made-up tips: several today, some on other days. The previous month has some, the one before none. */
export function previewTips(state: string, today: string): { date: string; pay: number }[] {
  if (state === 'tips-start') return [{ date: today, pay: 100 }, { date: addDays(today, -1), pay: 50 }];
  if (!['tips', 'tips-offline', 'tips-no-earnings'].includes(state)) return [];
  const tips = [100, 50, 200].map(pay => ({ date: today, pay }));
  for (let date = addDays(today, -1); date >= previousMonthStart(today); date = addDays(date, -1)) {
    if (!dayRows(date, 0).length) continue;
    const count = dice(`${date} tips`, 4);
    for (let i = 0; i < count; i++) tips.push({ date, pay: [50, 100, 100, 150, 200][dice(`${date} tip ${i}`, 5)] });
  }
  return tips;
}

/** Made-up earnings for a state of the preview, with the moment they are looked at. */
export function previewEarnings(state: string, realNow: Date): { earnings: Earnings & { now: string }; old: OldEarnings } {
  let today = kyivDate(realNow);
  // A month needs some days to look like one.
  if (Number(today.slice(8)) < 12) today = addDays(`${today.slice(0, 7)}-01`, -4);
  const nextMonth = addMonths(monthOf(today), 1);
  if (state === 'earn-first') today = `${nextMonth}-03`;
  if (state === 'tips-start') today = `${nextMonth}-02`;
  if (state === 'earn-start') today = `${nextMonth}-01`;

  const isEvening = state === 'earn-evening' || state === 'earn-free';
  const isDay = state === 'earn-today' || state === 'earn-today-first' || state === 'tips' || state === 'tips-offline';
  const now = kyivInstant(today, isEvening ? '20:40' : isDay ? '17:10' : kyivTime(realNow));

  const lastDay = isEvening ? today : addDays(today, state === 'earn-late' ? -2 : -1);
  const month = today.slice(0, 7);
  const rows: EarningsRow[] = [];
  for (let date = previousMonthStart(today); date <= lastDay; date = addDays(date, 1)) {
    const isThisMonth = date.startsWith(month);
    if (state === 'tips-start' && isThisMonth) continue;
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
  if (isDay) {
    rows.push({ date: today, service: 'Вечірній ТОП', quantity: 1, pay: 460 });
    if (state !== 'earn-today-first') {
      rows.push({ date: today, service: 'Ламінування/фарбування вій/брів паралельно ТОП', quantity: 1, pay: 787.5 });
    }
    if (state === 'earn-today') {
      rows.push({ date: today, quantity: 1, pay: 87.5 });
      rows.push({ date: today, other: 'Компенсація товарів', quantity: 1, pay: -120 });
    }
  }
  // An advance in the middle of the month, as usual.
  const isPaid = lastDay >= `${month}-14` && state !== 'earn-unpaid';
  const earned = rows.filter(row => row.date.startsWith(month)).reduce((sum, row) => sum + row.pay, 0);
  const paid = { 'earn-settled': earned, 'earn-ahead': earned + 500 }[state] ?? 8000;
  const payouts = isPaid ? [{ date: `${month}-14`, pay: paid }] : [];
  const balance = isPaid ? earned - paid : earned;

  const isLong = state === 'earn-long';
  const old = oldMonths(isLong ? '2022-09' : '2024-05', previousMonthStart(today), isLong ? 3 : 1);
  if (state === 'earn-filling') {
    delete old.emptyYear;
    for (const read of Object.keys(old.months)) if (read < '2026') delete old.months[read];
  }
  return { earnings: { now: now.toISOString(), readAt: (isDay ? kyivInstant(today, '16:45') : kyivInstant(lastDay, '20:00')).toISOString(), rows, balance, payouts }, old };
}
