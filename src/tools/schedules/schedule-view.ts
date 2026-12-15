// ----------------------------
// SCHEDULE VIEW: what the schedule tools return for a schedule
// ----------------------------

import type { RuleEntity } from '@actual-app/core/types/models';
import type { APIScheduleEntity, RecurConfig } from '../../actual-schedule-api.js';
import { getUpcomingDates } from '../../actual-schedule-api.js';
import type { NamedEntity, ReferenceData } from './resolve-references.js';

/** A recurrence in the same shape the tools take as input. */
export interface RecurrenceView {
  frequency: RecurConfig['frequency'];
  interval: number;
  start: string;
  monthDays?: number[];
  /** Weekday patterns set in the app (e.g. second Tuesday); the tools cannot set these. */
  weekdayPatterns?: Array<{ weekday: string; nth: number }>;
  endDate?: string;
  endAfterOccurrences?: number;
  weekend?: 'before' | 'after';
}

/** A schedule as the tools report it. */
export interface ScheduleView {
  id: string | null;
  name: string | null;
  account: { id: string; name: string | null } | null;
  payee: { id: string; name: string | null } | null;
  category: { id: string; name: string | null } | null;
  amount?: number;
  amountRange?: { min: number; max: number };
  amountOp: APIScheduleEntity['amountOp'];
  date?: string;
  recurrence?: RecurrenceView;
  nextDate: string | null;
  completed: boolean;
  postsTransaction: boolean;
  upcoming?: string[];
}

/**
 * Converts Actual's RecurConfig to the tools' recurrence shape.
 */
export function fromRecurConfig(config: RecurConfig): RecurrenceView {
  const view: RecurrenceView = { frequency: config.frequency, interval: config.interval ?? 1, start: config.start };
  const patterns = config.patterns ?? [];
  const days = patterns.filter((p) => p.type === 'day').map((p) => p.value);
  const weekdays = patterns.filter((p) => p.type !== 'day').map((p) => ({ weekday: p.type, nth: p.value }));
  if (days.length > 0) view.monthDays = days;
  if (weekdays.length > 0) view.weekdayPatterns = weekdays;
  if (config.endMode === 'on_date' && config.endDate) view.endDate = config.endDate;
  if (config.endMode === 'after_n_occurrences' && config.endOccurrences) {
    view.endAfterOccurrences = config.endOccurrences;
  }
  if (config.skipWeekend) view.weekend = config.weekendSolveMode ?? 'after';
  return view;
}

/**
 * Returns the category ID a schedule's rule sets, if any.
 */
export function categoryIdFromRule(rule: RuleEntity | undefined): string | null {
  const action = rule?.actions.find((a) => a.op === 'set' && a.field === 'category');
  return action && typeof action.value === 'string' ? action.value : null;
}

/**
 * Pairs an ID with its name from a list (name null when the ID is unknown).
 */
function named(id: string | null | undefined, items: NamedEntity[]): { id: string; name: string | null } | null {
  if (!id || id === 'null') {
    return null;
  }
  return { id, name: items.find((item) => item.id === id)?.name ?? null };
}

/**
 * Builds the tool view of a schedule.
 *
 * @param schedule - The schedule from the API (or the one a dry run would create)
 * @param categoryId - Category the schedule's rule sets, or null
 * @param refs - Accounts, payees and categories, for names
 */
export function toScheduleView(
  schedule: Partial<APIScheduleEntity> & Pick<APIScheduleEntity, 'amountOp' | 'date'>,
  categoryId: string | null,
  refs: ReferenceData
): ScheduleView {
  const view: ScheduleView = {
    id: schedule.id ?? null,
    name: schedule.name ?? null,
    account: named(schedule.account, refs.accounts),
    payee: named(schedule.payee, refs.payees),
    category: named(categoryId, refs.categories),
    amountOp: schedule.amountOp,
    nextDate: schedule.next_date ?? null,
    completed: schedule.completed === true,
    postsTransaction: schedule.posts_transaction === true,
  };
  const amount = schedule.amount;
  if (amount !== null && typeof amount === 'object') {
    view.amountRange = { min: amount.num1, max: amount.num2 };
  } else if (typeof amount === 'number') {
    view.amount = amount;
  }
  if (typeof schedule.date === 'string') {
    view.date = schedule.date;
  } else if (schedule.date) {
    view.recurrence = fromRecurConfig(schedule.date);
  }
  return view;
}

/**
 * Today's date in the server's local time zone, YYYY-MM-DD, as Actual counts days.
 */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Options for {@link upcomingDates}. */
export interface UpcomingDatesOptions {
  /** Whether the schedule is completed (then there are no upcoming dates). */
  completed?: boolean;
  /** The next date Actual stored for the schedule, if it exists already. */
  nextDate?: string | null;
  /** Today, YYYY-MM-DD (injectable for tests). */
  today?: string;
}

/**
 * Lists a schedule's next dates from today: the date itself for a one-off schedule that has not
 * passed, the next `count` occurrences for a repeating one, and nothing for a completed one.
 *
 * @param date - The schedule's date or recurrence
 * @param count - How many dates at most
 * @param options - Completed flag, stored next date and today
 */
export async function upcomingDates(
  date: APIScheduleEntity['date'],
  count: number,
  { completed = false, nextDate = null, today = localToday() }: UpcomingDatesOptions = {}
): Promise<string[]> {
  if (completed || count <= 0) {
    return [];
  }
  if (typeof date === 'string') {
    return date >= today ? [date] : [];
  }
  // Reason: Actual's handler takes raw occurrences from today and only then moves weekend dates.
  // A date moved back ("before") can land before today, so fetch two extra and drop past ones.
  // A date moved forward ("after") from the last two days is missed; the schedule's stored next
  // date, which Actual computed earlier, still holds it, so add it back.
  const fetched = await getUpcomingDates(date, count + 2);
  const candidates = nextDate && nextDate >= today ? [nextDate, ...fetched] : fetched;
  return [...new Set(candidates.filter((d) => d >= today))].sort().slice(0, count);
}

/**
 * The next date Actual will store for a schedule date: the date itself for a one-off schedule,
 * the first upcoming occurrence for a repeating one.
 *
 * @param date - The schedule's date or recurrence
 * @param today - Today, YYYY-MM-DD (injectable for tests)
 */
export async function previewNextDate(
  date: APIScheduleEntity['date'],
  today: string = localToday()
): Promise<string | null> {
  if (typeof date === 'string') {
    return date;
  }
  return (await upcomingDates(date, 1, { today }))[0] ?? null;
}
