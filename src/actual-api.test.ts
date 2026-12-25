import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@actual-app/api', () => ({
  init: vi.fn(),
  getBudgets: vi.fn(),
  downloadBudget: vi.fn(),
  sync: vi.fn(),
  shutdown: vi.fn(),
  getAccounts: vi.fn(),
  getAccountBalance: vi.fn(),
  aqlQuery: vi.fn(),
}));

import * as api from '@actual-app/api';
import {
  getAccounts,
  getAccountBalance,
  getReports,
  initActualApi,
  runAqlQueries,
  runAqlQuery,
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

  it('runAqlQuery returns the data field of the aqlQuery result', async () => {
    const q = vi.fn().mockReturnValue('built-query');
    vi.mocked(api.init).mockResolvedValue({ q } as never);
    vi.mocked(api.aqlQuery).mockResolvedValue({ data: [{ id: 'a' }] } as never);
    const build = vi.fn((factory: typeof q) => factory('transactions'));

    const result = await runAqlQuery(build as never);

    expect(result).toEqual([{ id: 'a' }]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(build).toHaveBeenCalledWith(q);
    expect(api.aqlQuery).toHaveBeenCalledWith('built-query');
  });

  it('runAqlQuery propagates aqlQuery errors', async () => {
    vi.mocked(api.init).mockResolvedValue({ q: vi.fn() } as never);
    vi.mocked(api.aqlQuery).mockRejectedValue(new Error('Field "nope" does not exist'));

    await expect(runAqlQuery(() => undefined as never)).rejects.toThrow('Field "nope" does not exist');
  });

  it('runAqlQueries runs every query inside one connection operation, in order', async () => {
    const q = vi.fn((table: string) => table);
    vi.mocked(api.init).mockResolvedValue({ q } as never);
    vi.mocked(api.aqlQuery).mockImplementation(async (query) => ({ data: `${String(query)}-data` }) as never);
    const run = vi.spyOn(getActualConnection(), 'run');

    const result = await runAqlQueries([(f) => f('first') as never, (f) => f('second') as never]);

    expect(result).toEqual(['first-data', 'second-data']);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
