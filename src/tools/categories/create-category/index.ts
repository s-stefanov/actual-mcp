// ----------------------------
// CREATE CATEGORY TOOL
// ----------------------------

import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { createCategory, getCategoryGroups } from '../../../actual-api.js';

export const schema = {
  name: 'create-category',
  description: 'Create a new category',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: 'Name of the category',
      },
      groupId: {
        type: 'string',
        description: 'ID of the category group. Should be in UUID format.',
      },
    },
    required: ['name', 'groupId'],
  },
};

export async function handler(
  args: Record<string, unknown>
): Promise<ReturnType<typeof successWithJson> | ReturnType<typeof errorFromCatch>> {
  try {
    if (!args.name || typeof args.name !== 'string') {
      return errorFromCatch('name is required and must be a string');
    }

    // The Actual API does not inherit is_income from the group (the UI does), so a
    // category created inside an income group would otherwise be saved as an expense.
    const groups = await getCategoryGroups();
    const group = groups.find((g) => g.id === args.groupId);
    if (!group) {
      return errorFromCatch(`Category group not found: ${String(args.groupId)}`);
    }

    const data: Record<string, unknown> = {
      name: args.name,
      group_id: args.groupId,
      is_income: Boolean(group.is_income),
    };

    const id: string = await createCategory(data);

    return successWithJson('Successfully created category ' + id);
  } catch (err) {
    return errorFromCatch(err);
  }
}
