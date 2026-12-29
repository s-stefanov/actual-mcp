import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../actual-schedule-api.js', async (importOriginal) => ({
  // Reason: keep the real findLinkProblem; only the budget read is faked.
  ...(await importOriginal<typeof import('../../actual-schedule-api.js')>()),
  getTransactionsByIds: vi.fn(),
}));

import { getTransactionsByIds, type LinkableTransaction } from '../../actual-schedule-api.js';
import { checkLinkableTransactions } from './link-transactions.js';

const txn = (id: string, schedule: string | null = null): LinkableTransaction => ({
  id,
  account: 'a1',
  date: '2027-01-01',
  amount: -1000,
  payee: 'p1',
  schedule,
});

describe('checkLinkableTransactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('accepts unlinked transactions and ones already linked to this schedule, once each', async () => {
    vi.mocked(getTransactionsByIds).mockResolvedValue([txn('t1'), txn('t2', 's1')]);

    const result = await checkLinkableTransactions(['t1', 't2', 't1'], 's1');

    expect('transactions' in result && result.transactions).toHaveLength(2);
    expect(getTransactionsByIds).toHaveBeenCalledWith(['t1', 't2']);
  });

  it('reports transactions that do not exist', async () => {
    vi.mocked(getTransactionsByIds).mockResolvedValue([txn('t1')]);

    const result = await checkLinkableTransactions(['t1', 'nope'], null);

    expect('error' in result && result.error).toBe('No transaction with ID nope');
  });

  it('refuses a transaction linked to another schedule', async () => {
    vi.mocked(getTransactionsByIds).mockResolvedValue([txn('t1', 'other')]);

    const result = await checkLinkableTransactions(['t1'], 's1');

    expect('error' in result && result.error).toContain('t1 (schedule other)');
  });
});
