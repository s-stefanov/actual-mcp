// ----------------------------
// ACTUAL API: SCHEDULES
// ----------------------------
// Reason: kept apart from actual-api.ts so that file stays under the 500-line limit.

import * as api from '@actual-app/api';
import type { APIScheduleEntity } from '@actual-app/core/server/api-models';
import type { RecurConfig, RuleActionEntity, RuleEntity } from '@actual-app/core/types/models';
import { getActualConnection } from './integrations/actual/connection.js';
import { errorMessage } from './utils/response.js';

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
  /** For a transfer, the other side's transaction ID and the schedule that side is linked to. */
  transfer_id?: string | null;
  transfer_schedule?: string | null;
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

/** The handle the connection passes to queued operations. */
type ActualLib = Awaited<ReturnType<typeof api.init>>;

/**
 * Reads transactions by ID with raw calls, for use inside a queued operation.
 *
 * Reason: Actual copies a transaction's schedule to the other side of a transfer, so that side's
 * schedule is read too; the link checks use it to avoid replacing a link there.
 */
async function queryTransactions(actualLib: ActualLib, ids: string[]): Promise<LinkableTransaction[]> {
  if (ids.length === 0) {
    return [];
  }
  const read = async (wanted: string[]): Promise<LinkableTransaction[]> => {
    const result = (await api.aqlQuery(
      actualLib
        .q('transactions')
        .filter({ id: { $oneof: wanted } })
        .select(['id', 'account', 'date', 'amount', 'payee', 'schedule', 'transfer_id'])
        .options({ splits: 'all' })
    )) as { data: LinkableTransaction[] };
    return result.data ?? [];
  };
  const transactions = await read(ids);
  const transferIds = transactions.flatMap((t) => (t.transfer_id ? [t.transfer_id] : []));
  if (transferIds.length === 0) {
    return transactions;
  }
  const otherSides = new Map((await read(transferIds)).map((t) => [t.id, t.schedule]));
  return transactions.map((t) =>
    t.transfer_id ? { ...t, transfer_schedule: otherSides.get(t.transfer_id) ?? null } : t
  );
}

/**
 * Reads transactions by ID (split children included), for linking checks.
 */
export function getTransactionsByIds(ids: string[]): Promise<LinkableTransaction[]> {
  if (ids.length === 0) {
    return Promise.resolve([]);
  }
  return getActualConnection().run((actualLib) => queryTransactions(actualLib, ids));
}

/**
 * Says why transactions cannot be linked to a schedule: missing, or linked to another schedule.
 *
 * @param ids - Transaction IDs to link
 * @param transactions - Those transactions as read from the budget
 * @param scheduleId - The schedule they will be linked to (null for a schedule not created yet)
 * @returns An error message, or null when every transaction can be linked
 */
export function findLinkProblem(
  ids: string[],
  transactions: LinkableTransaction[],
  scheduleId: string | null
): string | null {
  const found = new Set(transactions.map((t) => t.id));
  const missing = [...new Set(ids)].filter((id) => !found.has(id));
  if (missing.length > 0) {
    return `No transaction with ID ${missing.join(', ')}`;
  }
  const linkedElsewhere = transactions.filter((t) => t.schedule && t.schedule !== scheduleId);
  if (linkedElsewhere.length > 0) {
    const list = linkedElsewhere.map((t) => `${t.id} (schedule ${t.schedule})`).join(', ');
    return `Already linked to another schedule: ${list}. Unlink it in Actual first.`;
  }
  const otherSideLinked = transactions.filter((t) => t.transfer_schedule && t.transfer_schedule !== scheduleId);
  if (otherSideLinked.length > 0) {
    const list = otherSideLinked.map((t) => `${t.id} (other side ${t.transfer_id}, schedule ${t.transfer_schedule})`);
    return `The other side of a transfer is already linked to another schedule: ${list.join(', ')}. Unlink it in Actual first.`;
  }
  return null;
}

/**
 * Checks the links again inside the queued write.
 *
 * Reason: the tool checks links before queuing the write, so two calls could both see a transaction
 * as free. Checking again here, where writes run one at a time, stops the second from taking it over.
 */
async function assertLinkable(actualLib: ActualLib, ids: string[], scheduleId: string | null): Promise<void> {
  const problem = findLinkProblem(ids, await queryTransactions(actualLib, ids), scheduleId);
  if (problem) {
    throw new Error(problem);
  }
}

/**
 * Sets (or clears, with null) the schedule of each transaction, and confirms the write.
 *
 * Reason: the app's own "transaction-update" handler awaits the write, so a failure reaches the
 * caller; reading the rows back confirms the change was saved.
 */
async function setTransactionSchedule(actualLib: ActualLib, ids: string[], scheduleId: string | null): Promise<void> {
  for (const id of ids) {
    await actualLib.send('transaction-update', { id, schedule: scheduleId } as never);
  }
  const notSaved = (await queryTransactions(actualLib, ids)).filter((t) => t.schedule !== scheduleId);
  if (notSaved.length > 0) {
    throw new Error(`Could not ${scheduleId ? 'link' : 'unlink'} transaction ${notSaved.map((t) => t.id).join(', ')}`);
  }
}

