// ----------------------------
// CREATE SCHEDULE TOOL
// ----------------------------

import { z, toJSONSchema } from 'zod';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import {
  createSchedule,
  getNextScheduleDate,
  getSchedules,
  getUpcomingDates,
  type NewSchedule,
} from '../../../actual-schedule-api.js';
import { type ToolInput } from '../../../types.js';
import type { ToolSessionContext } from '../../session-context.js';
import { formatZodError, resolveAmount, scheduleFieldShape, toRecurConfig } from '../input-schema.js';
import { checkLinkableTransactions } from '../link-transactions.js';
import { loadReferenceData, resolveAccount, resolveReference } from '../resolve-references.js';
import { toScheduleView } from '../schedule-view.js';

const PREVIEW_DATES = 5;

const CreateScheduleArgsSchema = z
  .strictObject({
    name: scheduleFieldShape.name,
    account: scheduleFieldShape.account,
    payee: scheduleFieldShape.payee,
    amount: scheduleFieldShape.amount.optional(),
    amountRange: scheduleFieldShape.amountRange.optional(),
    amountOp: scheduleFieldShape.amountOp.optional(),
    date: scheduleFieldShape.date.optional(),
    recurrence: scheduleFieldShape.recurrence.optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Category to set on the matched transaction: ID or exact name (stored as the schedule rule's action)."),
    postsTransaction: scheduleFieldShape.postsTransaction
      .optional()
      .describe(
        'Let Actual add the transaction automatically on each date ("Automatically add transaction"). Default false.'
      ),
    linkTransactionIds: scheduleFieldShape.linkTransactionIds.optional(),
    dryRun: scheduleFieldShape.dryRun.optional(),
  })
  .superRefine((args, ctx) => {
    if ((args.date === undefined) === (args.recurrence === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'give exactly one of date (one-off) or recurrence', path: ['date'] });
    }
  });

export const schema = {
  name: 'create-schedule',
  description:
    'Write tool. Create a schedule for a recurring or one-off payment or income (mortgage, insurance, salary, ' +
    'subscriptions): account, payee, amount in integer cents (exact, approximate or a range), category, ' +
    'recurrence (daily/weekly/monthly/yearly, every N periods, month days incl. last day, end date or count, ' +
    'weekend handling) and auto-posting. Account, payee and category take an ID or exact name. ' +
    'Can link existing transactions. Use dryRun: true to preview without saving.',
  inputSchema: toJSONSchema(CreateScheduleArgsSchema) as ToolInput,
};

/**
 * Validates the arguments, resolves names to IDs and creates the schedule (or previews it).
 *
 * @param args - Schedule fields (see CreateScheduleArgsSchema)
 * @param session - Per-session state; the new schedule's ID is recorded for delete-schedule
 * @returns The created (or previewed) schedule, or an error response
 */
export async function handler(args: Record<string, unknown>, session?: ToolSessionContext): Promise<CallToolResult> {
  try {
    const parsed = CreateScheduleArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return errorFromCatch(`Invalid arguments: ${formatZodError(parsed.error)}`);
    }
    const input = parsed.data;

    const amount = resolveAmount(input);
    if ('error' in amount) {
      return errorFromCatch(amount.error);
    }

    const [refs, existing] = await Promise.all([loadReferenceData(), getSchedules()]);
    const account = resolveAccount(input.account, refs);
    if ('error' in account) return errorFromCatch(account.error);
    const payee = resolveReference('payee', input.payee, refs.payees);
    if ('error' in payee) return errorFromCatch(payee.error);
    let categoryId: string | null = null;
    if (input.category !== undefined) {
      const category = resolveReference('category', input.category, refs.categories);
      if ('error' in category) return errorFromCatch(category.error);
      categoryId = category.entity.id;
    }
    if (existing.some((s) => s.name === input.name)) {
      return errorFromCatch(`There is already a schedule named "${input.name}"`);
    }
    const linkIds = [...new Set(input.linkTransactionIds ?? [])];
    if (linkIds.length > 0) {
      const links = await checkLinkableTransactions(linkIds, null);
      if ('error' in links) return errorFromCatch(links.error);
    }

    const newSchedule: NewSchedule = {
      name: input.name,
      account: account.entity.id,
      payee: payee.entity.id,
      amount: amount.fields.amount,
      amountOp: amount.fields.amountOp!,
      date: input.recurrence ? toRecurConfig(input.recurrence) : input.date!,
      posts_transaction: input.postsTransaction ?? false,
    };

    if (input.dryRun) {
      const preview = toScheduleView(newSchedule, categoryId, refs);
      preview.upcoming = await getUpcomingDates(newSchedule.date, PREVIEW_DATES);
      preview.nextDate = await getNextScheduleDate(newSchedule.date);
      return successWithJson({ dryRun: true, wouldCreate: preview, wouldLinkTransactionIds: linkIds });
    }

    const id = await createSchedule(newSchedule, {
      categoryId: categoryId ?? undefined,
      linkTransactionIds: linkIds,
    });
    session?.createdScheduleIds.add(id);

    // Reason: the schedule is saved by now; a failed re-read must not turn that into an error.
    const created = await getSchedules()
      .then((all) => all.find((s) => s.id === id))
      .catch(() => undefined);
    return successWithJson({
      message: `Created schedule "${input.name}" (${id})`,
      schedule: created
        ? toScheduleView(created, categoryId, refs)
        : { ...toScheduleView({ ...newSchedule, id }, categoryId, refs), nextDate: undefined },
      linkedTransactionIds: linkIds,
    });
  } catch (err) {
    return errorFromCatch(err);
  }
}
