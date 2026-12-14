// ----------------------------
// SCHEDULE INPUT: shared zod schemas and conversion to Actual's schedule fields
// ----------------------------

import { z } from 'zod';
import type { APIScheduleEntity, RecurConfig } from '../../actual-schedule-api.js';

/**
 * True when a YYYY-MM-DD string names a real calendar day (rejects e.g. 2026-02-30).
 */
export function isRealDay(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const DayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be in YYYY-MM-DD format')
  .refine(isRealDay, 'is not a real calendar date');

const Cents = z.number().int('must be an integer number of cents (e.g. -4550 = -45.50)');

export const RecurrenceSchema = z
  .strictObject({
    frequency: z
      .enum(['daily', 'weekly', 'monthly', 'yearly'])
      .describe('How often it repeats. Weekly repeats on the weekday of start; yearly on its month and day.'),
    interval: z
      .number()
      .int()
      .min(1)
      .max(999)
      .optional()
      .describe('Repeat every N periods, e.g. 2 with weekly = every other week. Default 1.'),
    start: DayString.describe('First occurrence, YYYY-MM-DD.'),
    monthDays: z
      .array(z.union([z.number().int().min(1).max(31), z.literal(-1)]))
      .min(1)
      .max(31)
      .optional()
      .describe(
        'Monthly only: days of the month to repeat on, 1-31, or -1 for the last day of the month. ' +
          "Without it, the day of start is used (a month without that day is skipped, so use -1 for 'last day')."
      ),
    endDate: DayString.optional().describe('Last possible occurrence, YYYY-MM-DD. Omit to repeat forever.'),
    endAfterOccurrences: z
      .number()
      .int()
      .min(1)
      .max(9999)
      .optional()
      .describe('Stop after this many occurrences (counted from start). Not together with endDate.'),
    weekend: z
      .enum(['before', 'after'])
      .optional()
      .describe(
        'Move an occurrence that falls on a Saturday or Sunday to the Friday before ("before") or the ' +
          'Monday after ("after"). Omit to keep weekend dates.'
      ),
  })
  .superRefine((r, ctx) => {
    if (r.monthDays && r.frequency !== 'monthly') {
      ctx.addIssue({ code: 'custom', message: 'monthDays only applies to a monthly frequency', path: ['monthDays'] });
    }
    if (r.endDate !== undefined && r.endAfterOccurrences !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'give endDate or endAfterOccurrences, not both', path: ['endDate'] });
    }
    if (r.endDate !== undefined && r.endDate < r.start) {
      ctx.addIssue({ code: 'custom', message: 'endDate is before start', path: ['endDate'] });
    }
  });

export type RecurrenceInput = z.infer<typeof RecurrenceSchema>;

export const AmountRangeSchema = z
  .strictObject({
    min: Cents.describe('Lower bound in integer cents.'),
    max: Cents.describe('Upper bound in integer cents.'),
  })
  .refine((r) => r.min <= r.max, 'amountRange.min must not be greater than amountRange.max');

/** Fields shared by create-schedule and update-schedule. */
export const scheduleFieldShape = {
  name: z.string().trim().min(1).max(200).describe('Schedule name, unique in the budget.'),
  account: z.string().trim().min(1).describe('Account the payment comes from or goes to: ID or exact name.'),
  payee: z.string().trim().min(1).describe('Payee: ID or exact name (create it first with create-payee if new).'),
  amount: Cents.describe(
    'Amount in integer cents like create-transaction: negative for a payment, positive for income ' +
      '(e.g. -120030 = -1200.30). Used with amountOp "is" or "isapprox".'
  ),
  amountRange: AmountRangeSchema.describe(
    'For a variable amount: {min, max} in integer cents, e.g. {min: -45000, max: -40000}. Sets amountOp "isbetween".'
  ),
  amountOp: z
    .enum(['is', 'isapprox', 'isbetween'])
    .describe(
      'How the amount must match: "is" (exact), "isapprox" (about, ±7.5%) or "isbetween" (amountRange). ' +
        'Default "isapprox" with amount, "isbetween" with amountRange.'
    ),
  date: DayString.describe('For a one-off schedule: its date, YYYY-MM-DD. Not together with recurrence.'),
  recurrence: RecurrenceSchema.describe('For a repeating schedule. Not together with date.'),
  postsTransaction: z
    .boolean()
    .describe('Let Actual add the transaction automatically on each date ("Automatically add transaction").'),
  linkTransactionIds: z
    .array(z.string().trim().min(1))
    .min(1)
    .max(100)
    .describe('IDs of existing transactions to link to this schedule (marks those occurrences as paid).'),
  dryRun: z.boolean().describe('Validate and return what would change, without saving anything. Default false.'),
};

