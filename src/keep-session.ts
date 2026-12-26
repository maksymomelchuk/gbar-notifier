import { kyivDate, kyivTime } from './app/dates';
import { KEEP_SESSION_AGAIN_AFTER_MIN, KEEP_SESSION_AT } from './check-times';

const MAX_ATTEMPTS = 2;
// A minute less, so that the tick at the half hour is not a moment too early.
const RETRY_AFTER_MS = (KEEP_SESSION_AGAIN_AFTER_MIN - 1) * 60 * 1000;

/** One request a night, so that GBar doesn't forget the session before the morning. */
export class KeepSession {
  private night = '';
  private attempts = 0;
  private triedAt = 0;

  /** `readPage` never throws and never logs in; it answers whether the session still works. */
  constructor(private readPage: () => Promise<boolean>) {}

  /** For every tick at night. It asks for "from 3:00 on", because in March the clocks skip that hour. */
  async tick(now: Date = new Date()): Promise<void> {
    if (kyivTime(now) < KEEP_SESSION_AT) return;
    const night = kyivDate(now);
    if (night !== this.night) {
      this.night = night;
      this.attempts = 0;
      this.triedAt = 0;
    }
    if (this.attempts >= MAX_ATTEMPTS || now.getTime() - this.triedAt < RETRY_AFTER_MS) return;
    this.attempts++;
    this.triedAt = now.getTime();
    if (await this.readPage()) this.attempts = MAX_ATTEMPTS;
  }

  /** The start of the program has just read a page. */
  wasRead(now: Date = new Date()): void {
    if (kyivTime(now) < KEEP_SESSION_AT) return;
    this.night = kyivDate(now);
    this.attempts = MAX_ATTEMPTS;
  }
}
