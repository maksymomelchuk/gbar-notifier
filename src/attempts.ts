import { errorText } from './files';
import { Unreliable } from './salary-page';

const MAX_ATTEMPTS = 3;
// A little under half an hour, so that the check at the half hour is not a moment too early.
const RETRY_AFTER_MS = 29 * 60 * 1000;

/** Tells Maksym, and answers whether that worked. */
export type Alert = (text: string) => Promise<boolean>;

interface Reading {
  /** For the log. */
  what: string;
  /** For the alert: what is wrong, and what the app shows meanwhile. */
  problem: string;
  meanwhile: string;
}

/** Three attempts in a period, half an hour apart, and one alert until it works again. */
export class Attempts {
  private count = 0;
  private triedAt = 0;
  private period = '';
  private alerted = false;

  constructor(private alert: Alert) {}

  /** A new period, such as the next day, starts from zero. */
  mayTry(period: string, now: Date): boolean {
    if (period !== this.period) {
      this.period = period;
      this.count = 0;
      this.triedAt = 0;
    }
    return this.count < MAX_ATTEMPTS && now.getTime() - this.triedAt >= RETRY_AFTER_MS;
  }

  /** It works again, so the next failure is worth an alert. */
  worked(): void {
    this.alerted = false;
  }

  /** Never throws. */
  async run(now: Date, { what, problem, meanwhile }: Reading, read: () => Promise<void>): Promise<void> {
    this.count++;
    this.triedAt = now.getTime();
    try {
      await read();
      this.worked();
    } catch (error) {
      console.error(`Could not read ${what} (attempt ${this.count} of ${MAX_ATTEMPTS}):`, errorText(error));
      if (error instanceof Unreliable && !this.alerted) this.alerted = await this.alert(`${problem}: ${error.message}. ${meanwhile}`);
    }
  }
}
