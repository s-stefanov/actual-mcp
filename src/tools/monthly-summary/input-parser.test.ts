import { describe, it, expect } from 'vitest';
import { MonthlySummaryInputParser } from './input-parser.js';
import { MAX_REPORT_MONTHS } from '../../types.js';

describe('MonthlySummaryInputParser', () => {
  const parser = new MonthlySummaryInputParser();

  it('defaults to 3 months', () => {
    expect(parser.parse({}).months).toBe(3);
  });

  it('accepts up to MAX_REPORT_MONTHS and rejects more', () => {
    expect(parser.parse({ months: MAX_REPORT_MONTHS }).months).toBe(MAX_REPORT_MONTHS);
    expect(() => parser.parse({ months: MAX_REPORT_MONTHS + 1 })).toThrow(
      `months must be at most ${MAX_REPORT_MONTHS}`
    );
    expect(() => parser.parse({ months: 1_000_000_000 })).toThrow();
  });
});
