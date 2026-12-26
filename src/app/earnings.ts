import { errorText, OLD_EARNINGS_FILE, readJson } from '../files';
import { Earnings, EarningsAnswer, OldEarnings } from './types';

/** A broken file only means that the old months are read again; the last two are in another one. */
export function loadOldEarnings(file: string = OLD_EARNINGS_FILE): OldEarnings {
  try {
    return readJson<OldEarnings>(file) ?? { months: {} };
  } catch (error) {
    console.error('File of old earnings is unreadable:', errorText(error));
    return { months: {} };
  }
}

/** What the screen needs at once: the rows of the last two months, and only the totals of the older ones. */
export function earningsAnswer(earnings: Earnings, old: OldEarnings): EarningsAnswer {
  const months = Object.keys(old.months).sort().map(month => {
    const rows = old.months[month];
    return { month, pay: rows.reduce((sum, row) => sum + row.pay, 0), isEmpty: !rows.length };
  });
  const dates = [...Object.values(old.months).flat(), ...earnings.rows].map(row => row.date).sort();
  return { ...earnings, months, since: old.emptyYear ? dates[0] : undefined };
}
