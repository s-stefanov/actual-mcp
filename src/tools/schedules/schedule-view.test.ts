import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../actual-schedule-api.js', () => ({
  getUpcomingDates: vi.fn(),
}));

import { getUpcomingDates } from '../../actual-schedule-api.js';
import type { RuleEntity } from '@actual-app/core/types/models';
import {
  categoryIdFromRule,
  fromRecurConfig,
  localToday,
  previewNextDate,
  sameConditionValue,
  toScheduleView,
  upcomingDates,
} from './schedule-view.js';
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

  it('asks Actual for the next dates of a recurrence, with two spare', async () => {
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    const config = { frequency: 'monthly' as const, start: '2027-01-31' };

    expect(await upcomingDates(config, 2, { today: '2027-01-01' })).toEqual(['2027-01-31', '2027-02-28']);
    expect(getUpcomingDates).toHaveBeenCalledWith(config, 4);
  });

  it('drops a date moved back before today by the weekend rule', async () => {
    // Saturday 2027-01-02 moved back ("before") to Friday 2027-01-01, asked on that Saturday.
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-01', '2027-01-08', '2027-01-15']);
    const config = {
      frequency: 'weekly' as const,
      start: '2027-01-02',
      skipWeekend: true,
      weekendSolveMode: 'before' as const,
    };

    expect(await upcomingDates(config, 2, { today: '2027-01-02' })).toEqual(['2027-01-08', '2027-01-15']);
  });

  it('adds back the stored next date that a forward weekend move hides', async () => {
    // Sunday 2027-01-03 moved forward ("after") to Monday 2027-01-04, asked on that Monday:
    // Actual's handler starts at the 4th and skips it, the stored next date still has it.
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-11', '2027-01-18', '2027-01-25']);
    const config = {
      frequency: 'weekly' as const,
      start: '2027-01-03',
      skipWeekend: true,
      weekendSolveMode: 'after' as const,
    };

    expect(await upcomingDates(config, 2, { today: '2027-01-04', nextDate: '2027-01-04' })).toEqual([
      '2027-01-04',
      '2027-01-11',
    ]);
    // A stored next date in the past is ignored.
    expect(await upcomingDates(config, 1, { today: '2027-01-05', nextDate: '2027-01-04' })).toEqual(['2027-01-11']);
  });

  it('fetches more when weekend moves merge dates, until the count is reached', async () => {
    // Daily from Saturday 2027-01-09 with "after": Sat, Sun and Mon all become Monday the 11th.
    const shiftAfter = (iso: string): string => {
      const d = new Date(`${iso}T00:00:00Z`);
      const add = d.getUTCDay() === 6 ? 2 : d.getUTCDay() === 0 ? 1 : 0;
      d.setUTCDate(d.getUTCDate() + add);
      return d.toISOString().slice(0, 10);
    };
    vi.mocked(getUpcomingDates).mockImplementation(async (_config, n) =>
      Array.from({ length: n }, (_, i) => shiftAfter(new Date(Date.UTC(2027, 0, 9 + i)).toISOString().slice(0, 10)))
    );
    const config = {
      frequency: 'daily' as const,
      start: '2027-01-09',
      skipWeekend: true,
      weekendSolveMode: 'after' as const,
    };

    const dates = await upcomingDates(config, 12, { today: '2027-01-09' });

    expect(dates).toHaveLength(12);
    expect(dates.slice(0, 3)).toEqual(['2027-01-11', '2027-01-12', '2027-01-13']);
    expect(new Set(dates).size).toBe(12);
    expect(vi.mocked(getUpcomingDates).mock.calls.map((call) => call[1])).toEqual([14, 28]);
  });

  it('stops when the recurrence runs out', async () => {
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-11', '2027-01-11']);
    const config = {
      frequency: 'daily' as const,
      start: '2027-01-09',
      endMode: 'after_n_occurrences' as const,
      endOccurrences: 2,
    };

    expect(await upcomingDates(config, 5, { today: '2027-01-01' })).toEqual(['2027-01-11']);
    expect(getUpcomingDates).toHaveBeenCalledTimes(1);
  });

  it('lists a one-off date only while it has not passed', async () => {
    expect(await upcomingDates('2027-01-10', 3, { today: '2027-01-10' })).toEqual(['2027-01-10']);
    expect(await upcomingDates('2027-01-09', 3, { today: '2027-01-10' })).toEqual([]);
  });

  it('lists nothing for a completed schedule', async () => {
    expect(await upcomingDates({ frequency: 'monthly', start: '2027-01-01' }, 3, { completed: true })).toEqual([]);
    expect(getUpcomingDates).not.toHaveBeenCalled();
  });
});

describe('previewNextDate', () => {
  it('uses a one-off date as is, and the first date Actual gives a recurrence', async () => {
    expect(await previewNextDate('2027-02-01')).toBe('2027-02-01');

    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-03-01']);
    expect(await previewNextDate({ frequency: 'monthly', start: '2027-03-01' })).toBe('2027-03-01');
    expect(getUpcomingDates).toHaveBeenLastCalledWith({ frequency: 'monthly', start: '2027-03-01' }, 1);
  });

  it('keeps a date moved back before today, as Actual stores it', async () => {
    // Asked on Saturday 2027-01-02: Sunday the 3rd moves back to Friday the 1st.
    vi.mocked(getUpcomingDates).mockResolvedValue(['2027-01-01']);
    expect(await previewNextDate({ frequency: 'monthly', start: '2027-01-03' })).toBe('2027-01-01');
  });

  it('gives null when the recurrence has no occurrence left', async () => {
    vi.mocked(getUpcomingDates).mockResolvedValue([]);
    expect(await previewNextDate({ frequency: 'monthly', start: '2020-01-01' })).toBeNull();
  });
});

describe('sameConditionValue', () => {
  it('compares deeply and ignores key order', () => {
    expect(sameConditionValue({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(sameConditionValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameConditionValue([1, 2], [2, 1])).toBe(false);
    expect(sameConditionValue('2027-01-01', '2027-01-01')).toBe(true);
    expect(sameConditionValue(null, {})).toBe(false);
  });
});

describe('localToday', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(localToday(new Date(2027, 0, 5, 23, 30))).toBe('2027-01-05');
  });
});
