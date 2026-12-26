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

/** What GET /api/schedule answers. */
export interface ScheduleAnswer extends Schedule {
  /** Whether there is anything to open from the ₴ button. */
  hasEarnings: boolean;
}

/** One row of the "Зарплата" page, without the client: the screen has no use for the name. */
export interface EarningsRow {
  /** Kyiv calendar date, "2026-01-31" */
  date: string;
  /** A row has a service, or a name for something else; a percent from a product sold has neither. */
  service?: string;
  other?: string;
  quantity: number;
  /** Her pay in hryvnias, not the price for the client. Below zero if it was taken from her. */
  pay: number;
}

export interface Earnings {
  /** When GBar was last read successfully (ISO instant). */
  readAt: string;
  /** This month and the previous one, in any order. */
  rows: EarningsRow[];
}
