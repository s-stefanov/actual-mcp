// ----------------------------
// UPDATE SCHEDULE TOOL
// ----------------------------

import { z, toJSONSchema } from 'zod';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import {
  getNextScheduleDate,
  getScheduleRules,
  getSchedules,
  updateSchedule,
  type NewSchedule,
} from '../../../actual-schedule-api.js';
import { type ToolInput } from '../../../types.js';
import { formatZodError, resolveAmount, scheduleFieldShape, toRecurConfig } from '../input-schema.js';
import { checkLinkableTransactions } from '../link-transactions.js';
import { loadReferenceData, resolveAccount, resolveReference } from '../resolve-references.js';
import { categoryIdFromRule, sameConditionValue, toScheduleView, type ScheduleView } from '../schedule-view.js';

const UpdateScheduleArgsSchema = z
  .strictObject({
    id: z.string().trim().min(1).describe('ID of the schedule to change (from get-schedules).'),
    name: scheduleFieldShape.name.optional(),
    account: scheduleFieldShape.account.optional(),
    payee: scheduleFieldShape.payee.optional(),
    amount: scheduleFieldShape.amount.optional(),
    amountRange: scheduleFieldShape.amountRange.optional(),
    amountOp: scheduleFieldShape.amountOp.optional(),
    date: scheduleFieldShape.date.optional(),
    recurrence: scheduleFieldShape.recurrence
      .optional()
      .describe('New recurrence; replaces the whole recurrence (give every part you want to keep).'),
    category: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .describe('Category: ID or exact name; null removes the category.'),
    postsTransaction: scheduleFieldShape.postsTransaction.optional(),
    linkTransactionIds: scheduleFieldShape.linkTransactionIds.optional(),
    dryRun: scheduleFieldShape.dryRun.optional(),
  })
  .superRefine((args, ctx) => {
    if (args.date !== undefined && args.recurrence !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'give date or recurrence, not both', path: ['date'] });
    }
  });

export const schema = {
  name: 'update-schedule',
  description:
    'Write tool. Change a schedule by ID: name, account, payee, amount (integer cents; exact, approximate or ' +
    'range), category (null removes it), one-off date or recurrence, auto-posting, or link existing ' +
    'transactions. Only the fields given change. Use dryRun: true to see before/after without saving.',
  inputSchema: toJSONSchema(UpdateScheduleArgsSchema) as ToolInput,
};

/**
 * Lists the top-level fields whose values differ between two views.
 */
function changedFields(before: ScheduleView, after: ScheduleView): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof ScheduleView>;
  return [...keys].filter((key) => key !== 'nextDate' && JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

/**
 * Validates the changes, resolves names to IDs and updates the schedule (or previews the change).
 *
 * @param args - `id` plus the fields to change (see UpdateScheduleArgsSchema)
 * @returns The schedule before and after, or an error response
 */
export async function handler(args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const parsed = UpdateScheduleArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return errorFromCatch(`Invalid arguments: ${formatZodError(parsed.error)}`);
    }
    const input = parsed.data;

    const [schedules, rules, refs] = await Promise.all([getSchedules(), getScheduleRules(), loadReferenceData()]);
    const current = schedules.find((s) => s.id === input.id);
    if (!current) {
      return errorFromCatch(`No schedule with ID "${input.id}". Use get-schedules to find the ID.`);
    }
    const currentCategoryId = categoryIdFromRule(rules.get(String(current.rule)));

    const fields: Partial<NewSchedule> = {};
    if (input.name !== undefined && input.name !== current.name) {
      if (schedules.some((s) => s.name === input.name && s.id !== current.id)) {
        return errorFromCatch(`There is already a schedule named "${input.name}"`);
      }
      fields.name = input.name;
    }
    if (input.account !== undefined) {
      const account = resolveAccount(input.account, refs);
      if ('error' in account) return errorFromCatch(account.error);
      fields.account = account.entity.id;
    }
    if (input.payee !== undefined) {
      const payee = resolveReference('payee', input.payee, refs.payees);
      if ('error' in payee) return errorFromCatch(payee.error);
      fields.payee = payee.entity.id;
    }
    const amount = resolveAmount(input, current.amountOp);
    if ('error' in amount) return errorFromCatch(amount.error);
    Object.assign(fields, amount.fields);
    if (input.date !== undefined) fields.date = input.date;
    if (input.recurrence !== undefined) fields.date = toRecurConfig(input.recurrence);
    if (input.postsTransaction !== undefined) fields.posts_transaction = input.postsTransaction;

    let categoryId: string | null | undefined;
    if (input.category === null) {
      categoryId = null;
    } else if (input.category !== undefined) {
      const category = resolveReference('category', input.category, refs.categories);
      if ('error' in category) return errorFromCatch(category.error);
      categoryId = category.entity.id;
    }
    if (categoryId === currentCategoryId) categoryId = undefined;

    const linkIds = [...new Set(input.linkTransactionIds ?? [])];
    if (linkIds.length > 0) {
      const links = await checkLinkableTransactions(linkIds, current.id);
      if ('error' in links) return errorFromCatch(links.error);
    }

    const before = toScheduleView(current, currentCategoryId, refs);
    const after = toScheduleView(
      { ...current, ...fields },
      categoryId === undefined ? currentCategoryId : categoryId,
      refs
    );
    // Reason: Actual recomputes the next date only when the date or account condition changes
    // (an overdue next date otherwise stays), so the preview does the same.
    const dateChanged = fields.date !== undefined && !sameConditionValue(fields.date, current.date);
    const accountChanged = fields.account !== undefined && fields.account !== current.account;
    // Only a dry run shows this; a real update re-reads the value Actual saved.
    if (input.dryRun && (dateChanged || accountChanged)) {
      after.nextDate = await getNextScheduleDate(fields.date ?? current.date);
    }
    const changes = changedFields(before, after);
    if (changes.length === 0 && linkIds.length === 0) {
      return errorFromCatch('Nothing to update: every given field already has that value');
    }

    if (input.dryRun) {
      return successWithJson({ dryRun: true, changes, before, after, wouldLinkTransactionIds: linkIds });
    }

    await updateSchedule(current.id, fields, { categoryId, linkTransactionIds: linkIds });

    // Reason: the change is saved by now; a failed re-read must not turn that into an error.
    const saved = await getSchedules()
      .then((all) => all.find((s) => s.id === current.id))
      .catch(() => undefined);
    return successWithJson({
      message: `Updated schedule "${after.name ?? current.id}"`,
      changes,
      before,
      after: saved ? toScheduleView(saved, after.category?.id ?? null, refs) : { ...after, nextDate: undefined },
      linkedTransactionIds: linkIds,
    });
  } catch (err) {
    return errorFromCatch(err);
  }
}
