/**
 * Her tips, which she types in by hand. They exist nowhere else: GBar can't bring them back.
 * Only the app's process writes the file, and every change is read, checked and written without a pause in between.
 */
import fs from 'fs';
import path from 'path';
import { DATA_DIR, errorText } from '../files';
import { addMonths, kyivDate, lastDayOf, monthOf, previousMonthStart } from './dates';

const TIPS_FILE = path.join(DATA_DIR, 'tips.json');
/** The file as it was before the first change of a day: tips-2026-12-25.json */
const COPIES_DIR = path.join(DATA_DIR, 'tips-copies');
const COPY_NAME = /^tips-\d{4}-\d{2}-\d{2}\.json$/;
const COPIES_KEPT = 30;
const MOST = 99_999;

interface Tip {
  /** Made on the phone, so that a repeated request is recognised. */
  id: string;
  /** Kyiv calendar date, "2026-01-31" */
  date: string;
  /** Whole hryvnias. */
  pay: number;
  addedAt: string;
  /** Kept in the file: it can be undone, and a late repeat of the request that added it changes nothing. */
  deletedAt?: string;
}

export interface TipsAnswer {
  status: number;
  body: Record<string, unknown>;
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{8,64}$/.test(value);
const isPay = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MOST;

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

function isTip(value: unknown): value is Tip {
  const { id, date, pay, addedAt, deletedAt } = (value ?? {}) as Partial<Tip>;
  return isId(id) && isDay(date) && isPay(pay) && typeof addedAt === 'string' && ['undefined', 'string'].includes(typeof deletedAt);
}

class Unreadable extends Error {}

/** The tips and the file they came from. No file means no tips yet; anything else that is not a list of tips throws. */
function load(): { tips: Tip[]; text?: string } {
  let text: string;
  try {
    text = fs.readFileSync(TIPS_FILE, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { tips: [] };
    throw new Unreadable(errorText(error));
  }
  let tips: unknown;
  try {
    tips = JSON.parse(text)?.tips;
  } catch {
    // The message of JSON.parse quotes the file, and sums must not get into the log.
    throw new Unreadable('not JSON');
  }
  if (!Array.isArray(tips) || !tips.every(isTip)) throw new Unreadable('not a list of tips');
  return { tips, text };
}

/** Returns only when the file is on the disk. A crash at any moment leaves the old file or the new one, never a part. */
function writeSafely(file: string, text: string): void {
  const dir = path.dirname(file);
  const temporary = `${file}.tmp`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // One left behind by a crash.
  fs.rmSync(temporary, { force: true });
  fs.writeFileSync(temporary, text, { mode: 0o600, flush: true });
  fs.renameSync(temporary, file);
  const folder = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(folder);
  } finally {
    fs.closeSync(folder);
  }
}

function keepCopy(text: string): void {
  const copy = path.join(COPIES_DIR, `tips-${kyivDate()}.json`);
  if (fs.existsSync(copy)) return;
  writeSafely(copy, text);
  const copies = fs.readdirSync(COPIES_DIR).filter(name => COPY_NAME.test(name)).sort();
  for (const old of copies.slice(0, -COPIES_KEPT)) fs.rmSync(path.join(COPIES_DIR, old), { force: true });
}

const refused: TipsAnswer = { status: 400, body: { error: 'bad_request' } };
const gone: TipsAnswer = { status: 410, body: { error: 'gone' } };
/** What the phone needs to know of one. */
const shown = ({ id, date, pay }: Tip) => ({ id, date, pay });
const saved = (tip: Tip): TipsAnswer => ({ status: 200, body: { tip: shown(tip) } });
/** Another phone was faster: this one gets what is there now. */
const changed = (tip: Tip): TipsAnswer => ({ status: 409, body: { error: 'changed', tip: shown(tip) } });

/** Answers a request, also when the file can't be read or written. */
function answer(work: () => TipsAnswer): TipsAnswer {
  try {
    return work();
  } catch (error) {
    if (error instanceof Unreadable) {
      console.error(`tips.json is unreadable and stays as it is (${error.message}). See "Bring back the tips" in docs/server.md`);
      return { status: 503, body: { error: 'tips_unreadable' } };
    }
    console.error('Tips not saved:', errorText(error));
    return { status: 500, body: { error: 'not_saved' } };
  }
}

/** Finds the entry, and if `change` returns another one, writes it before anything is answered. */
function edit(id: string, change: (tip: Tip | undefined) => Tip | TipsAnswer): TipsAnswer {
  return answer(() => {
    const { tips, text } = load();
    const before = tips.find(tip => tip.id === id);
    const after = change(before);
    if ('status' in after) return after;
    if (text !== undefined) keepCopy(text);
    const next = before ? tips.map(tip => (tip === before ? after : tip)) : [...tips, after];
    writeSafely(TIPS_FILE, JSON.stringify({ tips: next }, null, 2));
    return saved(after);
  });
}

/** Those of one month, or of this month and the previous one, in the order they were added. */
export function readTips(month: string | null): TipsAnswer {
  if (month !== null && !isDay(`${month}-01`)) return refused;
  const from = month === null ? previousMonthStart(kyivDate()) : `${month}-01`;
  const to = lastDayOf(month ?? addMonths(monthOf(from), 1));
  return answer(() => ({
    status: 200,
    body: { from, to, tips: load().tips.filter(tip => !tip.deletedAt && tip.date >= from && tip.date <= to).map(shown) },
  }));
}

/** The same id again is the same entry, unless the sum or the day is another one by now. */
export function addTip({ id, date, pay }: Record<string, unknown>): TipsAnswer {
  if (!isId(id) || !isDay(date) || date > kyivDate() || !isPay(pay)) return refused;
  return edit(id, tip => {
    if (!tip) return { id, date, pay, addedAt: new Date().toISOString() };
    if (tip.deletedAt) return gone;
    return tip.date === date && tip.pay === pay ? saved(tip) : changed(tip);
  });
}

/** `was` is the sum she saw: if another phone has changed it since, that change stays. */
export function fixTip({ id, pay, was }: Record<string, unknown>): TipsAnswer {
  if (!isId(id) || !isPay(pay) || !isPay(was)) return refused;
  return edit(id, tip => {
    if (!tip || tip.deletedAt) return gone;
    if (tip.pay === pay) return saved(tip);
    return tip.pay === was ? { ...tip, pay } : changed(tip);
  });
}

export function deleteTip({ id, was }: Record<string, unknown>): TipsAnswer {
  if (!isId(id) || !isPay(was)) return refused;
  return edit(id, tip => {
    if (!tip || tip.deletedAt) return { status: 200, body: {} };
    return tip.pay === was ? { ...tip, deletedAt: new Date().toISOString() } : changed(tip);
  });
}

/** Takes a deletion back. */
export function restoreTip({ id }: Record<string, unknown>): TipsAnswer {
  if (!isId(id)) return refused;
  return edit(id, tip => {
    if (!tip) return gone;
    const { deletedAt, ...kept } = tip;
    return deletedAt ? kept : saved(tip);
  });
}
