import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { formatZodError, isRealDay, RecurrenceSchema, resolveAmount, toRecurConfig } from './input-schema.js';

describe('isRealDay', () => {
  it('accepts real dates, including 29 February in a leap year', () => {
    expect(isRealDay('2026-12-31')).toBe(true);
    expect(isRealDay('2028-02-29')).toBe(true);
  });

  it('rejects dates that do not exist', () => {
    expect(isRealDay('2026-02-29')).toBe(false);
    expect(isRealDay('2026-04-31')).toBe(false);
    expect(isRealDay('2026-13-01')).toBe(false);
  });
});

describe('RecurrenceSchema', () => {
  it('accepts a monthly recurrence on the last day with an end date and weekend handling', () => {
    const parsed = RecurrenceSchema.parse({
      frequency: 'monthly',
      start: '2027-01-31',
      monthDays: [-1],
      endDate: '2027-12-31',
      weekend: 'before',
    });

    expect(parsed.monthDays).toEqual([-1]);
  });

  it.each([
    [{ frequency: 'weekly', start: '2027-01-04', monthDays: [1] }, 'monthDays only applies'],
    [{ frequency: 'monthly', start: '2027-01-01', endDate: '2027-06-01', endAfterOccurrences: 3 }, 'not both'],
    [{ frequency: 'monthly', start: '2027-01-01', endDate: '2026-06-01' }, 'endDate is before start'],
    [{ frequency: 'monthly', start: '2027-02-30' }, 'not a real calendar date'],
    [{ frequency: 'monthly', start: '2027-01-01', monthDays: [0] }, 'monthDays'],
    [{ frequency: 'monthly', start: '2027-01-01', interval: 0 }, 'interval'],
    [{ frequency: 'fortnightly', start: '2027-01-01' }, 'frequency'],
    [{ frequency: 'monthly', start: '2027-01-01', skipWeekend: true }, 'skipWeekend'],
  ])('rejects %j', (input, message) => {
    const result = RecurrenceSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(formatZodError(result.error as z.ZodError)).toContain(message);
  });
});

describe('toRecurConfig', () => {
  it('maps month days, end date and weekend handling to Actual fields', () => {
    expect(
      toRecurConfig({
        frequency: 'monthly',
        start: '2027-01-31',
        monthDays: [1, -1],
        endDate: '2027-12-31',
        weekend: 'before',
      })
    ).toEqual({
      frequency: 'monthly',
      interval: 1,
      start: '2027-01-31',
      patterns: [
        { type: 'day', value: 1 },
        { type: 'day', value: -1 },
      ],
      endMode: 'on_date',
      endDate: '2027-12-31',
      skipWeekend: true,
      weekendSolveMode: 'before',
    });
  });

  it('defaults to never ending, every period, weekends kept', () => {
    expect(toRecurConfig({ frequency: 'yearly', start: '2027-03-01', endAfterOccurrences: 5, interval: 2 })).toEqual({
      frequency: 'yearly',
      interval: 2,
      start: '2027-03-01',
      endMode: 'after_n_occurrences',
      endOccurrences: 5,
      skipWeekend: false,
      weekendSolveMode: 'after',
    });
  });
});

describe('resolveAmount', () => {
  it('defaults to isapprox for a single amount on create', () => {
    expect(resolveAmount({ amount: -4550 })).toEqual({ fields: { amount: -4550, amountOp: 'isapprox' } });
  });

  it('turns a range into an isbetween {num1, num2} amount', () => {
    expect(resolveAmount({ amountRange: { min: -45000, max: -40000 } })).toEqual({
      fields: { amount: { num1: -45000, num2: -40000 }, amountOp: 'isbetween' },
    });
  });

  it('keeps an exact schedule exact when only the amount changes', () => {
    expect(resolveAmount({ amount: -5000 }, 'is')).toEqual({ fields: { amount: -5000, amountOp: 'is' } });
  });

  it('lets is and isapprox switch without a new amount', () => {
    expect(resolveAmount({ amountOp: 'is' }, 'isapprox')).toEqual({ fields: { amountOp: 'is' } });
  });

  it('changes nothing on update when no amount field is given', () => {
    expect(resolveAmount({}, 'isbetween')).toEqual({ fields: {} });
  });

  it.each([
    [{}, undefined, 'required'],
    [{ amount: -1, amountRange: { min: -2, max: -1 } }, undefined, 'not both'],
    [{ amount: -1, amountOp: 'isbetween' as const }, undefined, 'needs amountRange'],
    [{ amountRange: { min: -2, max: -1 }, amountOp: 'is' as const }, undefined, 'goes with amountOp "isbetween"'],
    [{ amountOp: 'isbetween' as const }, 'is' as const, 'needs amountRange'],
    [{ amountOp: 'is' as const }, 'isbetween' as const, 'needs amount'],
  ])('rejects %j (current op %s)', (args, currentOp, message) => {
    const result = resolveAmount(args, currentOp);

    expect('error' in result && result.error).toContain(message);
  });
});
