// What the earnings screen says, worked out from the rows GBar gives. No drawing here.
import { kyiv, utc, daysBetween, dayAndMonth, capital, plural } from './kit.js';

const MONTHS = [
  'січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень',
];
/** The reading that closes the day, together with the evening summary. The others come after her visits. */
const READ_AT = '20:00';
/** The last of the evening's attempts is over by then. */
const LATE_AFTER = '21:15';
/** Everything she sold, as one entry among the services. */
const PRODUCTS = 'Продаж товарів';
/** Hryvnias. So little is left over when a month is settled. */
const SETTLED = 10;
/** With fewer days than this a comparison of two months says nothing. */
const COMPARE_FROM_DAY = 7;

export const addDays = (date, n) => new Date(utc(date).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const monthOf = date => date.slice(0, 7);
const yearOf = date => date.slice(0, 4);
const dayOf = date => Number(date.slice(8));
const daysIn = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
export const monthBefore = month => monthOf(addDays(`${month}-01`, -1));
const monthAfter = month => monthOf(addDays(`${month}-01`, 31));
const genitive = month => dayAndMonth(`${month}-01`).split(' ')[1];
export const mondayOf = date => addDays(date, -((utc(date).getUTCDay() + 6) % 7));

export const monthName = month => MONTHS[Number(month.slice(5)) - 1];
export const fullMonth = month => `${monthName(month)} ${yearOf(month)}`;
const grouped = digits => digits.replace(/\B(?=(\d{3})+$)/g, '\u00a0');
/** 18420 → "18 420 ₴", -950 → "−950 ₴", with spaces that don't break the line. */
export const money = n => `${Math.round(n) < 0 ? '−' : ''}${grouped(String(Math.abs(Math.round(n))))}\u00a0₴`;
/** As exact as GBar, so that the lines of a day add up: 87.5 → "87,50 ₴". */
export const exactMoney = n => {
  const [whole, kopecks] = Math.abs(n).toFixed(2).split('.');
  return `${n < 0 ? '−' : ''}${grouped(whole)}${kopecks === '00' ? '' : `,${kopecks}`}\u00a0₴`;
};
export const servicesLabel = n => plural(n, 'послуга', 'послуги', 'послуг');
export const times = n => plural(n, 'раз', 'рази', 'разів');

const nameOf = ({ service, other }) => service ?? other ?? PRODUCTS;

function sum(rows) {
  let pay = 0;
  let count = 0;
  for (const row of rows) {
    pay += row.pay;
    if (row.service) count += row.quantity;
  }
  return { pay, count, isEmpty: !rows.length };
}

/** Whether the rows of this month come with the first answer; those of an older one are asked for when it is opened. */
export const isRecent = (earnings, month) => month >= monthBefore(monthOf(kyiv(new Date(earnings.readAt)).date));

/** `earnings` is what the server sends, with the rows of `month` ("2026-12") among the others. A month nobody knows means this one. */
export function figures(earnings, now, month) {
  const { date: today, time } = kyiv(now);
  const thisMonth = monthOf(today);
  const { since } = earnings;
  const read = kyiv(new Date(earnings.readAt));
  const { rows } = earnings;
  // A reading before the evening knows only the day before as a whole, and what has already come of its own day.
  const wholeDay = read.time >= READ_AT ? read.date : addDays(read.date, -1);
  const lastDay = rows.some(row => row.date === read.date) ? read.date : wholeDay;
  const between = (from, to) => sum(rows.filter(row => row.date >= from && row.date <= to));
  const rowsOf = wanted => rows.filter(row => monthOf(row.date) === wanted);

  const lastRead = monthOf(read.date);
  const months = new Map((earnings.months ?? []).map(m => [m.month, m]));
  for (const recent of [monthBefore(lastRead), lastRead]) months.set(recent, { month: recent, ...sum(rowsOf(recent)) });
  if (!months.has(thisMonth)) months.set(thisMonth, { month: thisMonth, ...sum([]) });
  if (!months.has(month)) month = thisMonth;
  const isThisMonth = month === thisMonth;
  const years = yearsOf(months, thisMonth, wholeDay);
  const ifShown = wanted => (years.some(({ places }) => places.some(m => m.month === wanted && m.isShown)) ? wanted : undefined);

  const days = Array.from({ length: daysIn(month) }, (_, i) => {
    const date = addDays(`${month}-01`, i);
    const { isEmpty, ...of } = between(date, date);
    // In the order of GBar.
    const lines = rows.filter(row => row.date === date).map(row => ({ name: nameOf(row), pay: row.pay }));
    return { date, day: i + 1, lines, ...of, kind: date > lastDay || date < since ? 'unknown' : !isEmpty ? 'worked' : date === today ? 'empty' : 'free' };
  });
  const known = days.filter(d => d.date <= lastDay && !(d.date < since));
  const best = known.reduce((top, d) => (d.pay > 0 && d.pay >= (top?.pay ?? 0) ? d : top), undefined);
  const inMonth = rowsOf(month);

  const byName = new Map();
  for (const row of inMonth) {
    const { other, pay, quantity } = row;
    const name = nameOf(row);
    const entry = byName.get(name) ?? { name, pay: 0, quantity: 0, isCounted: !other };
    byName.set(name, { ...entry, pay: entry.pay + pay, quantity: entry.quantity + quantity });
  }
  const sources = [...byName.values()].sort((a, b) => b.pay - a.pay);

  const monday = mondayOf(lastDay);
  const weeksAgo = daysBetween(monday, mondayOf(today)) / 7;

  const before = ifShown(monthBefore(month));

  return {
    // On the 1st it belongs to the month before; if that one can't be opened, her tips of yesterday are shown here.
    alsoTipsOf: isThisMonth && !before ? addDays(today, -1) : undefined,
    today, since, month, isThisMonth, before, after: ifShown(monthAfter(month)), lastDay, wholeDay, days, best,
    sources: sources.filter(s => s.pay >= 0),
    deductions: sources.filter(s => s.pay < 0),
    total: sum(inMonth),
    span: spanLabel(month, known, isThisMonth) + (yearOf(month) === yearOf(thisMonth) ? '' : ` ${yearOf(month)}`),
    years,
    // Until GBar was read back to her first day, and while a month in between is missing.
    isAllRead: Boolean(since) && years.every(y => y.isWhole),
    status: `Станом на ${dayWord(read.date, today)}, ${read.time}`,
    // What to say about today, while its amounts are still to come.
    todayComes: lastDay === today ? undefined : time < READ_AT ? 'незабаром після закриття візиту в GBar' : 'скоро',
    nextTry: time < READ_AT ? `сьогодні о\u00a0${READ_AT}` : time < LATE_AFTER ? 'скоро' : `завтра о\u00a0${READ_AT}`,
    daysLate: Math.max(0, daysBetween(wholeDay, time >= LATE_AFTER ? today : addDays(today, -1))),
    recent: { label: capital(dayWord(lastDay, today)), isToday: lastDay === today, ...between(lastDay, lastDay) },
    week: { label: ['Цього тижня', 'Минулого тижня'][weeksAgo] ?? `Тиждень до ${dayAndMonth(lastDay)}`, ...between(monday, lastDay) },
    balance: isThisMonth ? balanceOf(earnings, month) : undefined,
    ahead: isThisMonth ? ahead(between, month, wholeDay, wholeDay < lastDay) : undefined,
    previousTotal: sum(rowsOf(monthBefore(month))),
  };
}

/** The same view for the time when there is nothing of GBar to show: enough for her tips. */
export function withoutFigures(now) {
  const { date: today } = kyiv(now);
  return {
    today, month: monthOf(today), isThisMonth: true, days: [], years: [], status: '', total: sum([]),
    // On the 1st it belongs to the month before, which can't be opened without the sums.
    alsoTipsOf: addDays(today, -1),
  };
}

function spanLabel(month, known, isThisMonth) {
  if (!isThisMonth && known.length === daysIn(month)) return monthName(month);
  const first = known[0]?.day ?? 1;
  if (known.length < 2) return `${first} ${genitive(month)}`;
  return `${first}–${known.at(-1).day} ${genitive(month)}`;
}

/**
 * Newest first, with twelve places in each. A place is shown if the month was read, but the empty ones
 * before her first pay are not. A total and a best month only make sense if no month of the year is missing.
 */
function yearsOf(months, thisMonth, lastDay) {
  const first = [...months.values()].filter(m => !m.isEmpty).map(m => m.month).sort()[0] ?? thisMonth;
  const years = [];
  for (let year = Number(yearOf(thisMonth)); year >= Number(yearOf(first)); year--) {
    const places = Array.from({ length: 12 }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, '0')}`;
      const isThis = month === thisMonth;
      return { month, isThis, ...months.get(month), isShown: months.has(month) && (month >= first || isThis) };
    });
    // After a long pause the last month that was read lacks its end.
    const isWhole = places.every(m => m.month >= thisMonth || (months.has(m.month) && `${m.month}-${daysIn(m.month)}` <= lastDay));
    const worked = places.filter(m => m.isShown && !m.isEmpty);
    years.push({
      year: String(year), places, isWhole,
      pay: isWhole && worked.length ? worked.reduce((all, m) => all + m.pay, 0) : undefined,
      best: isWhole && worked.length > 1 ? worked.reduce((top, m) => (m.pay > (top?.pay ?? 0) ? m : top), undefined) : undefined,
    });
  }
  return years;
}

/** What is still to be paid, as GBar says. Nothing at all if GBar's figure could not be read. */
function balanceOf({ balance, payouts = [] }, month) {
  if (!Number.isFinite(balance)) return;
  const paid = payouts.filter(p => monthOf(p.date) === month);
  const days = [...new Set(paid.map(p => dayOf(p.date)))].sort((a, b) => a - b);
  return {
    kind: Math.abs(balance) <= SETTLED ? 'settled' : balance > 0 ? 'left' : 'ahead',
    pay: Math.abs(balance),
    paid: days.length > 0 ? { pay: sum(paid).pay, when: `${days.join(', ').replace(/, (\d+)$/, ' і $1')} ${genitive(month)}`.replaceAll(' ', '\u00a0') } : undefined,
  };
}

/** Only good news: a slower month is not mentioned here, its numbers are one tap away anyway. */
function ahead(between, month, lastDay, isLaterShown) {
  if (monthOf(lastDay) !== month || dayOf(lastDay) < COMPARE_FROM_DAY) return;
  const before = monthBefore(month);
  const sameDay = Math.min(dayOf(lastDay), daysIn(before));
  const then = between(`${before}-01`, `${before}-${String(sameDay).padStart(2, '0')}`);
  const more = between(`${month}-01`, lastDay).pay - then.pay;
  if (then.pay <= 0 || more < then.pay * 0.01) return;
  const whole = sameDay === daysIn(before);
  return {
    more,
    // The total above already has something of the next day, which is not compared until it is over.
    days: isLaterShown ? `${dayOf(lastDay) > 1 ? '1–' : ''}${dayOf(lastDay)} ${genitive(month)}` : undefined,
    than: whole ? `ніж за весь ${monthName(before)}` : `ніж за ці ж дні ${genitive(before)}`,
  };
}

/** "сьогодні", "вчора" or "5 грудня" */
export function dayWord(date, today) {
  return ['сьогодні', 'вчора'][daysBetween(date, today)] ?? dayAndMonth(date);
}
