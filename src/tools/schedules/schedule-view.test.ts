import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../actual-schedule-api.js', () => ({
  getUpcomingDates: vi.fn(),
}));

import { getUpcomingDates } from '../../actual-schedule-api.js';
import type { RuleEntity } from '@actual-app/core/types/models';
import { categoryIdFromRule, fromRecurConfig, localToday, toScheduleView, upcomingDates } from './schedule-view.js';
import type { ReferenceData } from './resolve-references.js';

const refs: ReferenceData = {
  accounts: [{ id: 'a1', name: 'Checking' }],
  payees: [{ id: 'p1', name: 'Bank' }],
  categories: [{ id: 'c1', name: 'Mortgage' }],
};

describe('fromRecurConfig', () => {
  it('maps day patterns, end and weekend handling back to the tool shape', () => {
    expect(
      fromRecurConfig({
        frequency: 'monthly',
        interval: 1,
        start: '2027-01-31',
        patterns: [
          { type: 'day', value: -1 },
          { type: 'TU', value: 2 },
        ],
        endMode: 'after_n_occurrences',
        endOccurrences: 12,
        skipWeekend: true,
        weekendSolveMode: 'before',
      })
    ).toEqual({
      frequency: 'monthly',
      interval: 1,
      start: '2027-01-31',
      monthDays: [-1],
      weekdayPatterns: [{ weekday: 'TU', nth: 2 }],
      endAfterOccurrences: 12,
      weekend: 'before',
    });
  });

  it('leaves out parts that are not set', () => {
    expect(fromRecurConfig({ frequency: 'weekly', start: '2027-01-04', endMode: 'never', skipWeekend: false })).toEqual(
      { frequency: 'weekly', interval: 1, start: '2027-01-04' }
    );
  });
});

describe('categoryIdFromRule', () => {
  it('reads the set-category action of a schedule rule', () => {
    const rule = {
      actions: [
        { op: 'link-schedule', value: 's1' },
        { op: 'set', field: 'category', value: 'c1' },
      ],
    } as unknown as RuleEntity;

    expect(categoryIdFromRule(rule)).toBe('c1');
  });

  it('returns null without a rule or a category action', () => {
    expect(categoryIdFromRule(undefined)).toBeNull();
    expect(categoryIdFromRule({ actions: [{ op: 'link-schedule', value: 's1' }] } as unknown as RuleEntity)).toBeNull();
  });
});

describe('toScheduleView', () => {
  it('names the account, payee and category and splits out a range', () => {
    const view = toScheduleView(
      {
        id: 's1',
        name: 'Mortgage',
        account: 'a1',
        payee: 'p1',
        amount: { num1: -130000, num2: -120000 },
        amountOp: 'isbetween',
        date: '2027-01-01',
        next_date: '2027-01-01',
        completed: false,
        posts_transaction: true,
      },
      'c1',
      refs
    );

    expect(view).toEqual({
      id: 's1',
      name: 'Mortgage',
      account: { id: 'a1', name: 'Checking' },
      payee: { id: 'p1', name: 'Bank' },
      category: { id: 'c1', name: 'Mortgage' },
      amountRange: { min: -130000, max: -120000 },
      amountOp: 'isbetween',
      date: '2027-01-01',
      nextDate: '2027-01-01',
      completed: false,
      postsTransaction: true,
    });
  });

  it('shows unknown IDs with a null name and the "null" placeholder as no payee', () => {
    const view = toScheduleView(
      { payee: 'null', account: 'gone', amount: -1, amountOp: 'is', date: '2027-01-01' },
      null,
      refs
    );

    expect(view.payee).toBeNull();
    expect(view.account).toEqual({ id: 'gone', name: null });
    expect(view.category).toBeNull();
  });
});

describe('upcomingDates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks Actual for the next dates of a recurrence', async () => {
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-31', '2027-02-28']);
    const config = { frequency: 'monthly' as const, start: '2027-01-31' };

    expect(await upcomingDates(config, 2, false)).toEqual(['2027-01-31', '2027-02-28']);
    expect(getUpcomingDates).toHaveBeenCalledWith(config, 2);
  });

  it('lists a one-off date only while it has not passed', async () => {
    expect(await upcomingDates('2027-01-10', 3, false, '2027-01-10')).toEqual(['2027-01-10']);
    expect(await upcomingDates('2027-01-09', 3, false, '2027-01-10')).toEqual([]);
  });

  it('lists nothing for a completed schedule', async () => {
    expect(await upcomingDates({ frequency: 'monthly', start: '2027-01-01' }, 3, true)).toEqual([]);
    expect(getUpcomingDates).not.toHaveBeenCalled();
  });
});

describe('localToday', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(localToday(new Date(2027, 0, 5, 23, 30))).toBe('2027-01-05');
  });
});
