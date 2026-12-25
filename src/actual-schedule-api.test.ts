import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@actual-app/api', () => ({
  getSchedules: vi.fn(),
  getRules: vi.fn(),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  updateRule: vi.fn(),
  aqlQuery: vi.fn(),
  getScheduleDates: vi.fn(),
}));

const fakeLib = {
  send: vi.fn(),
  q: vi.fn(),
};

/** In-memory transactions: transaction ID -> linked schedule ID. */
const txnTable = new Map<string, string | null>();
/** Transfers in txnTable: transaction ID -> ID of the other side. */
const transfers = new Map<string, string>();

/** Makes the fake query/aqlQuery/send behave like Actual over txnTable. */
function useFakeTransactions(failSend: (id: string, schedule: string | null) => Error | null = () => null): void {
  fakeLib.q.mockImplementation(() => {
    const query = { ids: [] as string[], filter: vi.fn(), select: vi.fn(), options: vi.fn() };
    query.filter.mockImplementation((f: { id: { $oneof: string[] } }) => {
      query.ids = f.id.$oneof;
      return query;
    });
    query.select.mockReturnValue(query);
    query.options.mockReturnValue(query);
    return query;
  });
  vi.mocked(api.aqlQuery).mockImplementation((async (query: { ids: string[] }) => ({
    data: query.ids
      .filter((id) => txnTable.has(id))
      .map((id) => ({
        id,
        schedule: txnTable.get(id) ?? null,
        ...(transfers.has(id) && { transfer_id: transfers.get(id) }),
      })),
  })) as never);
  fakeLib.send.mockImplementation(async (name: string, args: { id: string; schedule: string | null }) => {
    if (name !== 'transaction-update') return undefined;
    const err = failSend(args.id, args.schedule);
    if (err) throw err;
    txnTable.set(args.id, args.schedule);
    return {};
  });
}
vi.mock('./integrations/actual/connection.js', () => ({
  getActualConnection: () => ({ run: (operation: (lib: unknown) => Promise<unknown>) => operation(fakeLib) }),
}));

