import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../actual-api.js', () => ({ runAqlQueries: vi.fn() }));
vi.mock('../../core/data/fetch-categories.js', () => ({
  fetchAllCategories: vi.fn(),
  fetchAllCategoryGroups: vi.fn(),
}));

import { runAqlQueries } from '../../actual-api.js';
import { fetchAllCategories } from '../../core/data/fetch-categories.js';
import { handler, schema } from './index.js';

type Call = [string, ...unknown[]];

/** Queue [page, idRows] results; record every query's chained calls. */
function recordQueries(page: unknown[], idRows: unknown[]): Call[][] {
  const queries: Call[][] = [];
  const results = [page, idRows];
  vi.mocked(runAqlQueries).mockImplementation(async (builds) =>
    builds.map((build) => {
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
      return results[queries.length - 1];
    })
  );
  return queries;
}

const textOf = (result: Awaited<ReturnType<typeof handler>>): string => (result.content[0] as { text: string }).text;

const grocery = {
  id: 'tx-1',
  date: '2025-01-15',
  amount: -8500,
  payee_name: 'Whole Foods',
  category_name: 'Groceries',
  cleared: true,
};

describe('get-transactions handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchAllCategories).mockResolvedValue([{ id: 'groc', name: 'Groceries', group_id: 'g' }]);
  });

  it('pages results filtered by an exact category name', async () => {
    const queries = recordQueries([grocery], [{ id: 'tx-1' }, { id: 'tx-2' }]);

    const result = await handler({ categoryName: 'Groceries', limit: 1 });

    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('Whole Foods');
    expect(textOf(result)).toContain('Showing 1–1 of 2 matching transactions. Next page: offset 1.');
    expect(queries[0]).toContainEqual(['filter', { category: 'groc' }]);
  });

  it('applies no date filter when no dates are given', async () => {
    const queries = recordQueries([], []);

    const result = await handler({});

    expect(queries[0]).toContainEqual(['filter', {}]);
    expect(textOf(result)).toContain('All history');
    expect(textOf(result)).toContain('No matching transactions.');
  });

  it('rejects conflicting category inputs before querying', async () => {
    const result = await handler({ categoryId: 'a', categoryName: 'b' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Use either categoryId or categoryName, not both');
    expect(runAqlQueries).not.toHaveBeenCalled();
  });

  it('keeps the steering in its description', () => {
    expect(schema.description).toContain('Limits:');
    expect(schema.description).toContain('use the query tool');
  });
});
