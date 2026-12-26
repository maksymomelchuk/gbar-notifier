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
    /** Every change has its own, so a booking that changes twice has two different ones. */
    seq: number;
    was?: { date: string; start: string };
  };
}

export interface ScheduleDay {
  /** Kyiv calendar date, "2026-01-31" */
  date: string;
  bookings: ScheduleBooking[];
}

export interface LastCheck {
  /** When these days were last read successfully (ISO instant). The oldest of them decides. */
  at: string;
  /** Not read again by then: a check that should have happened didn't. */
  lateAt: string;
}

export interface Schedule {
  /** When the day that was read longest ago was read (ISO instant). */
  updatedAt: string;
  /** Today and tomorrow are read more often than the other days. Missing if none of these days was read yet. */
  checks: { near?: LastCheck; others?: LastCheck };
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
  /** GBar's own "Залишок": everything ever earned minus everything ever paid out. Below zero if she was paid ahead. */
  balance?: number;
  /** What was paid out to her in these two months. It is never part of what she earned. */
  payouts?: { date: string; pay: number }[];
}

export interface OldEarnings {
  /** The rows of each month that was read as a whole, by "2026-01". None in a month: read, and there was no pay. */
  months: Record<string, EarningsRow[]>;
  /** The last year before she was paid for the first time, once it is known. */
  emptyYear?: string;
}

/** What GET /api/earnings answers. */
export interface EarningsAnswer extends Earnings {
  /** The older months that have been read, in order. */
  months: { month: string; pay: number; isEmpty: boolean }[];
  /** The first day with pay. Missing until GBar was read back to it. */
  since?: string;
}
