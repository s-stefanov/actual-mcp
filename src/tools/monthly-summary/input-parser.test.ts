import { describe, it, expect } from 'vitest';
import { MonthlySummaryInputParser } from './input-parser.js';

describe('MonthlySummaryInputParser', () => {
  it('defaults to 3 months when arguments are omitted or empty', () => {
    const parser = new MonthlySummaryInputParser();

    expect(parser.parse(undefined)).toEqual({ months: 3, accountId: undefined });
    expect(parser.parse({})).toEqual({ months: 3, accountId: undefined });
  });

  it('rejects null or non-object arguments', () => {
    const parser = new MonthlySummaryInputParser();

    expect(() => parser.parse(null)).toThrow('Arguments must be an object');
    expect(() => parser.parse('invalid')).toThrow('Arguments must be an object');
  });
});
