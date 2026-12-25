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

  it.each(['accountId', 'categoryId'])('rejects a leading $ or : in %s', (key) => {
    for (const value of ['$amount', ':param']) {
      expect(() => new GetTransactionsInputParser().parse({ [key]: value })).toThrow(
        `${key} must not start with $ or :`
      );
    }
  });

  it.each(['startDate', 'endDate'] as const)('rejects a %s not in YYYY-MM-DD format', (key) => {
    expect(() => new GetTransactionsInputParser().parse({ [key]: '2025-1-5' })).toThrow(
      `${key} must be a date in YYYY-MM-DD format`
    );
    expect(new GetTransactionsInputParser().parse({ [key]: '2025-01-05' })[key]).toBe('2025-01-05');
  });

  it.each(['2025-02-30', '2025-13-01', '2024-02-30'])('rejects the impossible date %s', (date) => {
    expect(() => new GetTransactionsInputParser().parse({ startDate: date })).toThrow(
      `startDate is not a real calendar date: ${date}`
    );
    expect(new GetTransactionsInputParser().parse({ endDate: '2024-02-29' }).endDate).toBe('2024-02-29');
  });

  it('treats empty strings as no filter', () => {
    const result = new GetTransactionsInputParser().parse({ accountId: '', payeeName: '', startDate: '' });

    expect(result).toMatchObject({ accountId: undefined, payeeName: undefined, startDate: undefined });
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
