import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../actual-api.js', () => ({ runAqlQuery: vi.fn() }));

import * as actualApi from '../../actual-api.js';
import { runAqlQuery } from '../../actual-api.js';
import { handler, schema, UNCATEGORIZED_HINT } from './index.js';
import { parseQueryArgs } from './input-parser.js';

type Call = [string, ...unknown[]];

const ALLOWED_METHODS = ['q', 'filter', 'options', 'select', 'orderBy', 'groupBy', 'limit', 'offset', 'calculate'];

/** Make runAqlQuery call its builder with a fake `q` that records each chained call, then resolve `data`. */
function recordQuery(data: unknown): Call[] {
  const calls: Call[] = [];
  const chain: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of ALLOWED_METHODS.slice(1)) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  const q = (...args: unknown[]): typeof chain => {
    calls.push(['q', ...args]);
    return chain;
  };
  vi.mocked(runAqlQuery).mockImplementation(async (build) => {
    build(q as never);
    return data as never;
  });
  return calls;
}

function textOf(result: Awaited<ReturnType<typeof handler>>): string {
  return (result.content[0] as { text: string }).text;
}

describe('query tool', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes every input to the built query', async () => {
    const calls = recordQuery([]);
    const select = ['category', { total: { $sum: '$amount' } }];

    await handler({
      table: 'transactions',
      select,
      filter: { amount: { $lt: 0 } },
      orderBy: [{ category: 'desc' }],
      groupBy: ['category'],
      limit: 5,
      offset: 10,
      splits: 'grouped',
    });

    expect(calls).toEqual([
      ['q', 'transactions'],
      ['filter', { amount: { $lt: 0 } }],
      ['options', { splits: 'grouped' }],
      ['select', select],
      ['orderBy', [{ category: 'desc' }]],
      ['groupBy', ['category']],
      ['limit', 5],
      ['offset', 10],
    ]);
  });

  it('applies default limit 100', async () => {
    const calls = recordQuery([{ id: 'p1' }]);

    const result = await handler({ table: 'payees' });

    expect(calls).toContainEqual(['limit', 100]);
    expect(calls).toContainEqual(['offset', 0]);
    expect(JSON.parse(textOf(result))).toEqual({ rows: [{ id: 'p1' }], rowCount: 1, limit: 100, offset: 0 });
  });

  it('adds a note when rowCount equals limit', async () => {
    recordQuery([{ id: 'a' }, { id: 'b' }]);
    const full = JSON.parse(textOf(await handler({ table: 'payees', limit: 2 })));
    expect(full.rowCount).toBe(2);
    expect(full.note).toMatch(/more rows may exist/i);

    recordQuery([{ id: 'a' }]);
    const partial = JSON.parse(textOf(await handler({ table: 'payees', limit: 2 })));
    expect(partial.note).toBeUndefined();
  });

  it('count ignores limit, offset and orderBy', async () => {
    const calls = recordQuery(42);

    const result = await handler({
      table: 'transactions',
      count: true,
      limit: 5,
      offset: 3,
      orderBy: ['date'],
      filter: { category: null },
    });

    expect(calls).toEqual([
      ['q', 'transactions'],
      ['filter', { category: null }],
      ['calculate', { $count: '*' }],
    ]);
    expect(JSON.parse(textOf(result))).toEqual({ count: 42 });
  });

  it('rejects count with select before querying', async () => {
    const result = await handler({ table: 'transactions', count: true, select: ['id'] });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('count cannot be combined with select');
    expect(runAqlQuery).not.toHaveBeenCalled();
  });

  it('rejects splits on a non-transactions table before querying', async () => {
    const result = await handler({ table: 'payees', splits: 'grouped' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('splits only applies to table "transactions"');
    expect(runAqlQuery).not.toHaveBeenCalled();
  });

  it('returns AQL errors as tool errors', async () => {
    vi.mocked(runAqlQuery).mockRejectedValue(new Error('Field "nope" does not exist in table "transactions"'));

    const result = await handler({ table: 'transactions', select: ['nope'] });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Field "nope" does not exist in table "transactions"');
  });

  it('calls nothing but runAqlQuery', async () => {
    const rowCalls = recordQuery([]);
    await handler({ table: 'transactions', filter: { amount: 1 }, splits: 'all' });
    const countCalls = recordQuery(0);
    await handler({ table: 'transactions', count: true });

    [...rowCalls, ...countCalls].forEach(([method]) => expect(ALLOWED_METHODS).toContain(method));
    expect(Object.keys(actualApi)).toEqual(['runAqlQuery']);
  });

  it('documents an uncategorized filter that the parser accepts', () => {
    const filter = JSON.parse(UNCATEGORIZED_HINT);
    expect(parseQueryArgs({ table: 'transactions', count: true, filter }).filter).toEqual(filter);
  });

  it('steers agents back to get-transactions and lists the pitfalls', () => {
    expect(schema.name).toBe('query');
    expect(schema.description).toContain('read-only ActualQL');
    expect(schema.description).toContain('get-transactions');
    expect(schema.description).toContain('integer cents');
    expect(schema.description).toContain('is_parent');
    expect(schema.description).toContain('prefer get-transactions');
    expect(schema.description).toContain("Actual's Uncategorized rules");
  });
});
