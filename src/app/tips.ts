/**
 * Her tips, which she types in by hand. They exist nowhere else: GBar can't bring them back.
 * Only the app's process writes the file, and every change is read, checked and written without a pause in between.
 */
import fs from 'fs';
import path from 'path';
import { DATA_DIR, errorText } from '../files';
import { addMonths, kyivDate, lastDayOf, monthOf, previousMonthStart } from './dates';

/** The file as it was before the first change of a day. */
const copyName = (date: string) => `tips-${date}.json`;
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

function parse(text: string): Tip[] {
  let tips: unknown;
  try {
    tips = JSON.parse(text)?.tips;
  } catch {
    // The message of JSON.parse quotes the file, and sums must not get into the log.
    throw new Unreadable('not JSON');
  }
  if (!Array.isArray(tips) || !tips.every(isTip)) throw new Unreadable('not a list of tips');
  return tips;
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
  settle(dir);
}

/** Without this a file that was just renamed can still be the old one after a power cut. */
function settle(dir: string): void {
  const folder = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(folder);
  } finally {
    fs.closeSync(folder);
  }
}

const refused: TipsAnswer = { status: 400, body: { error: 'bad_request' } };
const gone: TipsAnswer = { status: 410, body: { error: 'gone' } };
/** What the phone needs to know of one. */
const shown = ({ id, date, pay }: Tip) => ({ id, date, pay });
const saved = (tip: Tip): TipsAnswer => ({ status: 200, body: { tip: shown(tip) } });
/** Another phone was faster: this one gets what is there now. */
const changed = (tip: Tip): TipsAnswer => ({ status: 409, body: { error: 'changed', tip: shown(tip) } });

export class Tips {
  private file: string;
  /** One message is enough until the file can be read again. */
  private isReported = false;
  /** A write has failed, maybe only at its last step: then the new file is there, but not for certain on the disk. */
  private isUnsettled = false;

  /** The preview has a folder and a clock of its own. */
  constructor(private alert: (text: string) => void, private dir: string = DATA_DIR, private now: () => Date = () => new Date()) {
    this.file = path.join(dir, 'tips.json');
  }

  /** Those of one month, or of this month and the previous one, in the order they were added. */
  read(month: string | null): TipsAnswer {
    if (month !== null && !isDay(`${month}-01`)) return refused;
    const from = month === null ? previousMonthStart(this.today()) : `${month}-01`;
    const to = lastDayOf(month ?? addMonths(monthOf(from), 1));
    return this.answer(() => ({
      status: 200,
      body: { from, to, tips: this.load().tips.filter(tip => !tip.deletedAt && tip.date >= from && tip.date <= to).map(shown) },
    }));
  }

  /** The same id again is the same entry, unless the sum or the day is another one by now. */
  add({ id, date, pay }: Record<string, unknown>): TipsAnswer {
    if (!isId(id) || !this.hasBegun(date) || !isPay(pay)) return refused;
    return this.edit(id, tip => {
      if (!tip) return { id, date, pay, addedAt: this.now().toISOString() };
      if (tip.deletedAt) return gone;
      return tip.date === date && tip.pay === pay ? saved(tip) : changed(tip);
    });
  }

  /** `was` is the sum she saw: if another phone has changed it since, that change stays. Without a `date` the day stays. */
  fix({ id, pay, was, date }: Record<string, unknown>): TipsAnswer {
    if (!isId(id) || !isPay(pay) || !isPay(was) || (date !== undefined && !this.hasBegun(date))) return refused;
    return this.edit(id, tip => {
      if (!tip || tip.deletedAt) return gone;
      const fixed = { ...tip, pay, date: date ?? tip.date };
      if (tip.pay === fixed.pay && tip.date === fixed.date) return saved(tip);
      return tip.pay === was ? fixed : changed(tip);
    });
  }

  delete({ id, was }: Record<string, unknown>): TipsAnswer {
    if (!isId(id) || !isPay(was)) return refused;
    return this.edit(id, tip => {
      if (!tip || tip.deletedAt) return { status: 200, body: {} };
      return tip.pay === was ? { ...tip, deletedAt: this.now().toISOString() } : changed(tip);
    });
  }

  /** Takes a deletion back. */
  restore({ id }: Record<string, unknown>): TipsAnswer {
    if (!isId(id)) return refused;
    return this.edit(id, tip => {
      if (!tip) return gone;
      const { deletedAt, ...kept } = tip;
      return deletedAt ? kept : saved(tip);
    });
  }

  private today(): string {
    return kyivDate(this.now());
  }

  private hasBegun(date: unknown): date is string {
    return isDay(date) && date <= this.today();
  }

  /** Finds the entry, and if `change` returns another one, writes it before anything is answered. */
  private edit(id: string, change: (tip: Tip | undefined) => Tip | TipsAnswer): TipsAnswer {
    return this.answer(() => {
      const { tips, text } = this.load();
      const before = tips.find(tip => tip.id === id);
      const after = change(before);
      if ('status' in after) return after;
      if (text !== undefined) this.keepCopy(text);
      const next = before ? tips.map(tip => (tip === before ? after : tip)) : [...tips, after];
      this.isUnsettled = true;
      writeSafely(this.file, JSON.stringify({ tips: next }, null, 2));
      this.isUnsettled = false;
      return saved(after);
    });
  }

  /** Answers a request, also when the file can't be read or written. */
  private answer(work: () => TipsAnswer): TipsAnswer {
    try {
      return work();
    } catch (error) {
      if (!(error instanceof Unreadable)) {
        console.error('Tips not saved:', errorText(error));
        return { status: 500, body: { error: 'not_saved' } };
      }
      console.error(`tips.json is unreadable and stays as it is: ${error.message}`);
      if (!this.isReported) {
        this.alert('Файл чайових data/tips.json не читається. Застосунок його не змінює, чайові поки не показуються і не зберігаються. ' +
          'Як повернути копію: docs/server.md, «Bring back the tips».');
      }
      this.isReported = true;
      return { status: 503, body: { error: 'tips_unreadable' } };
    }
  }

  /** The tips and the text they came from. No file means no tips yet; anything else that is not a list of tips throws. */
  private load(): { tips: Tip[]; text?: string } {
    let text: string | undefined;
    try {
      text = fs.readFileSync(this.file, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Unreadable(errorText(error));
    }
    const tips = text === undefined ? [] : parse(text);
    // Before anything in it is called saved, also to a repeat of the request that failed.
    if (this.isUnsettled) settle(this.dir);
    this.isUnsettled = false;
    this.isReported = false;
    return { tips, text };
  }

  private keepCopy(text: string): void {
    const copies = path.join(this.dir, 'tips-copies');
    const copy = path.join(copies, copyName(this.today()));
    if (fs.existsSync(copy)) return;
    writeSafely(copy, text);
    const kept = fs.readdirSync(copies).filter(name => COPY_NAME.test(name)).sort();
    for (const old of kept.slice(0, -COPIES_KEPT)) fs.rmSync(path.join(copies, old), { force: true });
  }
}
