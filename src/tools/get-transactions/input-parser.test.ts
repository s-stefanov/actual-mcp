import { describe, expect, it } from 'vitest';
import { GetTransactionsInputParser } from './input-parser.js';

describe('GetTransactionsInputParser', () => {
  it('parses accountId when provided', () => {
    const result = new GetTransactionsInputParser().parse({ accountId: 'checking', payeeName: 'Amazon' });

    expect(result.accountId).toBe('checking');
    expect(result.payeeName).toBe('Amazon');
  });

  it('parses without accountId, leaving it undefined for a cross-account search', () => {
    const result = new GetTransactionsInputParser().parse({ payeeName: 'Amazon' });

    expect(result.accountId).toBeUndefined();
    expect(result.payeeName).toBe('Amazon');
  });

  it('rejects non-object arguments', () => {
    expect(() => new GetTransactionsInputParser().parse(null)).toThrow('Arguments must be an object');
  });

  it('defaults limit to 100, offset to 0, uncategorized to false', () => {
    const result = new GetTransactionsInputParser().parse({});

    expect(result.limit).toBe(100);
    expect(result.offset).toBe(0);
    expect(result.uncategorized).toBe(false);
  });

  it('parses the new inputs', () => {
    const result = new GetTransactionsInputParser().parse({
      categoryId: 'cat-1',
      offset: 200,
      limit: 50,
      uncategorized: false,
    });

    expect(result).toMatchObject({ categoryId: 'cat-1', offset: 200, limit: 50, uncategorized: false });
  });

  it.each(['accountId', 'categoryId'])('rejects a single quote in %s (raw SQL in ActualQL)', (key) => {
    expect(() => new GetTransactionsInputParser().parse({ [key]: "x' OR 1=1 --" })).toThrow(
      `${key} must not contain single quotes`
    );
  });

  it('rejects categoryId together with categoryName', () => {
    expect(() => new GetTransactionsInputParser().parse({ categoryId: 'a', categoryName: 'b' })).toThrow(
      'Use either categoryId or categoryName, not both'
    );
  });

  it.each([{ categoryId: 'a' }, { categoryName: 'Groceries' }])('rejects uncategorized with %o', (category) => {
    expect(() => new GetTransactionsInputParser().parse({ uncategorized: true, ...category })).toThrow(
      'uncategorized cannot be combined with categoryId or categoryName'
    );
  });

  it.each([0, -5, 1.5])('rejects limit %s', (limit) => {
    expect(() => new GetTransactionsInputParser().parse({ limit })).toThrow('limit must be a positive integer');
  });

  it.each([-1, 1.5])('rejects offset %s', (offset) => {
    expect(() => new GetTransactionsInputParser().parse({ offset })).toThrow('offset must be a non-negative integer');
  });
});
