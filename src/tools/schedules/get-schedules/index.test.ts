import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../actual-schedule-api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../actual-schedule-api.js')>()),
  getSchedules: vi.fn(),
  getScheduleRules: vi.fn(),
  getUpcomingDates: vi.fn(),
}));
vi.mock('../resolve-references.js', () => ({
  loadReferenceData: vi.fn(),
}));

import type { RuleEntity } from '@actual-app/core/types/models';
import { getScheduleRules, getSchedules, getUpcomingDates } from '../../../actual-schedule-api.js';
import { loadReferenceData } from '../resolve-references.js';
import { handler, schema } from './index.js';

const text = (result: { content: Array<{ type: string; text?: string }> }): string => result.content[0].text ?? '';

describe('get-schedules tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSchedules).mockResolvedValue([
      {
        id: 's1',
        name: 'Salary',
        rule: 'r1',
        account: 'a1',
        payee: 'p1',
        amount: 300000,
        amountOp: 'is',
        date: { frequency: 'monthly', start: '2027-01-25', interval: 1, endMode: 'never' },
        next_date: '2027-01-25',
        completed: false,
        posts_transaction: true,
      },
      {
        id: 's2',
        name: 'Old gym',
        rule: 'r2',
        account: 'a1',
        payee: 'p2',
        amount: -3000,
        amountOp: 'isapprox',
        date: '2025-01-01',
        completed: true,
        posts_transaction: false,
      },
    ]);
    vi.mocked(getScheduleRules).mockResolvedValue(
      new Map([['r1', { id: 'r1', actions: [{ op: 'set', field: 'category', value: 'c1' }] } as unknown as RuleEntity]])
    );
    vi.mocked(loadReferenceData).mockResolvedValue({
      accounts: [{ id: 'a1', name: 'Checking' }],
      payees: [{ id: 'p1', name: 'Employer' }],
      categories: [{ id: 'c1', name: 'Salary' }],
    });
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-25', '2027-02-25']);
  });

  it('is a read-only tool named get-schedules', () => {
    expect(schema.name).toBe('get-schedules');
    expect(schema.description).toMatch(/^Read-only/);
  });

  it('lists active schedules with names and category, without upcoming dates by default', async () => {
    const rows = JSON.parse(text(await handler({})));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 's1',
      account: { id: 'a1', name: 'Checking' },
      payee: { id: 'p1', name: 'Employer' },
      category: { id: 'c1', name: 'Salary' },
      amount: 300000,
      recurrence: { frequency: 'monthly', start: '2027-01-25' },
      postsTransaction: true,
    });
    expect(rows[0].upcoming).toBeUndefined();
    expect(getUpcomingDates).not.toHaveBeenCalled();
  });

  it('includes completed schedules and upcoming dates on request', async () => {
    const rows = JSON.parse(text(await handler({ includeCompleted: true, upcomingCount: 2 })));

    expect(rows.map((r: { id: string }) => r.id)).toEqual(['s1', 's2']);
    expect(rows[0].upcoming).toEqual(['2027-01-25', '2027-02-25']);
    expect(rows[1].upcoming).toEqual([]);
    expect(rows[1].payee).toEqual({ id: 'p2', name: null });
  });

  it('rejects an out-of-range upcomingCount', async () => {
    const result = await handler({ upcomingCount: 500 });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('upcomingCount');
  });

  it('returns an error when the API fails', async () => {
    vi.mocked(getSchedules).mockRejectedValue(new Error('budget not loaded'));

    const result = await handler({});

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('budget not loaded');
  });
});
