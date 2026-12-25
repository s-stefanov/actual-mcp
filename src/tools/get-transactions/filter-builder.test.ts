import { describe, expect, it } from 'vitest';
import { buildTransactionFilter, UNCATEGORIZED_FILTER } from './filter-builder.js';
import type { ParsedGetTransactionsInput } from './input-parser.js';

const base: ParsedGetTransactionsInput = { uncategorized: false, limit: 100, offset: 0 };

function build(overrides: Partial<ParsedGetTransactionsInput>, categoryId?: string): Record<string, unknown> {
  return buildTransactionFilter({ ...base, ...overrides }, categoryId);
}

describe('buildTransactionFilter', () => {
  it('returns {} with no filters, so all history is searched', () => {
    expect(build({})).toEqual({});
  });

  it('filters by account', () => {
    expect(build({ accountId: 'acc-1' })).toEqual({ account: 'acc-1' });
  });

  it('filters by a full date range', () => {
    expect(build({ startDate: '2025-01-01', endDate: '2025-01-31' })).toEqual({
      date: [{ $gte: '2025-01-01' }, { $lte: '2025-01-31' }],
    });
  });

  it('filters by startDate alone', () => {
    expect(build({ startDate: '2025-01-01' })).toEqual({ date: [{ $gte: '2025-01-01' }] });
  });

  it('filters by endDate alone', () => {
    expect(build({ endDate: '2025-01-31' })).toEqual({ date: [{ $lte: '2025-01-31' }] });
  });

  it('rounds fractional-cent bounds inward and keeps exact cents exact', () => {
    expect(build({ minAmount: 1.234, maxAmount: -1.234 })).toEqual({ amount: [{ $gte: 124 }, { $lte: -124 }] });
    expect(build({ minAmount: 0.07, maxAmount: 0.07 })).toEqual({ amount: [{ $gte: 7 }, { $lte: 7 }] });
  });

  it('rounds amounts to integer cents', () => {
    expect(build({ minAmount: 12.34, maxAmount: -0.1 })).toEqual({ amount: [{ $gte: 1234 }, { $lte: -10 }] });
  });

  it('filters by the resolved category id and ignores categoryName', () => {
    expect(build({ categoryName: 'Groceries' }, 'cat-1')).toEqual({ category: 'cat-1' });
  });

  it('escapes like wildcards and backslashes in the payee name', () => {
    expect(build({ payeeName: '50% Off? \\' })).toEqual({ 'payee.name': { $like: '%50\\% Off\\? \\\\%' } });
  });

  it('filters by partial payee name with $like', () => {
    expect(build({ payeeName: 'Whole' })).toEqual({ 'payee.name': { $like: '%Whole%' } });
  });

  it("uses Actual's Uncategorized filter verbatim", () => {
    expect(build({ uncategorized: true })).toEqual({
      'account.offbudget': false,
      category: null,
      is_parent: false,
      $or: [{ 'payee.transfer_acct.offbudget': true, 'payee.transfer_acct': null }],
    });
    expect(UNCATEGORIZED_FILTER).toEqual(build({ uncategorized: true }));
  });

  it('combines uncategorized with payee and account using AND (one flat object)', () => {
    expect(build({ uncategorized: true, payeeName: 'Shop', accountId: 'acc-1' })).toEqual({
      account: 'acc-1',
      'payee.name': { $like: '%Shop%' },
      ...UNCATEGORIZED_FILTER,
    });
  });

  it('account plus dates keep the fast path (only account and date keys, no $and)', () => {
    const filter = build({ accountId: 'acc-1', startDate: '2025-01-01', endDate: '2025-01-31' });

    expect(Object.keys(filter)).toEqual(['account', 'date']);
  });
});
