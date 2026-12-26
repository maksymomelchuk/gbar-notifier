import fs from 'fs';
import path from 'path';

export const DATA_DIR = path.join(__dirname, '..', 'data');
/** Written by the notifier, read by gbar-app. */
export const EARNINGS_FILE = path.join(DATA_DIR, 'earnings.json');
/** The months before the two in the file above. */
export const OLD_EARNINGS_FILE = path.join(DATA_DIR, 'earnings-months.json');

/** Returns undefined if the file doesn't exist; throws if it can't be read or parsed. */
export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Replaces the file in one step, so a reader or a crash never sees half of it. */
export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** For files whose loss must not stop the work: a failure is only logged. */
export function tryWriteJson(file: string, value: unknown): boolean {
  try {
    writeJson(file, value);
    return true;
  } catch (error) {
    console.error(`Could not write ${path.basename(file)}:`, errorText(error));
    return false;
  }
}

/** For plain text inside a Telegram message, which is sent as HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
