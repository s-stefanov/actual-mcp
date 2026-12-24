import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../actual-schedule-api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../actual-schedule-api.js')>()),
  getSchedules: vi.fn(),
  createSchedule: vi.fn(),
  getUpcomingDates: vi.fn(),
  getNextScheduleDate: vi.fn(),
  getTransactionsByIds: vi.fn(),
}));
vi.mock('../resolve-references.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../resolve-references.js')>()),
  loadReferenceData: vi.fn(),
}));

import {
  createSchedule,
  getNextScheduleDate,
  getSchedules,
  getTransactionsByIds,
  getUpcomingDates,
} from '../../../actual-schedule-api.js';
import { loadReferenceData } from '../resolve-references.js';
import { createToolSessionContext } from '../../session-context.js';
import { handler, schema } from './index.js';

const text = (result: { content: Array<{ type: string; text?: string }> }): string => result.content[0].text ?? '';

const baseArgs = {
  name: 'Mortgage',
  account: 'Checking',
  payee: 'Bank',
  amount: -120000,
  category: 'Housing',
  recurrence: { frequency: 'monthly', start: '2027-01-31', monthDays: [-1], weekend: 'before' },
};

const expectedSchedule = {
  name: 'Mortgage',
  account: 'a1',
  payee: 'p1',
  amount: -120000,
  amountOp: 'isapprox',
  date: {
    frequency: 'monthly',
    interval: 1,
    start: '2027-01-31',
    patterns: [{ type: 'day', value: -1 }],
    endMode: 'never',
    skipWeekend: true,
    weekendSolveMode: 'before',
  },
  posts_transaction: false,
};

describe('create-schedule tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadReferenceData).mockResolvedValue({
      accounts: [{ id: 'a1', name: 'Checking', closed: false }],
      payees: [{ id: 'p1', name: 'Bank' }],
      categories: [{ id: 'c1', name: 'Housing' }],
    });
    vi.mocked(getSchedules).mockResolvedValue([]);
    vi.mocked(createSchedule).mockResolvedValue('s-new');
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-29', '2027-02-26']);
    vi.mocked(getNextScheduleDate).mockResolvedValue('2027-01-29');
  });

  it('is named create-schedule and marked as a write tool', () => {
    expect(schema.name).toBe('create-schedule');
    expect(schema.description).toMatch(/^Write tool/);
  });

  it('resolves names to IDs, creates the schedule with its category and records it for the session', async () => {
    const session = createToolSessionContext();

    const result = await handler(baseArgs, session);

    expect(result.isError).toBeFalsy();
    expect(createSchedule).toHaveBeenCalledWith(expectedSchedule, { categoryId: 'c1', linkTransactionIds: [] });
    expect(session.createdScheduleIds.has('s-new')).toBe(true);
    expect(JSON.parse(text(result)).schedule).toMatchObject({
      id: 's-new',
      account: { id: 'a1', name: 'Checking' },
      category: { id: 'c1', name: 'Housing' },
      recurrence: { monthDays: [-1], weekend: 'before' },
    });
  });

  it('still reports success when re-reading the saved schedule fails', async () => {
    const session = createToolSessionContext();
    vi.mocked(getSchedules).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('sync hiccup'));

    const result = await handler(baseArgs, session);

    expect(result.isError).toBeFalsy();
    expect(session.createdScheduleIds.has('s-new')).toBe(true);
    const { schedule } = JSON.parse(text(result));
    expect(schedule).toMatchObject({ id: 's-new', name: 'Mortgage' });
    expect(schedule).not.toHaveProperty('nextDate');
  });

  it('previews without saving on dryRun, with the next dates', async () => {
    const session = createToolSessionContext();

    const result = await handler({ ...baseArgs, dryRun: true }, session);
    const body = JSON.parse(text(result));

    expect(createSchedule).not.toHaveBeenCalled();
    expect(session.createdScheduleIds.size).toBe(0);
    expect(body.dryRun).toBe(true);
    expect(body.wouldCreate).toMatchObject({ id: null, name: 'Mortgage', amount: -120000, amountOp: 'isapprox' });
    expect(body.wouldCreate.upcoming).toEqual(['2027-01-29', '2027-02-26']);
    expect(body.wouldCreate.nextDate).toBe('2027-01-29');
  });

  it('creates a one-off schedule with a range and auto-posting, and links a transaction', async () => {
    vi.mocked(getTransactionsByIds).mockResolvedValue([
      { id: 't1', account: 'a1', date: '2026-12-01', amount: -41000, payee: 'p1', schedule: null },
    ]);

    const result = await handler({
      name: 'Insurance',
      account: 'a1',
      payee: 'p1',
      amountRange: { min: -45000, max: -40000 },
      date: '2027-03-01',
      postsTransaction: true,
      linkTransactionIds: ['t1'],
    });

    expect(result.isError).toBeFalsy();
    expect(createSchedule).toHaveBeenCalledWith(
      {
        name: 'Insurance',
        account: 'a1',
        payee: 'p1',
        amount: { num1: -45000, num2: -40000 },
        amountOp: 'isbetween',
        date: '2027-03-01',
        posts_transaction: true,
      },
      { categoryId: undefined, linkTransactionIds: ['t1'] }
    );
  });

  it.each([
    [{ ...baseArgs, amount: -1200.5 }, 'integer number of cents'],
    [{ ...baseArgs, date: '2027-01-01' }, 'exactly one of date'],
    [{ ...baseArgs, recurrence: undefined }, 'exactly one of date'],
    [{ ...baseArgs, payee: 'Unknown' }, 'No payee with ID or name "Unknown"'],
    [{ ...baseArgs, category: 'Rent' }, 'No category'],
    [{ ...baseArgs, amount: undefined }, 'amount or amountRange is required'],
    [{ ...baseArgs, extra: 1 }, 'extra'],
    [{ ...baseArgs, name: '  ' }, 'name'],
  ])('rejects invalid input without saving: %j', async (args, message) => {
    const result = await handler(args as Record<string, unknown>);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(createSchedule).not.toHaveBeenCalled();
  });

  it('refuses a duplicate name', async () => {
    vi.mocked(getSchedules).mockResolvedValue([
      { id: 's1', name: 'Mortgage', amountOp: 'is', date: '2027-01-01', posts_transaction: false },
    ]);

    const result = await handler(baseArgs);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('already a schedule named "Mortgage"');
  });

  it('returns the API error and records nothing when creating fails', async () => {
    vi.mocked(createSchedule).mockRejectedValue(new Error('Cannot create schedules with the same name'));
    const session = createToolSessionContext();

    const result = await handler(baseArgs, session);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('same name');
    expect(session.createdScheduleIds.size).toBe(0);
  });
});
