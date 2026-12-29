// ----------------------------
// DELETE SCHEDULE TOOL
// ----------------------------

import { z, toJSONSchema } from 'zod';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { deleteSchedule, getScheduleRules, getSchedules } from '../../../actual-schedule-api.js';
import { type ToolInput } from '../../../types.js';
import type { ToolSessionContext } from '../../session-context.js';
import { formatZodError, scheduleFieldShape } from '../input-schema.js';
import { loadReferenceData } from '../resolve-references.js';
import { categoryIdFromRule, toScheduleView } from '../schedule-view.js';

const DeleteScheduleArgsSchema = z.strictObject({
  id: z.string().trim().min(1).describe('ID of the schedule to delete (from get-schedules). Names are not accepted.'),
  allowPreexisting: z
    .boolean()
    .optional()
    .describe(
      'Required to delete a schedule that was not created by create-schedule in this session. ' +
        'Only set it when the user asked to delete that specific schedule. Default false.'
    ),
  dryRun: scheduleFieldShape.dryRun.optional(),
});

export const schema = {
  name: 'delete-schedule',
  description:
    'Write tool. Permanently delete one schedule and its rule, by ID (names are not accepted). ' +
    'By default only schedules created by create-schedule in this session can be deleted; any other ' +
    'schedule also needs allowPreexisting: true. Linked transactions are kept. ' +
    'Use dryRun: true to see what would be deleted.',
  inputSchema: toJSONSchema(DeleteScheduleArgsSchema) as ToolInput,
};

/**
 * Deletes a schedule by ID, guarded so that pre-existing schedules need explicit consent.
 *
 * @param args - id, allowPreexisting and dryRun
 * @param session - Per-session state with the IDs created in this session
 * @returns The deleted (or to-be-deleted) schedule, or an error response
 */
export async function handler(args: Record<string, unknown>, session?: ToolSessionContext): Promise<CallToolResult> {
  try {
    const parsed = DeleteScheduleArgsSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return errorFromCatch(`Invalid arguments: ${formatZodError(parsed.error)}`);
    }
    const { id, allowPreexisting = false, dryRun = false } = parsed.data;

    const [schedules, rules, refs] = await Promise.all([getSchedules(), getScheduleRules(), loadReferenceData()]);
    const target = schedules.find((s) => s.id === id);
    if (!target) {
      return errorFromCatch(`No schedule with ID "${id}". Use get-schedules to find the ID; names are not accepted.`);
    }
    const view = toScheduleView(target, categoryIdFromRule(rules.get(String(target.rule))), refs);
    const createdInSession = session?.createdScheduleIds.has(id) === true;

    if (!createdInSession && !allowPreexisting) {
      return errorFromCatch(
        `Schedule "${target.name ?? id}" (${id}) was not created in this session. ` +
          'To delete it anyway, call delete-schedule again with allowPreexisting: true, ' +
          'but only if the user asked to delete this schedule.'
      );
    }

    if (dryRun) {
      return successWithJson({ dryRun: true, wouldDelete: view, createdInSession });
    }

    await deleteSchedule(id);
    session?.createdScheduleIds.delete(id);
    return successWithJson({ message: `Deleted schedule "${target.name ?? id}" (${id})`, deleted: view });
  } catch (err) {
    return errorFromCatch(err);
  }
}
