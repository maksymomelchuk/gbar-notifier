// What the earnings screen says, worked out from the rows GBar gives. No drawing here.
import { kyiv, utc, daysBetween, dayAndMonth, plural } from './kit.js';

const MONTHS = [
  'січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень',
];
/** GBar is read once a day, together with the evening summary. */
const READ_AT = '20:00';
/** The reading and its retries may take a while before a missing answer is worth a word. */
const LATE_AFTER = '20:30';
/** With fewer days than this a comparison of two months says nothing. */
const COMPARE_FROM_DAY = 7;

const addDays = (date, n) => new Date(utc(date).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const monthOf = date => date.slice(0, 7);
const dayOf = date => Number(date.slice(8));
const daysIn = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const monthBefore = month => monthOf(addDays(`${month}-01`, -1));
const genitive = month => dayAndMonth(`${month}-01`).split(' ')[1];
const mondayOf = date => addDays(date, -((utc(date).getUTCDay() + 6) % 7));

export const monthName = month => MONTHS[Number(month.slice(5)) - 1];
/** 18420 → "18 420 ₴", with spaces that don't break the line. */
export const money = n => `${String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0₴`;
export const servicesLabel = n => plural(n, 'послуга', 'послуги', 'послуг');
export const times = n => plural(n, 'раз', 'рази', 'разів');

function sum(rows) {
  let pay = 0;
  let count = 0;
  for (const row of rows) {
    pay += row.pay;
    count += row.quantity;
  }
  return { pay, count };
}

/** `earnings` is { readAt, rows }; `month` is "2026-12", this month if left out. */
export function figures(earnings, now, month) {
  const { date: today, time } = kyiv(now);
  const thisMonth = monthOf(today);
  month ??= thisMonth;
  const isThisMonth = month === thisMonth;
  if (!earnings.readAt) return { today, month, isThisMonth, neverRead: true, isTodayRead: false };

  const read = kyiv(new Date(earnings.readAt));
  // A reading before the evening knows only the day before as a whole.
  const lastDay = read.time >= READ_AT ? read.date : addDays(read.date, -1);
  const rows = earnings.rows.filter(row => row.date <= lastDay);
  const between = (from, to) => sum(rows.filter(row => row.date >= from && row.date <= to));

  const days = Array.from({ length: daysIn(month) }, (_, i) => {
    const date = addDays(`${month}-01`, i);
    const { pay, count } = between(date, date);
    const kind = date > lastDay ? (date <= today ? 'waiting' : 'future') : count ? 'worked' : 'free';
    return { date, day: i + 1, pay, count, kind };
  });
  const known = days.filter(d => d.date <= lastDay);
  const best = known.reduce((top, d) => (d.count && d.pay >= (top?.pay ?? 0) ? d : top), undefined);
  const inMonth = rows.filter(row => monthOf(row.date) === month);

  const byName = new Map();
  for (const row of inMonth) byName.set(row.service, [...(byName.get(row.service) ?? []), row]);
  const services = [...byName].map(([name, list]) => ({ name, ...sum(list) })).sort((a, b) => b.pay - a.pay);

  const monday = mondayOf(lastDay);
  const weeksAgo = daysBetween(monday, mondayOf(today)) / 7;

  return {
    today, month, isThisMonth, lastDay, days, best, services,
    total: sum(inMonth),
    span: spanLabel(month, known, isThisMonth),
    status: `Станом на ${dayWord(read.date, today)}, ${read.time}`,
    isTodayRead: lastDay === today,
    daysLate: Math.max(0, daysBetween(lastDay, time >= LATE_AFTER ? today : addDays(today, -1))),
    recent: { label: capitalWord(dayWord(lastDay, today)), ...between(lastDay, lastDay) },
    week: { label: ['Цього тижня', 'Минулого тижня'][weeksAgo] ?? `Тиждень до ${dayAndMonth(lastDay)}`, ...between(monday, lastDay) },
    ahead: isThisMonth ? ahead(between, month, lastDay) : undefined,
    otherMonth: isThisMonth ? monthBefore(month) : thisMonth,
    otherTotal: sum(rows.filter(row => monthOf(row.date) === (isThisMonth ? monthBefore(month) : thisMonth))),
  };
}

function spanLabel(month, known, isThisMonth) {
  if (!isThisMonth && known.length === daysIn(month)) return monthName(month);
  if (known.length < 2) return `1 ${genitive(month)}`;
  return `1–${known.length} ${genitive(month)}`;
}

/** Only good news: a slower month is not mentioned here, its numbers are one tap away anyway. */
function ahead(between, month, lastDay) {
  if (monthOf(lastDay) !== month || dayOf(lastDay) < COMPARE_FROM_DAY) return;
  const before = monthBefore(month);
  const sameDay = Math.min(dayOf(lastDay), daysIn(before));
  const then = between(`${before}-01`, `${before}-${String(sameDay).padStart(2, '0')}`);
  const more = between(`${month}-01`, lastDay).pay - then.pay;
  if (!then.pay || more < then.pay * 0.01) return;
  const whole = sameDay === daysIn(before);
  return { more, than: whole ? `ніж за весь ${monthName(before)}` : `ніж за ці ж дні ${genitive(before)}` };
}

function dayWord(date, today) {
  return ['сьогодні', 'вчора'][daysBetween(date, today)] ?? dayAndMonth(date);
}
const capitalWord = text => text[0].toUpperCase() + text.slice(1);
