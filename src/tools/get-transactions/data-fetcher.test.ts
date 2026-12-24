import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../core/data/fetch-accounts.js', () => ({
  fetchAllAccounts: vi.fn(),
}));
vi.mock('../../core/data/fetch-transactions.js', () => ({
  fetchAllTransactions: vi.fn(),
  fetchTransactionsForAccount: vi.fn(),
}));
vi.mock('../../core/data/fetch-categories.js', () => ({
  fetchAllCategories: vi.fn(),
  fetchAllCategoryGroups: vi.fn(),
}));
vi.mock('../../actual-api.js', () => ({ runAqlQuery: vi.fn() }));

import { runAqlQuery } from '../../actual-api.js';
import { fetchAllAccounts } from '../../core/data/fetch-accounts.js';
import { fetchAllCategories, fetchAllCategoryGroups } from '../../core/data/fetch-categories.js';
import { fetchAllTransactions, fetchTransactionsForAccount } from '../../core/data/fetch-transactions.js';
import type { Account } from '../../core/types/domain.js';
import { GetTransactionsDataFetcher } from './data-fetcher.js';
import type { ParsedGetTransactionsInput } from './input-parser.js';

type Call = [string, ...unknown[]];

/** Each runAqlQuery call builds against a fake `q` that records its chain; resolves the next queued result. */
function recordQueries(...results: unknown[]): Call[][] {
  const queries: Call[][] = [];
  vi.mocked(runAqlQuery).mockImplementation(async (build) => {
    const calls: Call[] = [];
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const method of ['filter', 'options', 'select', 'orderBy', 'limit', 'offset']) {
      chain[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return chain;
      };
    }
    build(((...args: unknown[]) => {
      calls.push(['q', ...args]);
      return chain;
    }) as never);
    queries.push(calls);
    return results[queries.length - 1] as never;
  });
  return queries;
}

const input = (overrides: Partial<ParsedGetTransactionsInput>): ParsedGetTransactionsInput => ({
  uncategorized: false,
  limit: 100,
  offset: 0,
  ...overrides,
});

const accounts: Account[] = [
  { id: 'checking', name: 'Checking' },
  { id: 'loan', name: 'Loan', offbudget: true },
];
const start = '2026-01-01';
const end = '2026-03-31';

describe('GetTransactionsDataFetcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchAllAccounts).mockResolvedValue(accounts);
    vi.mocked(fetchAllTransactions).mockResolvedValue([]);
    vi.mocked(fetchTransactionsForAccount).mockResolvedValue([]);
    vi.mocked(fetchAllCategories).mockResolvedValue([
      { id: 'groc', name: 'Groceries', group_id: 'g-every' },
      { id: 'fast', name: 'Fast Food', group_id: 'g-every' },
      { id: 'pet', name: 'Pet Food', group_id: 'g-every' },
      { id: 'c1', name: 'Gifts', group_id: 'g-personal' },
      { id: 'c2', name: 'Gifts', group_id: 'g-holidays' },
    ]);
    vi.mocked(fetchAllCategoryGroups).mockResolvedValue([
      { id: 'g-every', name: 'Everyday' },
      { id: 'g-personal', name: 'Personal' },
      { id: 'g-holidays', name: 'Holidays' },
    ]);
  });

  it('fetches a single account when accountId is provided', async () => {
    await new GetTransactionsDataFetcher().fetch('checking', start, end);

    expect(fetchTransactionsForAccount).toHaveBeenCalledWith('checking', start, end);
    expect(fetchAllTransactions).not.toHaveBeenCalled();
  });

  it('fetches across all accounts, including off-budget, when accountId is omitted', async () => {
    await new GetTransactionsDataFetcher().fetch(undefined, start, end);

    expect(fetchAllTransactions).toHaveBeenCalledWith(accounts, start, end);
    expect(fetchTransactionsForAccount).not.toHaveBeenCalled();
  });

  describe('resolveCategoryId', () => {
    it('returns categoryId as is without fetching categories', async () => {
      await expect(new GetTransactionsDataFetcher().resolveCategoryId(input({ categoryId: 'x' }))).resolves.toBe('x');
      expect(fetchAllCategories).not.toHaveBeenCalled();
    });

    it('returns undefined without category inputs and fetches nothing', async () => {
      await expect(new GetTransactionsDataFetcher().resolveCategoryId(input({}))).resolves.toBeUndefined();
      expect(fetchAllCategories).not.toHaveBeenCalled();
    });

    it('matches the exact name ignoring case and surrounding spaces', async () => {
      const fetcher = new GetTransactionsDataFetcher();

      await expect(fetcher.resolveCategoryId(input({ categoryName: ' groceries ' }))).resolves.toBe('groc');
    });

    it('does not match a partial name', async () => {
      await expect(new GetTransactionsDataFetcher().resolveCategoryId(input({ categoryName: 'Food' }))).rejects.toThrow(
        'No category named "Food". Use get-grouped-categories to see category names.'
      );
    });

    it('rejects a name shared by two groups, listing each match', async () => {
      const promise = new GetTransactionsDataFetcher().resolveCategoryId(input({ categoryName: 'Gifts' }));

      await expect(promise).rejects.toThrow(
        'Category name "Gifts" is ambiguous: Personal / Gifts (c1), Holidays / Gifts (c2). Use categoryId instead.'
      );
    });
  });

  describe('fetchPage', () => {
    it('builds the grouped page query in Actual account-view order', async () => {
      const queries = recordQueries([], []);

      await new GetTransactionsDataFetcher().fetchPage({ account: 'a' }, 100, 200);

      expect(queries[0]).toEqual([
        ['q', 'transactions'],
        ['filter', { account: 'a' }],
        ['options', { splits: 'grouped' }],
        ['select', ['*', { payee_name: 'payee.name' }, { category_name: 'category.name' }]],
        ['orderBy', [{ date: 'desc' }, 'starting_balance_flag', { sort_order: 'desc' }]],
        ['limit', 100],
        ['offset', 200],
      ]);
    });

    it('counts top-level rows with the same grouped query and no paging', async () => {
      const groups = [{ id: 't1' }, { id: 's1', subtransactions: [{ id: 's1a' }, { id: 's1b' }] }, { id: 't2' }];
      const queries = recordQueries([], groups);

      const page = await new GetTransactionsDataFetcher().fetchPage({ category: 'groc' }, 100, 0);

      expect(queries[1]).toEqual([
        ['q', 'transactions'],
        ['filter', { category: 'groc' }],
        ['options', { splits: 'grouped' }],
        ['select', ['id']],
      ]);
      expect(page.total).toBe(3);
    });

    it('returns grouped splits whole', async () => {
      const split = {
        id: 's1',
        amount: -5000,
        subtransactions: [
          { id: 's1a', amount: -3000, category_name: 'Groceries' },
          { id: 's1b', amount: -2000, category_name: 'Dining', _unmatched: true },
        ],
      };
      recordQueries([split], [{ id: 's1' }]);

      const page = await new GetTransactionsDataFetcher().fetchPage({ category: 'groc' }, 100, 0);

      expect(page.transactions[0].subtransactions).toHaveLength(2);
      expect(page.total).toBe(1);
    });
  });
});
