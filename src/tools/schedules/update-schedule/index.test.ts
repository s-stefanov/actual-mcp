import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../actual-schedule-api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../actual-schedule-api.js')>()),
  getSchedules: vi.fn(),
  getScheduleRules: vi.fn(),
  updateSchedule: vi.fn(),
  getTransactionsByIds: vi.fn(),
  getNextScheduleDate: vi.fn(),
}));
vi.mock('../resolve-references.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../resolve-references.js')>()),
  loadReferenceData: vi.fn(),
}));

import type { RuleEntity } from '@actual-app/core/types/models';
import {
  getNextScheduleDate,
  getScheduleRules,
  getSchedules,
  getTransactionsByIds,
  updateSchedule,
} from '../../../actual-schedule-api.js';
import { loadReferenceData } from '../resolve-references.js';
import { handler, schema } from './index.js';

const text = (result: { content: Array<{ type: string; text?: string }> }): string => result.content[0].text ?? '';

const current = {
  id: 's1',
  name: 'Internet',
  rule: 'r1',
  account: 'a1',
  payee: 'p1',
  amount: -4550,
  amountOp: 'isapprox' as const,
  // Reason: shaped as the tool stores a recurrence, so repeating it compares equal.
  date: {
    frequency: 'monthly' as const,
    interval: 1,
    start: '2027-01-03',
    endMode: 'never' as const,
    skipWeekend: false,
    weekendSolveMode: 'after' as const,
  },
  next_date: '2027-01-03',
  completed: false,
  posts_transaction: false,
};

describe('update-schedule tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadReferenceData).mockResolvedValue({
      accounts: [
        { id: 'a1', name: 'Checking', closed: false },
        { id: 'a2', name: 'Savings', closed: false },
      ],
      payees: [{ id: 'p1', name: 'ISP' }],
      categories: [
        { id: 'c1', name: 'Utilities' },
        { id: 'c2', name: 'Bills' },
      ],
    });
    vi.mocked(getSchedules).mockResolvedValue([current, { ...current, id: 's2', name: 'Gym', rule: 'r2' }]);
    vi.mocked(getScheduleRules).mockResolvedValue(
      new Map([
        [
          'r1',
          {
            id: 'r1',
            actions: [
              { op: 'link-schedule', value: 's1' },
              { op: 'set', field: 'category', value: 'c1' },
            ],
          } as unknown as RuleEntity,
        ],
      ])
    );
    vi.mocked(updateSchedule).mockResolvedValue(undefined);
  });

  it('is named update-schedule and marked as a write tool', () => {
    expect(schema.name).toBe('update-schedule');
    expect(schema.description).toMatch(/^Write tool/);
  });

  it('changes only the given fields and reports before and after', async () => {
    const result = await handler({ id: 's1', amount: -5000, account: 'Savings', category: 'Bills' });
    const body = JSON.parse(text(result));

    expect(result.isError).toBeFalsy();
    expect(updateSchedule).toHaveBeenCalledWith(
      's1',
      { account: 'a2', amount: -5000, amountOp: 'isapprox' },
      { categoryId: 'c2', linkTransactionIds: [] }
    );
    expect(body.changes.sort()).toEqual(['account', 'amount', 'category']);
    expect(body.before.category).toEqual({ id: 'c1', name: 'Utilities' });
  });

  it('previews without saving on dryRun, with the next date the new recurrence gives', async () => {
    vi.mocked(getNextScheduleDate).mockResolvedValue('2099-01-31');
    const result = await handler({
      id: 's1',
      recurrence: { frequency: 'monthly', start: '2027-01-31', monthDays: [-1] },
      dryRun: true,
    });
    const body = JSON.parse(text(result));

    expect(updateSchedule).not.toHaveBeenCalled();
    expect(body).toMatchObject({ dryRun: true, changes: ['recurrence'] });
    expect(body.after.recurrence.monthDays).toEqual([-1]);
    expect(body.after.nextDate).toBe('2099-01-31');
    expect(body.before.nextDate).toBe(current.next_date);
  });

  it('keeps an overdue next date when the recurrence is repeated unchanged', async () => {
    vi.mocked(getSchedules).mockResolvedValue([{ ...current, next_date: '2026-11-03' }]);

    const result = await handler({
      id: 's1',
      name: 'Fibre',
      recurrence: { frequency: 'monthly', start: '2027-01-03' },
      dryRun: true,
    });
    const body = JSON.parse(text(result));

    expect(getNextScheduleDate).not.toHaveBeenCalled();
    expect(body.after.nextDate).toBe('2026-11-03');
  });

  it('recomputes the next date when only the account changes', async () => {
    vi.mocked(getNextScheduleDate).mockResolvedValue('2099-01-03');

    const result = await handler({ id: 's1', account: 'Savings', dryRun: true });
    const body = JSON.parse(text(result));

    expect(getNextScheduleDate).toHaveBeenCalledWith(current.date);
    expect(body.after.nextDate).toBe('2099-01-03');
  });

  it('writes a requested category even if it looks unchanged, since another client may have changed it', async () => {
    await handler({ id: 's1', name: 'Fibre', category: 'Utilities' });

    expect(updateSchedule).toHaveBeenCalledWith('s1', { name: 'Fibre' }, { categoryId: 'c1', linkTransactionIds: [] });
  });

  it('removes the category with null and links transactions', async () => {
    vi.mocked(getTransactionsByIds).mockResolvedValue([
      { id: 't1', account: 'a1', date: '2026-12-03', amount: -4550, payee: 'p1', schedule: null },
    ]);

    await handler({ id: 's1', category: null, linkTransactionIds: ['t1'] });

    expect(updateSchedule).toHaveBeenCalledWith('s1', {}, { categoryId: null, linkTransactionIds: ['t1'] });
  });

  it.each([
    [{ id: 'missing', name: 'X' }, 'No schedule with ID "missing"'],
    [{ id: 's1', name: 'Gym' }, 'already a schedule named "Gym"'],
    [{ id: 's1', amount: -4550 }, 'Nothing to update'],
    [{ id: 's1' }, 'Nothing to update'],
    [{ id: 's1', amountOp: 'isbetween' }, 'needs amountRange'],
    [{ id: 's1', date: '2027-01-01', recurrence: { frequency: 'weekly', start: '2027-01-01' } }, 'not both'],
    [{ id: 's1', date: '2027-02-30' }, 'not a real calendar date'],
    [{ id: 's1', posts_transaction: true }, 'posts_transaction'],
  ])('rejects %j without saving', async (args, message) => {
    const result = await handler(args as Record<string, unknown>);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it('still reports success when re-reading the saved schedule fails', async () => {
    vi.mocked(getSchedules).mockResolvedValueOnce([current]).mockRejectedValueOnce(new Error('sync hiccup'));

    const result = await handler({ id: 's1', date: '2027-02-01' });

    expect(result.isError).toBeFalsy();
    const { after } = JSON.parse(text(result));
    expect(after).toMatchObject({ id: 's1', date: '2027-02-01' });
    // The old next date no longer applies and the new one could not be read.
    expect(after).not.toHaveProperty('nextDate');
  });

  it('returns the API error when saving fails', async () => {
    vi.mocked(updateSchedule).mockRejectedValue({ type: 'APIError', message: 'Schedule s1 not found' });

    const result = await handler({ id: 's1', postsTransaction: true });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Schedule s1 not found');
  });
});
