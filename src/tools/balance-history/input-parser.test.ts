import { describe, expect, it } from 'vitest';
import { BalanceHistoryInputParser } from './input-parser.js';
import { MAX_REPORT_MONTHS } from '../../types.js';
import { schema } from './index.js';

describe('BalanceHistoryInputParser', () => {
  const parser = new BalanceHistoryInputParser();

  it('defaults an all-account report to three on-budget months', () => {
    expect(parser.parse({})).toEqual({
      accountId: undefined,
      includeOffBudget: false,
      months: 3,
    });
  });

  it('rejects a non-positive month count', () => {
    expect(() => parser.parse({ months: 0 })).toThrow();
  });

  it('accepts up to MAX_REPORT_MONTHS and rejects more', () => {
    expect(parser.parse({ months: MAX_REPORT_MONTHS }).months).toBe(MAX_REPORT_MONTHS);
    expect(() => parser.parse({ months: MAX_REPORT_MONTHS + 1 })).toThrow();
    expect(() => parser.parse({ months: 1_000_000_000 })).toThrow();
  });
});

describe('balance-history schema', () => {
  it('advertises defaulted inputs as optional', () => {
    expect(schema.inputSchema.required).toBeUndefined();
  });
});