/**
 * Lists the next dates of a schedule from today, after any weekend move.
 *
 * @param date - The schedule's date or recurrence
 * @param count - How many dates at most
 * @returns Dates in YYYY-MM-DD format
 */
export function getUpcomingDates(date: APIScheduleEntity['date'], count: number): Promise<string[]> {
  return getActualConnection().run(() => api.getScheduleDates(date, { count }));
}

/**
 * Works out the next date Actual will store when a schedule's date is set.
 *
 * Reason: this is not always the first upcoming date. Actual takes the first occurrence from today
 * and then moves it off the weekend, so it can land just before today; getScheduleDates leaves that
 * one out, the app's recurrence picker handler does not. When a recurrence has ended, Actual stores
 * its last date.
 *
 * @param date - The schedule's date or recurrence
 * @returns The date in YYYY-MM-DD format, or null when the recurrence has no dates at all
 */
export function getNextScheduleDate(date: APIScheduleEntity['date']): Promise<string | null> {
  if (typeof date === 'string') {
    return Promise.resolve(date);
  }
  return getActualConnection().run(async (actualLib) => {
    const picker = (await actualLib.send('schedule/get-upcoming-dates', { config: date, count: 1 })) as string[];
    const upcoming = await api.getScheduleDates(date, { count: 1 });
    const [next] = [...picker, ...upcoming].sort();
    if (next) {
      return next;
    }
    // Nothing is left, so the recurrence has an end and listing all its dates is bounded.
    return (await api.getScheduleDates(date, { start: '1900-01-01' })).at(-1) ?? null;
  });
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
async function applyExtras(actualLib: ActualLib, scheduleId: string, extras: ScheduleExtras): Promise<void> {
  if (extras.categoryId !== undefined) {
    await applyCategory(scheduleId, extras.categoryId);
  }
  await setTransactionSchedule(actualLib, extras.linkTransactionIds ?? [], scheduleId);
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
  return getActualConnection().run(async (actualLib) => {
    const linkIds = extras.linkTransactionIds ?? [];
    await assertLinkable(actualLib, linkIds, null);
    const id = await api.createSchedule(schedule as Omit<APIScheduleEntity, 'id'>);
    try {
      await applyExtras(actualLib, id, extras);
    } catch (err) {
      const leftovers = await rollbackCreate(actualLib, id, linkIds);
      const message = errorMessage(err);
      throw leftovers.length > 0
        ? new Error(`${message}. Undoing the create was incomplete: ${leftovers.join('; ')}`)
        : err;
    }
    return id;
  });
}

/**
 * Undoes a partly applied create: unlinks transactions and deletes the schedule.
 *
 * Reason: each step is tried even if an earlier one fails, so a failed unlink does not leave
 * the schedule behind.
 *
 * @returns What could not be undone (empty when the rollback worked)
 */
async function rollbackCreate(actualLib: ActualLib, id: string, linkedIds: string[]): Promise<string[]> {
  const leftovers: string[] = [];
  for (const transactionId of linkedIds) {
    try {
      await setTransactionSchedule(actualLib, [transactionId], null);
    } catch (unlinkErr) {
      console.error(`Unlinking transaction ${transactionId} from schedule ${id} failed:`, unlinkErr);
      leftovers.push(`transaction ${transactionId} may still be linked to schedule ${id}`);
    }
  }
  try {
    await api.deleteSchedule(id);
  } catch (deleteErr) {
    console.error(`Deleting schedule ${id} during rollback failed:`, deleteErr);
    leftovers.push(`schedule ${id} was not deleted`);
  }
  return leftovers;
}

/**
 * Updates a schedule's fields, then its category and transaction links, as one queued operation.
 *
 * @param id - Schedule ID
 * @param fields - Public API fields to change (may be empty)
 * @param extras - Category and transaction links to apply
 */
export function updateSchedule(id: string, fields: Partial<NewSchedule>, extras: ScheduleExtras = {}): Promise<void> {
  return getActualConnection().run(async (actualLib) => {
    await assertLinkable(actualLib, extras.linkTransactionIds ?? [], id);
    if (Object.keys(fields).length > 0) {
      await api.updateSchedule(id, fields);
    }
    try {
      await applyExtras(actualLib, id, extras);
    } catch (err) {
      // Reason: the steps before the failed one are saved, so the caller must not assume nothing changed.
      const message = errorMessage(err);
      const hint = 'check it with get-schedules, and linked transactions with query (transactions, field schedule)';
      throw new Error(`${message}. Part of the update to schedule ${id} may be saved; ${hint}.`);
    }
  });
}

/**
 * Deletes a schedule and its rule.
 */
export function deleteSchedule(id: string): Promise<void> {
  return getActualConnection().run(() => api.deleteSchedule(id));
}
