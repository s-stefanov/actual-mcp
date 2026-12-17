import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@actual-app/api', () => ({
  init: vi.fn(),
  getBudgets: vi.fn(),
  downloadBudget: vi.fn(),
  sync: vi.fn(),
  shutdown: vi.fn(),
  getAccounts: vi.fn(),
  getAccountBalance: vi.fn(),
}));

import * as api from '@actual-app/api';
import {
  getAccounts,
  getAccountBalance,
  getReports,
  initActualApi,
  runBankSync,
  shutdownActualApi,
} from './actual-api.js';
import { getActualConnection, resetActualConnectionForTests } from './integrations/actual/connection.js';

describe('initActualApi syncing', () => {
  beforeEach(async () => {
    resetActualConnectionForTests();
    vi.clearAllMocks();
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'budget-1', cloudFileId: 'cloud-1' }] as never);
    vi.mocked(api.sync).mockResolvedValue(undefined as never);
    process.env.ACTUAL_SERVER_URL = 'https://example.invalid';
    process.env.ACTUAL_PASSWORD = 'secret';
    delete process.env.ACTUAL_SYNC_TTL_MS;
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await shutdownActualApi();
  });

  it('downloads the budget once and does not sync on the first call', async () => {
    await initActualApi();

    expect(api.downloadBudget).toHaveBeenCalledTimes(1);
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('does not re-download the budget on later calls', async () => {
    await initActualApi();
    vi.advanceTimersByTime(120_000);
    await initActualApi();

    expect(api.downloadBudget).toHaveBeenCalledTimes(1);
  });

  it('syncs once the data is older than the TTL', async () => {
    await initActualApi();

    vi.advanceTimersByTime(30_000);
    await initActualApi();
    expect(api.sync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(31_000);
    await initActualApi();
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it('honours ACTUAL_SYNC_TTL_MS', async () => {
    process.env.ACTUAL_SYNC_TTL_MS = '0';
    await initActualApi();

    await initActualApi();
    await initActualApi();
    expect(api.sync).toHaveBeenCalledTimes(2);
  });

  it('never syncs when ACTUAL_SYNC_TTL_MS is negative', async () => {
    process.env.ACTUAL_SYNC_TTL_MS = '-1';
    await initActualApi();

    vi.advanceTimersByTime(600_000);
    await initActualApi();
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('keeps serving when a sync fails', async () => {
    await initActualApi();
    vi.mocked(api.sync).mockRejectedValueOnce(new Error('server unreachable'));

    vi.advanceTimersByTime(61_000);
    await expect(initActualApi()).resolves.toBeUndefined();
  });
});

describe('actual-api wrappers delegate through the connection', () => {
  beforeEach(() => {
    resetActualConnectionForTests();
    vi.clearAllMocks();
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'budget-1', cloudFileId: 'cloud-1' }] as never);
    vi.mocked(api.sync).mockResolvedValue(undefined as never);
    process.env.ACTUAL_SERVER_URL = 'https://example.invalid';
    process.env.ACTUAL_PASSWORD = 'secret';
    delete process.env.ACTUAL_SYNC_TTL_MS;
  });

  afterEach(() => resetActualConnectionForTests());

  it('getAccounts ensures init then calls api.getAccounts once', async () => {
    vi.mocked(api.getAccounts).mockResolvedValue([{ id: 'a1', name: 'Checking' }] as never);

    const result = await getAccounts();

    expect(api.init).toHaveBeenCalledTimes(1);
    expect(api.getAccounts).toHaveBeenCalledTimes(1);
    expect(result).toEqual([{ id: 'a1', name: 'Checking' }]);
  });

  it('getAccountBalance passes accountId and cutoff through to api', async () => {
    vi.mocked(api.getAccountBalance).mockResolvedValue(12345 as never);
    const cutoff = new Date('2026-02-28');

    const balance = await getAccountBalance('a1', cutoff);

    expect(api.getAccountBalance).toHaveBeenCalledWith('a1', cutoff);
    expect(balance).toBe(12345);
  });

  it('getReports uses the initialized handle in one queued operation', async () => {
    const send = vi.fn().mockResolvedValue([{ id: 'report-1' }]);
    vi.mocked(api.init).mockResolvedValue({ send } as never);
    const run = vi.spyOn(getActualConnection(), 'run');

    await expect(getReports()).resolves.toEqual([{ id: 'report-1' }]);

    expect(run).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('report/get', undefined);
  });

  describe('runBankSync', () => {
    const account = (
      id: string,
      offbudget: number,
      source: string | null,
      extra: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
      id,
      offbudget,
      closed: 0,
      account_id: source && `ext-${id}`,
      bankId: source && 'bank',
      account_sync_source: source,
      ...extra,
    });
    const accounts = [
      account('on-sf', 0, 'simpleFin'),
      account('on-gc', 0, 'goCardless'),
      account('on-manual', 0, null),
      account('on-closed', 0, 'simpleFin', { closed: 1 }),
      account('off-sf', 1, 'simpleFin'),
    ];
    const synced = (
      newTransactions: string[],
      matchedTransactions: string[] = [],
      errors: unknown[] = []
    ): Record<string, unknown> => ({
      newTransactions,
      matchedTransactions,
      updatedAccounts: [],
      errors,
    });
    let replies: Record<string, unknown>;
    let send: ReturnType<typeof vi.fn>;
    const syncCalls = (): unknown[][] => send.mock.calls.filter(([name]) => name !== 'accounts-get');

    beforeEach(() => {
      replies = {
        'accounts-get': accounts,
        'simplefin-batch-sync': [{ accountId: 'x', res: synced(['t1'], ['m1']) }],
        'accounts-bank-sync': synced(['t2']),
      };
      send = vi.fn(async (name: string) => replies[name]);
      vi.mocked(api.init).mockResolvedValue({ send } as never);
    });

    it('resolves onbudget to the open linked on-budget accounts', async () => {
      await expect(runBankSync('onbudget')).resolves.toEqual({
        accountsSynced: 2,
        newTransactions: 2,
        matchedTransactions: 1,
      });
      expect(syncCalls()).toEqual([
        ['simplefin-batch-sync', { ids: ['on-sf'] }],
        ['accounts-bank-sync', { ids: ['on-gc'] }],
      ]);
    });

    it('never sends an empty id list, which Actual reads as every account', async () => {
      await expect(runBankSync('offbudget')).resolves.toMatchObject({ accountsSynced: 1 });
      expect(syncCalls()).toEqual([['simplefin-batch-sync', { ids: ['off-sf'] }]]);
    });

    it('syncs a single SimpleFIN account without the batch request', async () => {
      await expect(runBankSync('on-sf')).resolves.toMatchObject({ accountsSynced: 1, newTransactions: 1 });
      expect(syncCalls()).toEqual([['accounts-bank-sync', { ids: ['on-sf'] }]]);
    });

    it('syncs every open linked account when no target is given', async () => {
      await expect(runBankSync()).resolves.toMatchObject({ accountsSynced: 3, newTransactions: 2 });
      expect(syncCalls()).toEqual([
        ['simplefin-batch-sync', { ids: ['on-sf', 'off-sf'] }],
        ['accounts-bank-sync', { ids: ['on-gc'] }],
      ]);
    });

    it('does nothing when no target is given and no account is linked', async () => {
      replies['accounts-get'] = [account('on-manual', 0, null)];
      await expect(runBankSync()).resolves.toMatchObject({ accountsSynced: 0 });
      expect(syncCalls()).toEqual([]);
    });

    it.each(['no-such-id', 'on-manual', 'on-closed'])('rejects %s instead of reporting success', async (id) => {
      await expect(runBankSync(id)).rejects.toThrow('nothing was synced');
      expect(syncCalls()).toEqual([]);
    });

    it('rejects a group with no linked accounts', async () => {
      replies['accounts-get'] = [account('on-manual', 0, null)];
      await expect(runBankSync('onbudget')).rejects.toThrow('nothing was synced');
      expect(syncCalls()).toEqual([]);
    });

    it('surfaces returned account errors, without repeating identical ones', async () => {
      const failed = { accountId: 'x', res: synced([], [], [{ message: 'Failed syncing.' }]) };
      replies['simplefin-batch-sync'] = [failed, failed];
      await expect(runBankSync('offbudget')).rejects.toThrow(/^Failed syncing\.$/);
    });
  });
});
