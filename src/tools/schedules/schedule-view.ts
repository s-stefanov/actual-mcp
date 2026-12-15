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
  // A date moved back ("before") can land before today, so past ones are dropped. A date moved
  // forward ("after") from the last two days is missed; the schedule's stored next date, which
  // Actual computed earlier, still holds it, so it is added back. Moves can also merge dates
  // (Saturday, Sunday and Monday all become Monday), so fetch more until enough are left.
  let fetchCount = count + 2;
  for (;;) {
    const fetched = await getUpcomingDates(date, fetchCount);
    const candidates = nextDate && nextDate >= today ? [nextDate, ...fetched] : fetched;
    const dates = [...new Set(candidates.filter((d) => d >= today))].sort();
    const exhausted = fetched.length < fetchCount;
    if (dates.length >= count || exhausted || fetchCount >= MAX_FETCH) {
      return dates.slice(0, count);
    }
    fetchCount = Math.min(fetchCount * 2, MAX_FETCH);
  }
}

/** Upper bound on raw occurrences fetched for one upcoming-dates call. */
const MAX_FETCH = 500;

/**
 * The next date Actual stores when a schedule's date is set: the date itself for a one-off schedule;
 * for a repeating one, the first occurrence from today after the weekend move (which, like
 * Actual's getNextDate, may land just before today).
 *
 * @param date - The schedule's date or recurrence
 * @returns The date, or null when the recurrence has no occurrence left (Actual then falls back
 *   to the last occurrence, which the handler cannot list)
 */
export async function previewNextDate(date: APIScheduleEntity['date']): Promise<string | null> {
  if (typeof date === 'string') {
    return date;
  }
  return (await getUpcomingDates(date, 1))[0] ?? null;
}

/**
 * Compares two condition values the way Actual does: deep equality, ignoring key order.
 *
 * @returns Whether both values are the same
 */
export function sameConditionValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left == null || right == null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameConditionValue(value, right[index]))
    );
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key, index) =>
          key === rightKeys[index] &&
          sameConditionValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
      )
    );
  }
  return false;
}
