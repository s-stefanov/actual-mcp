import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@actual-app/api', () => ({
  getSchedules: vi.fn(),
  getRules: vi.fn(),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  updateRule: vi.fn(),
  updateTransaction: vi.fn(),
  aqlQuery: vi.fn(),
}));

const fakeLib = {
  send: vi.fn(),
  q: vi.fn(),
};
vi.mock('./integrations/actual/connection.js', () => ({
  getActualConnection: () => ({ run: (operation: (lib: unknown) => Promise<unknown>) => operation(fakeLib) }),
}));

import * as api from '@actual-app/api';
import {
  createSchedule,
  getScheduleRules,
  getTransactionsByIds,
  getUpcomingDates,
  updateSchedule,
  type NewSchedule,
} from './actual-schedule-api.js';

const newSchedule: NewSchedule = {
  name: 'Rent',
  account: 'a1',
  payee: 'p1',
  amount: -100000,
  amountOp: 'is',
  date: '2027-01-01',
  posts_transaction: false,
};

const scheduleRule = {
  id: 'r1',
  stage: null,
  conditionsOp: 'and',
  conditions: [],
  actions: [
    { op: 'link-schedule', value: 's1' },
    { op: 'set', field: 'category', value: 'old' },
  ],
};

describe('actual-schedule-api', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.createSchedule).mockResolvedValue('s1');
    vi.mocked(api.getSchedules).mockResolvedValue([{ ...newSchedule, id: 's1', rule: 'r1' }]);
    vi.mocked(api.getRules).mockResolvedValue([
      scheduleRule,
      {
        id: 'r9',
        stage: null,
        conditionsOp: 'and',
        conditions: [],
        actions: [{ op: 'set', field: 'notes', value: 'x' }],
      },
    ] as never);
  });

  it('creates a schedule, replaces the category action and links transactions', async () => {
    const id = await createSchedule(newSchedule, { categoryId: 'c1', linkTransactionIds: ['t1'] });

    expect(id).toBe('s1');
    expect(api.updateRule).toHaveBeenCalledWith({
      ...scheduleRule,
      actions: [
        { op: 'link-schedule', value: 's1' },
        { op: 'set', field: 'category', value: 'c1' },
      ],
    });
    expect(api.updateTransaction).toHaveBeenCalledWith('t1', { schedule: 's1' });
  });

  it('deletes the new schedule and unlinks transactions when a follow-up step fails', async () => {
    vi.mocked(api.updateTransaction).mockResolvedValueOnce(undefined as never);
    vi.mocked(api.updateTransaction).mockRejectedValueOnce(new Error('transaction locked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(createSchedule(newSchedule, { linkTransactionIds: ['t1', 't2'] })).rejects.toThrow(
      'transaction locked'
    );

    expect(api.updateTransaction).toHaveBeenCalledWith('t1', { schedule: null });
    expect(api.deleteSchedule).toHaveBeenCalledWith('s1');
  });

  it('removes the category action and skips the field update when no fields change', async () => {
    await updateSchedule('s1', {}, { categoryId: null });

    expect(api.updateSchedule).not.toHaveBeenCalled();
    expect(api.updateRule).toHaveBeenCalledWith({ ...scheduleRule, actions: [{ op: 'link-schedule', value: 's1' }] });
  });

  it('fails clearly when the schedule has no rule', async () => {
    vi.mocked(api.getRules).mockResolvedValue([] as never);

    await expect(updateSchedule('s1', { name: 'X' }, { categoryId: 'c1' })).rejects.toThrow('has no rule');
    expect(api.updateSchedule).toHaveBeenCalledWith('s1', { name: 'X' });
  });

  it('keeps only rules that link a schedule', async () => {
    const rules = await getScheduleRules();

    expect([...rules.keys()]).toEqual(['r1']);
  });

  it('reads upcoming dates through the internal handler', async () => {
    fakeLib.send.mockResolvedValue(['2027-01-01']);
    const config = { frequency: 'monthly' as const, start: '2027-01-01' };

    expect(await getUpcomingDates(config, 3)).toEqual(['2027-01-01']);
    expect(fakeLib.send).toHaveBeenCalledWith('schedule/get-upcoming-dates', { config, count: 3 });
  });

  it('queries transactions by ID only when there are IDs', async () => {
    expect(await getTransactionsByIds([])).toEqual([]);
    expect(api.aqlQuery).not.toHaveBeenCalled();

    const query = { filter: vi.fn(), select: vi.fn(), options: vi.fn() };
    query.filter.mockReturnValue(query);
    query.select.mockReturnValue(query);
    query.options.mockReturnValue(query);
    fakeLib.q.mockReturnValue(query);
    vi.mocked(api.aqlQuery).mockResolvedValue({ data: [{ id: 't1' }] });

    expect(await getTransactionsByIds(['t1'])).toEqual([{ id: 't1' }]);
    expect(query.filter).toHaveBeenCalledWith({ id: { $oneof: ['t1'] } });
  });
});