import * as api from '@actual-app/api';
import {
  createSchedule,
  getNextScheduleDate,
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

const recurrence = { frequency: 'monthly' as const, start: '2020-01-01' };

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
    txnTable.clear();
    transfers.clear();
    txnTable.set('t1', null);
    txnTable.set('t2', null);
    useFakeTransactions();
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
    expect(fakeLib.send).toHaveBeenCalledWith('transaction-update', { id: 't1', schedule: 's1' });
    expect(txnTable.get('t1')).toBe('s1');
  });

  it('checks links again inside the queued create, before creating anything', async () => {
    // Another call linked t1 after the tool's own check.
    txnTable.set('t1', 'other');

    await expect(createSchedule(newSchedule, { linkTransactionIds: ['t1'] })).rejects.toThrow(
      'Already linked to another schedule: t1 (schedule other)'
    );
    expect(api.createSchedule).not.toHaveBeenCalled();
    expect(txnTable.get('t1')).toBe('other');
  });

  it('fails when a link write does not stick', async () => {
    fakeLib.send.mockResolvedValue({});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(createSchedule(newSchedule, { linkTransactionIds: ['t1'] })).rejects.toThrow(
      'Could not link transaction t1'
    );
    expect(api.deleteSchedule).toHaveBeenCalledWith('s1');
  });

  it('deletes the new schedule and unlinks transactions when a follow-up step fails', async () => {
    useFakeTransactions((id, schedule) => (id === 't2' && schedule ? new Error('transaction locked') : null));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(createSchedule(newSchedule, { linkTransactionIds: ['t1', 't2'] })).rejects.toThrow(
      /^transaction locked$/
    );

    expect(fakeLib.send).toHaveBeenCalledWith('transaction-update', { id: 't1', schedule: null });
    expect(txnTable.get('t1')).toBeNull();
    expect(api.deleteSchedule).toHaveBeenCalledWith('s1');
  });

  it('still deletes the schedule when an unlink fails, and names what was left behind', async () => {
    useFakeTransactions((id, schedule) =>
      (id === 't2' && schedule) || (id === 't1' && !schedule) ? new Error('locked') : null
    );
    vi.mocked(api.deleteSchedule).mockRejectedValueOnce(new Error('busy'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const failure = createSchedule(newSchedule, { linkTransactionIds: ['t1', 't2'] });

    await expect(failure).rejects.toThrow('transaction t1 may still be linked to schedule s1');
    await expect(failure).rejects.toThrow('schedule s1 was not deleted');
    expect(api.deleteSchedule).toHaveBeenCalledWith('s1');
  });

  it('checks links again inside the queued update, allowing ones already on this schedule', async () => {
    txnTable.set('t1', 'other');
    await expect(updateSchedule('s1', { name: 'X' }, { linkTransactionIds: ['t1'] })).rejects.toThrow(
      'Already linked to another schedule'
    );
    expect(api.updateSchedule).not.toHaveBeenCalled();

    txnTable.set('t1', 's1');
    await updateSchedule('s1', { name: 'X' }, { linkTransactionIds: ['t1'] });
    expect(api.updateSchedule).toHaveBeenCalledWith('s1', { name: 'X' });
  });

  it('refuses a transfer whose other side is linked to another schedule', async () => {
    txnTable.set('t2', 'other');
    transfers.set('t1', 't2');

    await expect(createSchedule(newSchedule, { linkTransactionIds: ['t1'] })).rejects.toThrow(
      't1 (other side t2, schedule other)'
    );
    expect(api.createSchedule).not.toHaveBeenCalled();

    txnTable.set('t2', 's1');
    await updateSchedule('s1', {}, { linkTransactionIds: ['t1'] });
    expect(txnTable.get('t1')).toBe('s1');
  });

  it('removes the category action and skips the field update when no fields change', async () => {
    await updateSchedule('s1', {}, { categoryId: null });

    expect(api.updateSchedule).not.toHaveBeenCalled();
    expect(api.updateRule).toHaveBeenCalledWith({ ...scheduleRule, actions: [{ op: 'link-schedule', value: 's1' }] });
  });

  it('fails clearly when the schedule has no rule, saying part may be saved', async () => {
    vi.mocked(api.getRules).mockResolvedValue([] as never);

    const failure = updateSchedule('s1', { name: 'X' }, { categoryId: 'c1' });
    await expect(failure).rejects.toThrow('has no rule');
    await expect(failure).rejects.toThrow('Part of the update to schedule s1 may be saved');
    expect(api.updateSchedule).toHaveBeenCalledWith('s1', { name: 'X' });
  });

  it("keeps the message of Actual's structured errors when an update fails partway", async () => {
    vi.mocked(api.updateRule).mockRejectedValueOnce({ type: 'APIError', message: 'Failed updating the rule' });

    await expect(updateSchedule('s1', { name: 'X' }, { categoryId: 'c1' })).rejects.toThrow(
      /^Failed updating the rule\. Part of the update/
    );
  });

  it('keeps only rules that link a schedule', async () => {
    const rules = await getScheduleRules();

    expect([...rules.keys()]).toEqual(['r1']);
  });

  it('lists upcoming dates from today', async () => {
    vi.mocked(api.getScheduleDates).mockResolvedValue(['2027-01-01']);

    expect(await getUpcomingDates(recurrence, 3)).toEqual(['2027-01-01']);
    expect(api.getScheduleDates).toHaveBeenCalledWith(recurrence, { count: 3 });
  });

  it.each([
    ['moved back before today by the weekend rule', ['2027-01-01'], ['2027-02-03'], '2027-01-01'],
    ['moved forward onto today by the weekend rule', ['2027-01-11'], ['2027-01-04'], '2027-01-04'],
    ['the only one left', [], ['2027-01-04'], '2027-01-04'],
  ])('takes the next date Actual stores: %s', async (_case, picker, upcoming, expected) => {
    fakeLib.send.mockResolvedValue(picker);
    vi.mocked(api.getScheduleDates).mockResolvedValue(upcoming);

    expect(await getNextScheduleDate(recurrence)).toBe(expected);
  });

  it('falls back to the last date of an ended recurrence, and keeps a one-off date', async () => {
    fakeLib.send.mockResolvedValue([]);
    vi.mocked(api.getScheduleDates).mockImplementation(async (_date, options) =>
      options?.start ? ['2020-01-01', '2020-02-01'] : []
    );

    expect(await getNextScheduleDate(recurrence)).toBe('2020-02-01');
    expect(await getNextScheduleDate('2020-01-01')).toBe('2020-01-01');
  });

  it('queries transactions by ID only when there are IDs', async () => {
    vi.mocked(api.aqlQuery).mockClear();
    expect(await getTransactionsByIds([])).toEqual([]);
    expect(api.aqlQuery).not.toHaveBeenCalled();

    expect(await getTransactionsByIds(['t1', 'missing'])).toEqual([{ id: 't1', schedule: null }]);
    expect(api.aqlQuery).toHaveBeenCalledTimes(1);
  });
});
