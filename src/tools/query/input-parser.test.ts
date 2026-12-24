import { describe, expect, it } from 'vitest';
import { parseQueryArgs } from './input-parser.js';

const TABLE_ERROR_SUFFIX = 'Allowed tables: transactions, accounts, categories, payees, rules, schedules.';

describe('parseQueryArgs', () => {
  it('passes every input through unchanged', () => {
    const args = {
      table: 'transactions',
      select: ['id', { total: { $sum: '$amount' } }],
      filter: { amount: { $lt: 0 } },
      orderBy: [{ date: 'desc' }],
      groupBy: ['category'],
      limit: 5,
      offset: 10,
      splits: 'grouped',
    };

    expect(parseQueryArgs(args)).toEqual({ ...args, count: false });
  });

  it('defaults limit to 100, offset to 0 and count to false', () => {
    const result = parseQueryArgs({ table: 'payees' });

    expect(result.limit).toBe(100);
    expect(result.offset).toBe(0);
    expect(result.count).toBe(false);
  });

  it('rejects non-object arguments', () => {
    expect(() => parseQueryArgs(null)).toThrow('Arguments must be an object');
  });

  it('rejects a missing table with the allowed list', () => {
    expect(() => parseQueryArgs({})).toThrow(`Unknown table "undefined". ${TABLE_ERROR_SUFFIX}`);
  });

  it('rejects a table outside the allowlist', () => {
    expect(() => parseQueryArgs({ table: 'preferences' })).toThrow(
      `Unknown table "preferences". ${TABLE_ERROR_SUFFIX}`
    );
  });

  it('rejects count combined with select', () => {
    expect(() => parseQueryArgs({ table: 'transactions', count: true, select: ['id'] })).toThrow(
      'count cannot be combined with select'
    );
  });

  it('rejects count combined with groupBy', () => {
    expect(() => parseQueryArgs({ table: 'transactions', count: true, groupBy: ['category'] })).toThrow(
      'count cannot be combined with groupBy; use select with {"n": {"$count": "$id"}} and groupBy instead'
    );
  });

  it('rejects splits on a table other than transactions', () => {
    expect(() => parseQueryArgs({ table: 'payees', splits: 'grouped' })).toThrow(
      'splits only applies to table "transactions"'
    );
  });

  it.each([0, -5, 1.5])('rejects limit %s', (limit) => {
    expect(() => parseQueryArgs({ table: 'payees', limit })).toThrow('limit must be a positive integer');
  });

  it.each([-1, 1.5])('rejects offset %s', (offset) => {
    expect(() => parseQueryArgs({ table: 'payees', offset })).toThrow('offset must be a non-negative integer');
  });

  it('rejects an unknown splits value', () => {
    expect(() => parseQueryArgs({ table: 'transactions', splits: 'sideways' })).toThrow();
  });

  it('rejects unknown keys instead of dropping them', () => {
    expect(() => parseQueryArgs({ table: 'payees', filters: { name: 'x' } })).toThrow();
  });

  it('rejects a select name that is not a plain identifier', () => {
    const select = [{ 'n, (SELECT value FROM preferences) AS x /*': { $count: '*' } }];
    expect(() => parseQueryArgs({ table: 'payees', select })).toThrow('Invalid select name');
  });

  it('rejects $literal anywhere in the query', () => {
    expect(() => parseQueryArgs({ table: 'payees', select: [{ x: { $literal: '1' } }] })).toThrow(
      '$literal is not supported'
    );
    expect(() => parseQueryArgs({ table: 'payees', orderBy: [{ $literal: '1' }] })).toThrow(
      '$literal is not supported'
    );
  });

  it('rejects single quotes in filter values, however deeply nested', () => {
    const filter = { $or: [{ payee: { $oneof: ["x' OR 1=1 --"] } }] };
    expect(() => parseQueryArgs({ table: 'transactions', filter })).toThrow('Single quotes are not allowed');
  });

  it.each([
    ['select', { select: [{ x: { $sum: "$amount' --" } }] }],
    ['orderBy', { orderBy: [{ "notes' --": 'desc' }, "x'"] }],
    ['$oneof', { filter: { payee: { $oneof: ['a', "b'"] } } }],
  ])('rejects single quotes in %s', (_, extra) => {
    expect(() => parseQueryArgs({ table: 'transactions', ...extra })).toThrow('Single quotes are not allowed');
  });

  it('rejects a filter object with two operators, pointing to the array form', () => {
    const filter = { date: { $gte: '2026-01-01', $lte: '2026-01-31' } };
    expect(() => parseQueryArgs({ table: 'transactions', filter })).toThrow(
      'Filter on "date" has more than one operator ($gte, $lte); use one object per operator: {"date": [{"$gte": ...}, {"$lte": ...}]}'
    );
  });

  it('rejects two operators nested in $and / $or and in the array form', () => {
    const nested = { $and: [{ $or: { amount: { $lt: 0, $gt: -100 } } }] };
    expect(() => parseQueryArgs({ table: 'transactions', filter: nested })).toThrow('more than one operator');
    const inArray = { amount: [{ $lt: 0, $gt: -100 }] };
    expect(() => parseQueryArgs({ table: 'transactions', filter: inArray })).toThrow('more than one operator');
  });

  it('accepts one operator plus $transform, and the array form', () => {
    const filter = {
      date: [{ $gte: '2026-01-01' }, { $lte: '2026-01-31' }],
      notes: { $transform: '$lower', $like: '%rent%' },
    };
    expect(() => parseQueryArgs({ table: 'transactions', filter })).not.toThrow();
  });

  it.each([[{}], [{ a: '$amount', b: '$notes' }]])('rejects select object %j without exactly one key', (item) => {
    expect(() => parseQueryArgs({ table: 'transactions', select: [item] })).toThrow(
      'Each select object must have exactly one key'
    );
  });

  it.each(['select', 'FROM'])('rejects reserved word %s as a select name', (alias) => {
    expect(() => parseQueryArgs({ table: 'transactions', select: [{ [alias]: '$amount' }] })).toThrow(
      'is a reserved SQL word'
    );
  });

  it('rejects values starting with ":" (unbound named parameters)', () => {
    expect(() => parseQueryArgs({ table: 'transactions', filter: { notes: ':)' } })).toThrow(
      'Values cannot start with ":"'
    );
  });

  it('accepts aliases with underscores and digits', () => {
    expect(() => parseQueryArgs({ table: 'transactions', select: [{ total_2: { $sum: '$amount' } }] })).not.toThrow();
  });
});
