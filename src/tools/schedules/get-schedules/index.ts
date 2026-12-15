// ----------------------------
// GET SCHEDULES TOOL
// ----------------------------

import { z, toJSONSchema } from 'zod';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { getScheduleRules, getSchedules } from '../../../actual-schedule-api.js';
import { type ToolInput } from '../../../types.js';
import { formatZodError } from '../input-schema.js';
import { loadReferenceData } from '../resolve-references.js';
import { categoryIdFromRule, toScheduleView, upcomingDates, type ScheduleView } from '../schedule-view.js';

const GetSchedulesArgsSchema = z.strictObject({
  includeCompleted: z.boolean().optional().describe('Also list completed schedules. Default false.'),
  upcomingCount: z
    .number()
    .int()
    .min(0)
    .max(60)
    .optional()
    .describe('Also list the next N dates of each schedule, from today (0-60). Default 0 (only nextDate).'),
});

export const schema = {
  name: 'get-schedules',
  description:
    'Read-only. List schedules (recurring and one-off bills and income) with their account, payee, category, ' +
    'amount (integer cents: negative = payment), recurrence, next date and auto-post flag. ' +
    'Optionally lists the next N occurrence dates of each schedule.',
  inputSchema: toJSONSchema(GetSchedulesArgsSchema) as ToolInput,
};

/**
 * Lists schedules with names resolved and, on request, their upcoming dates.
 *
 * @param args - includeCompleted and upcomingCount
 * @returns The schedules as JSON, or an error response
 */
export async function handler(args: Record<string, unknown> = {}): Promise<CallToolResult> {
  try {
    const parsed = GetSchedulesArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return errorFromCatch(`Invalid arguments: ${formatZodError(parsed.error)}`);
    }
    const { includeCompleted = false, upcomingCount = 0 } = parsed.data;

    const [schedules, rules, refs] = await Promise.all([getSchedules(), getScheduleRules(), loadReferenceData()]);

    const views: ScheduleView[] = [];
    for (const schedule of schedules) {
      if (schedule.completed && !includeCompleted) {
        continue;
      }
      const view = toScheduleView(schedule, categoryIdFromRule(rules.get(String(schedule.rule))), refs);
      if (upcomingCount > 0) {
        view.upcoming = await upcomingDates(schedule.date, upcomingCount, {
          completed: schedule.completed === true,
          nextDate: schedule.next_date,
        });
      }
      views.push(view);
    }

    return successWithJson(views);
  } catch (err) {
    return errorFromCatch(err);
  }
}
