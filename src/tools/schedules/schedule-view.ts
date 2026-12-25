// ----------------------------
// SCHEDULE VIEW: what the schedule tools return for a schedule
// ----------------------------

import type { RuleEntity } from '@actual-app/core/types/models';
import type { APIScheduleEntity, RecurConfig } from '../../actual-schedule-api.js';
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
  /** Absent when a schedule was saved but could not be read back. */
  nextDate?: string | null;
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
