export type ChangeKind = 'new' | 'changed' | 'cancelled';

export interface ScheduleBooking {
  id: string;
  /** "10:00" */
  start: string;
  /** Not every GBar row is known to carry an end time. */
  end?: string;
  client: string;
  /** One or more, joined with commas. Missing until the notifier has read it. */
  service?: string;
  /** Recent change, kept on the booking for a day. Cancelled bookings stay listed that long. */
  change?: {
    kind: ChangeKind;
    was?: { date: string; start: string };
  };
}

export interface ScheduleDay {
  /** Kyiv calendar date, "2026-01-31" */
  date: string;
  bookings: ScheduleBooking[];
}

export interface Schedule {
  /** When GBar was last read successfully (ISO instant). */
  updatedAt: string;
  /** Today and the next 7 days, in order. */
  days: ScheduleDay[];
}

/** One service from the "Зарплата" page. The client's name stays on the server: the screen has no use for it. */
export interface EarningsRow {
  /** Kyiv calendar date, "2026-01-31" */
  date: string;
  service: string;
  quantity: number;
  /** Her pay in hryvnias, not the price for the client. */
  pay: number;
}

export interface Earnings {
  /** When GBar was last read successfully (ISO instant); missing before the first reading. */
  readAt?: string;
  /** This month and the previous one, in any order. */
  rows: EarningsRow[];
}
