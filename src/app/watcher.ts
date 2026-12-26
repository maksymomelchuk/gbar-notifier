import fs from 'fs';
import { errorText, readJson } from '../files';
import { isNight, SUMMARY_AT } from '../check-times';
import { SCHEDULE_FILE, ScheduleFile } from '../schedule-file';
import { kyivDate, kyivInstant, kyivTime } from './dates';
import { changesMessage, Message, summaryMessage } from './messages';
import { buildSchedule } from './schedule';
import { AppState } from './state';
import { Schedule } from './types';

/** Follows data/schedule.json and decides when the phones get a notification. */
export class Watcher {
  private file?: ScheduleFile;
  private modifiedAt = 0;

  constructor(
    private state: AppState,
    private notify: (message: Message) => void
  ) {
    this.load();
    // Changes from before the app was installed are not news.
    if (state.data.lastChange === undefined) {
      state.data.lastChange = Math.max(0, ...(this.file?.changes ?? []).map(change => change.seq));
      state.save();
    }
  }

  schedule(): Schedule | undefined {
    this.load();
    return this.file && buildSchedule(this.file);
  }

  tick(): void {
    // Nothing is found at night; this is for what was found just before, while the app was not running.
    if (isNight(new Date())) return;
    this.load();
    this.announceChanges();
    this.sendSummary();
  }

  private load(): void {
    try {
      const { mtimeMs } = fs.statSync(SCHEDULE_FILE);
      if (mtimeMs === this.modifiedAt) return;
      this.file = readJson<ScheduleFile>(SCHEDULE_FILE) ?? this.file;
      this.modifiedAt = mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('Schedule file is unreadable:', errorText(error));
      }
    }
  }

  private announceChanges(): void {
    const { data } = this.state;
    const changes = this.file?.changes.filter(change => change.seq > data.lastChange!) ?? [];
    if (!changes.length) return;

    // Saved before sending: a crash must not turn into the same notification over and over.
    data.lastChange = Math.max(...changes.map(change => change.seq));
    this.state.save();

    const today = kyivDate();
    const upcoming = changes.filter(change => change.date >= today);
    if (upcoming.length) this.notify(changesMessage(upcoming));
  }

  private sendSummary(): void {
    const { data } = this.state;
    const now = new Date();
    const today = kyivDate(now);
    const time = kyivTime(now);
    if (time < SUMMARY_AT || time >= '22:00' || data.lastSummary === today) return;

    // The notifier reads GBar at 20:00 too. Give it a moment, so the summary is up to date.
    const schedule = this.schedule();
    const readAt = schedule?.checks.near?.at;
    const fresh = readAt && new Date(readAt) >= kyivInstant(today, SUMMARY_AT);
    if (!fresh && time < '20:02') return;

    data.lastSummary = today;
    this.state.save();
    this.notify(summaryMessage(schedule, now));
  }
}