/**
 * Converts the tool's recurrence shape into Actual's RecurConfig.
 */
export function toRecurConfig(r: RecurrenceInput): RecurConfig {
  const config: RecurConfig = {
    frequency: r.frequency,
    interval: r.interval ?? 1,
    start: r.start,
    endMode: 'never',
    skipWeekend: r.weekend !== undefined,
    weekendSolveMode: r.weekend ?? 'after',
  };
  if (r.monthDays) {
    config.patterns = r.monthDays.map((value) => ({ type: 'day', value }));
  }
  if (r.endDate !== undefined) {
    config.endMode = 'on_date';
    config.endDate = r.endDate;
  } else if (r.endAfterOccurrences !== undefined) {
    config.endMode = 'after_n_occurrences';
    config.endOccurrences = r.endAfterOccurrences;
  }
  return config;
}

type AmountOp = APIScheduleEntity['amountOp'];

/** The amount fields a call gives, before they are merged with a schedule's current amount. */
export interface AmountArgs {
  amount?: number;
  amountRange?: { min: number; max: number };
  amountOp?: AmountOp;
}

/**
 * Works out the schedule amount and operator from the arguments.
 *
 * @param args - amount, amountRange and amountOp as given
 * @param currentOp - The schedule's operator, on update; undefined on create
 * @returns The fields to send (empty when nothing changes), or an error message
 */
export function resolveAmount(
  args: AmountArgs,
  currentOp?: AmountOp
): { fields: Pick<Partial<APIScheduleEntity>, 'amount' | 'amountOp'> } | { error: string } {
  const { amount, amountRange, amountOp } = args;
  if (amount !== undefined && amountRange !== undefined) {
    return { error: 'give amount or amountRange, not both' };
  }
  if (amount === undefined && amountRange === undefined) {
    if (amountOp === undefined) {
      return currentOp === undefined ? { error: 'amount or amountRange is required' } : { fields: {} };
    }
    // Reason: only is <-> isapprox can switch without a new value; a range and a single
    // amount are stored differently, so switching to or from isbetween needs the new value.
    if (currentOp !== undefined && amountOp !== 'isbetween' && currentOp !== 'isbetween') {
      return { fields: { amountOp } };
    }
    return {
      error:
        amountOp === 'isbetween'
          ? 'amountOp "isbetween" needs amountRange'
          : `amountOp "${amountOp}" needs amount when the schedule uses a range`,
    };
  }
  if (amountRange !== undefined) {
    if (amountOp !== undefined && amountOp !== 'isbetween') {
      return { error: `amountRange goes with amountOp "isbetween", not "${amountOp}"` };
    }
    return { fields: { amount: { num1: amountRange.min, num2: amountRange.max }, amountOp: 'isbetween' } };
  }
  if (amountOp === 'isbetween') {
    return { error: 'amountOp "isbetween" needs amountRange, not amount' };
  }
  const op = amountOp ?? (currentOp === 'is' ? 'is' : 'isapprox');
  return { fields: { amount, amountOp: op } };
}

/**
 * Formats a zod error as one readable line per problem.
 */
export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
}
