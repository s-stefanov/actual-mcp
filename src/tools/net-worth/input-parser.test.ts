import { describe, it, expect } from 'vitest';
import { NetWorthInputParser } from './input-parser.js';
import { MAX_REPORT_MONTHS } from '../../types.js';

describe('NetWorthInputParser', () => {
  const parser = new NetWorthInputParser();

  it('defaults to a year of history including off-budget accounts', () => {
    // Reason: net worth is meaningless without off-budget assets and debts.
    expect(parser.parse({})).toEqual({ months: 12, includeOffBudget: true, includeClosed: false });
  });

  it('honours explicit overrides', () => {
    expect(parser.parse({ months: 6, includeOffBudget: false, includeClosed: true })).toEqual({
      months: 6,
      includeOffBudget: false,
      includeClosed: true,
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
});
