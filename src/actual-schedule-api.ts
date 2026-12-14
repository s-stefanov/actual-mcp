// ----------------------------
// ACTUAL API: SCHEDULES
// ----------------------------
// Reason: kept apart from actual-api.ts so that file stays under the 500-line limit.

import * as api from '@actual-app/api';
import type { APIScheduleEntity } from '@actual-app/core/server/api-models';
import type { RecurConfig, RuleActionEntity, RuleEntity } from '@actual-app/core/types/models';
import { getActualConnection } from './integrations/actual/connection.js';

export type { APIScheduleEntity, RecurConfig };

/** Fields of a new schedule, as the public API takes them. */
export type NewSchedule = Omit<APIScheduleEntity, 'id' | 'rule' | 'next_date' | 'completed'>;

/** Changes applied to a schedule after it is created or updated. */
export interface ScheduleExtras {
  /** Category ID to set through the schedule's rule; null removes it; undefined leaves it alone. */
  categoryId?: string | null;
  /** Existing transactions to link to the schedule. */
  linkTransactionIds?: string[];
}

/** A transaction as needed to validate and report a schedule link. */
export interface LinkableTransaction {
  id: string;
  account: string;
  date: string;
  amount: number;
  payee: string | null;
  schedule: string | null;
}

/**
 * Returns every schedule, including completed ones.
 */
export function getSchedules(): Promise<APIScheduleEntity[]> {
  return getActualConnection().run(() => api.getSchedules());
}

/**
 * Returns the rules that back schedules, keyed by rule ID.
 */
export function getScheduleRules(): Promise<Map<string, RuleEntity>> {
  return getActualConnection().run(async () => {
    const rules = await api.getRules();
    return new Map(
      rules
        .filter((rule) => rule.actions.some((action) => action.op === 'link-schedule'))
        .map((rule) => [rule.id, rule])
    );
  });
}

/**
 * Reads transactions by ID (split children included), for linking checks.
 */
export function getTransactionsByIds(ids: string[]): Promise<LinkableTransaction[]> {
  if (ids.length === 0) {
    return Promise.resolve([]);
  }
  return getActualConnection().run(async (actualLib) => {
    const result = (await api.aqlQuery(
      actualLib
        .q('transactions')
        .filter({ id: { $oneof: ids } })
        .select(['id', 'account', 'date', 'amount', 'payee', 'schedule'])
        .options({ splits: 'all' })
    )) as { data: LinkableTransaction[] };
    return result.data ?? [];
  });
}

/**
 * Lists the next occurrences of a recurring schedule date, starting today.
 *
 * Reason: @actual-app/api 26.10.0 has no public call for this (26.12.0 adds getScheduleDates),
 * so it goes through the same internal handler the app's recurrence picker uses.
 *
 * @param config - The schedule's recurrence
 * @param count - How many dates to return
 * @returns Dates in YYYY-MM-DD format
 */
export function getUpcomingDates(config: RecurConfig, count: number): Promise<string[]> {
  return getActualConnection().run(
    async (actualLib) => (await actualLib.send('schedule/get-upcoming-dates', { config, count })) as string[]
  );
}

/**
 * Sets or removes the "set category" action on a schedule's rule, keeping its other actions.
 */
async function applyCategory(scheduleId: string, categoryId: string | null): Promise<void> {
  const schedule = (await api.getSchedules()).find((s) => s.id === scheduleId);
  const rule = schedule?.rule ? (await api.getRules()).find((r) => r.id === schedule.rule) : undefined;
  if (!rule) {
    throw new Error(`Schedule ${scheduleId} has no rule to hold a category`);
  }
  const actions: RuleActionEntity[] = rule.actions.filter(
    (action) => !(action.op === 'set' && action.field === 'category')
  );
  if (categoryId !== null) {
    actions.push({ op: 'set', field: 'category', value: categoryId } as RuleActionEntity);
  }
  await api.updateRule({ ...rule, actions });
}

/**
 * Applies the category and transaction links that the public schedule API does not cover.
 */
async function applyExtras(scheduleId: string, extras: ScheduleExtras): Promise<void> {
  if (extras.categoryId !== undefined) {
    await applyCategory(scheduleId, extras.categoryId);
  }
  for (const transactionId of extras.linkTransactionIds ?? []) {
    await api.updateTransaction(transactionId, { schedule: scheduleId });
  }
}

/**
 * Creates a schedule, then sets its category and links transactions, as one queued operation.
 *
 * Reason: if setting the category or linking fails, the half-made schedule is deleted again,
 * so a failed call leaves the budget as it was.
 *
 * @returns The new schedule's ID
 */
export function createSchedule(schedule: NewSchedule, extras: ScheduleExtras = {}): Promise<string> {
  return getActualConnection().run(async () => {
    const id = await api.createSchedule(schedule as Omit<APIScheduleEntity, 'id'>);
    try {
      await applyExtras(id, extras);
    } catch (err) {
      await rollbackCreate(id, extras.linkTransactionIds ?? []);
      throw err;
    }
    return id;
  });
}

/**
 * Undoes a partly applied create: unlinks transactions and deletes the schedule.
 */
async function rollbackCreate(id: string, linkedIds: string[]): Promise<void> {
  try {
    for (const transactionId of linkedIds) {
      await api.updateTransaction(transactionId, { schedule: null } as never);
    }
    await api.deleteSchedule(id);
  } catch (rollbackErr) {
    console.error(`Rolling back schedule ${id} failed:`, rollbackErr);
  }
}

/**
 * Updates a schedule's fields, then its category and transaction links, as one queued operation.
 *
 * @param id - Schedule ID
 * @param fields - Public API fields to change (may be empty)
 * @param extras - Category and transaction links to apply
 */
export function updateSchedule(id: string, fields: Partial<NewSchedule>, extras: ScheduleExtras = {}): Promise<void> {
  return getActualConnection().run(async () => {
    if (Object.keys(fields).length > 0) {
      await api.updateSchedule(id, fields);
    }
    await applyExtras(id, extras);
  });
}

/**
 * Deletes a schedule and its rule.
 */
export function deleteSchedule(id: string): Promise<void> {
  return getActualConnection().run(() => api.deleteSchedule(id));
}
