import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handler, schema } from './index.js';

vi.mock('../../../actual-api.js', () => ({
  createCategory: vi.fn(),
  getCategoryGroups: vi.fn(),
}));

import { createCategory, getCategoryGroups } from '../../../actual-api.js';

const groups = [
  { id: 'grp-expense', name: 'Bills', is_income: false, hidden: false, categories: [] },
  { id: 'grp-income', name: 'Income', is_income: true, hidden: false, categories: [] },
];

describe('create-category tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCategoryGroups).mockResolvedValue(groups as never);
    vi.mocked(createCategory).mockResolvedValue('cat-new');
  });

  it('has the expected schema', () => {
    expect(schema.name).toBe('create-category');
    expect(schema.inputSchema.required).toEqual(['name', 'groupId']);
  });

  it('creates an income category inside an income group', async () => {
    const result = await handler({ name: 'Consulting', groupId: 'grp-income' });

    expect(createCategory).toHaveBeenCalledWith({
      name: 'Consulting',
      group_id: 'grp-income',
      is_income: true,
    });
    expect(result.isError).toBeFalsy();
  });

  it('creates an expense category inside an expense group', async () => {
    await handler({ name: 'Rent', groupId: 'grp-expense' });

    expect(createCategory).toHaveBeenCalledWith({
      name: 'Rent',
      group_id: 'grp-expense',
      is_income: false,
    });
  });

  it('returns an error when the group does not exist', async () => {
    const result = await handler({ name: 'Rent', groupId: 'missing' });

    expect(createCategory).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it('returns an error when name is missing', async () => {
    const result = await handler({ groupId: 'grp-income' });

    expect(getCategoryGroups).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });
});
