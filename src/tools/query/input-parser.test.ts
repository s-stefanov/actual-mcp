import { describe, expect, it } from 'vitest';
import { parseQueryArgs } from './input-parser.js';

const TABLE_ERROR_SUFFIX = 'Allowed tables: transactions, accounts, categories, payees, rules, schedules.';

describe('parseQueryArgs', () => {
  it('passes every input through unchanged', () => {
    const args = {
      table: 'transactions',
      select: ['category', { total: { $sum: '$amount' } }],
      filter: { amount: { $lt: 0 } },
      orderBy: [{ category: 'desc' }],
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

  it.each([
    ['multi-key $or branch', { $or: [{ amount: 1, date: '2026-01-01' }, { amount: 2 }] }, 'exactly one key'],
    ['empty $or', { $or: [] }, 'non-empty list'],
    ['null $or', { $or: null }, 'non-empty list'],
    ['empty $or branch', { $or: [{}, { amount: 2 }] }, 'non-empty list'],
    ['empty field list', { category: [] }, 'non-empty list'],
    ['plain values in a field list', { amount: [1, 2] }, 'non-empty list'],
    ['$oneof number', { amount: { $oneof: [-1000] } }, 'only matches ids and plain text'],
    ['$oneof amount as text', { amount: { $oneof: ['-1000'] } }, 'only matches ids and plain text'],
    ['$oneof date', { date: { $oneof: ['2026-01-01'] } }, 'only matches ids and plain text'],
    ['$oneof null', { category: { $oneof: [null] } }, 'only matches ids and plain text'],
    ['$oneof escaped $', { notes: { $oneof: ['\\$5'] } }, 'only matches ids and plain text'],
    ['$regexp', { notes: { $regexp: '^(a+)+$' } }, '$regexp is not supported'],
    ['nested $notregexp', { $and: [{ notes: { $notregexp: 'a' } }] }, '$notregexp is not supported'],
    ['too many wildcards', { notes: { $like: '%a%b%' } }, 'at most 2 %'],
    ['computed $like pattern', { notes: { $like: { $lower: '%a%b%' } } }, 'needs a text pattern'],
    ['function as a value', { amount: { $gt: { $neg: 1, $abs: 2 } } }, 'needs a plain value'],
  ])('rejects filter: %s', (_, filter, message) => {
    expect(() => parseQueryArgs({ table: 'transactions', filter })).toThrow(message);
  });

  it.each([
    ['$and branches in $or', { $or: [{ $and: [{ amount: 1 }, { date: '2026-01-01' }] }, { amount: 2 }] }],
    ['object form of $or', { $or: { amount: 1, category: null } }],
    ['$oneof ids', { category: { $oneof: ['id-1', 'id-2'] } }],
    ['two wildcards and an escaped one', { notes: { $like: '%a\\%b%' } }],
  ])('accepts filter: %s', (_, filter) => {
    expect(() => parseQueryArgs({ table: 'transactions', filter })).not.toThrow();
  });

  it.each([
    ['select', { select: [{ x: { $sum: '$amount', $count: '$id' } }] }, 'exactly one key'],
    ['orderBy', { orderBy: [{ $sum: '$amount', $count: '$id', $dir: 'desc' }] }, 'exactly one key'],
    ['groupBy', { select: ['id'], groupBy: [{ $month: '$date', $year: '$date' }] }, 'exactly one key'],
    ['$condition', { select: [{ x: { $condition: { amount: { $gt: 1, $lt: 5 } } } }] }, '$condition is not supported'],
  ])('rejects ignored keys in %s', (_, extra, message) => {
    expect(() => parseQueryArgs({ table: 'transactions', ...extra })).toThrow(message);
  });

  it.each([{}, { select: [] }])('rejects groupBy without select fields (%j)', (extra) => {
    expect(() => parseQueryArgs({ table: 'transactions', groupBy: ['category'], ...extra })).toThrow(
      'groupBy needs select'
    );
  });

  it('accepts grouping by month and sorting by an aggregate', () => {
    const args = {
      table: 'transactions',
      select: [{ month: { $month: '$date' } }, { total: { $sum: '$amount' } }],
      groupBy: [{ $month: '$date' }],
      orderBy: [
        { $sum: '$amount', $dir: 'desc' },
        { $month: '$date', $dir: 'asc' },
      ],
    };
    expect(parseQueryArgs(args)).toMatchObject(args);
  });

  it.each(['group', 'desc', 'end', 'offset'])('accepts %s as a select name', (alias) => {
    expect(() => parseQueryArgs({ table: 'categories', select: [{ [alias]: 'name' }] })).not.toThrow();
  });

  it.each(['GROUP', 'transaction', 'values'])('rejects %s as a select name', (alias) => {
    expect(() => parseQueryArgs({ table: 'categories', select: [{ [alias]: 'name' }] })).toThrow('reserved SQL word');
  });
});
