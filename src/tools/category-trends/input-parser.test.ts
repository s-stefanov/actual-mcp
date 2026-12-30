import { describe, it, expect } from 'vitest';
import { CategoryTrendsInputParser } from './input-parser.js';
import { MAX_REPORT_MONTHS } from '../../types.js';

describe('CategoryTrendsInputParser', () => {
  const parser = new CategoryTrendsInputParser();

  it('defaults to six months of expense categories', () => {
    expect(parser.parse({})).toMatchObject({ months: 6, includeIncome: false });
  });

  it('keeps category and group filters', () => {
    expect(parser.parse({ categoryNames: ['Groceries'], categoryGroupName: 'Food & Drink' })).toMatchObject({
      categoryNames: ['Groceries'],
      categoryGroupName: 'Food & Drink',
    });
  });

  it('rejects a non-positive month count', () => {
    expect(() => parser.parse({ months: 0 })).toThrow('months must be a positive number');
  });

  it('accepts up to MAX_REPORT_MONTHS and rejects more', () => {
    expect(parser.parse({ months: MAX_REPORT_MONTHS }).months).toBe(MAX_REPORT_MONTHS);
    expect(() => parser.parse({ months: MAX_REPORT_MONTHS + 1 })).toThrow();
    expect(() => parser.parse({ months: 1_000_000_000 })).toThrow();
  });

  it('rejects a wrongly typed category filter', () => {
    expect(() => parser.parse({ categoryNames: 'Groceries' })).toThrow();
  });
});
