import { describe, expect, it } from 'vitest';
import type { QueryArgs } from '../../types.js';
import { assertSupportedQuery } from './query-validator.js';

const check = (query: Partial<QueryArgs>) => (): void => assertSupportedQuery({ table: 'transactions', ...query });
const SQL = '(SELECT group_concat(name) FROM sqlite_master)';

describe('assertSupportedQuery', () => {
  it.each<[string, Partial<QueryArgs>]>([
    ['select', { select: [{ x: { $lower: [[SQL]] } }] }],
    ['$count', { select: [{ x: { $count: [['*), (SELECT 1']] } }] }],
    ['nested call', { select: [{ x: { $lower: { $lower: [[SQL]] } } }] }],
    ['second argument', { select: [{ x: { $substr: ['$notes', [SQL]] } }] }],
    ['orderBy', { orderBy: [{ $lower: [[SQL]] }] }],
    ['groupBy', { select: ['notes'], groupBy: [{ $lower: [[SQL]] }] }],
    ['$transform', { filter: { notes: { $transform: { $lower: [['1=1 OR 1']] }, $eq: null } } }],
    ['comparison value', { filter: { notes: { $eq: [SQL] } } }],
    ['field name', { filter: { [SQL]: 1 } }],
    ['unlisted function', { select: [{ x: { $id: [[SQL]] } }] }],
  ])('blocks SQL smuggled through %s', (_, query) => {
    expect(check(query)).toThrow();
  });

  it.each<[string, Partial<QueryArgs>, string]>([
    ['$like on a field reference', { filter: { notes: { $like: '$imported_payee' } } }, 'needs a text pattern'],
    ['null on a joined boolean', { filter: { 'category.is_income': null } }, 'filter {"category": null}'],
    ['$ne null on a boolean', { filter: { cleared: { $ne: null } } }, 'use false'],
    [
      'null on a boolean inside $or',
      { filter: { $or: [{ 'category.is_income': false }, { 'category.is_income': null }] } },
      'cannot be compared with null',
    ],
    [
      'wildcards hidden by stripped accents',
      { filter: { notes: { $like: '\\^\\%\\^\\%\\^\\%x' } } },
      'allows a backslash only',
    ],
    ['trailing backslash in $like', { filter: { notes: { $like: 'a\\' } } }, 'allows a backslash only'],
    ['$like without text', { filter: { notes: { $like: '%^%' } } }, 'needs some text'],
    ['empty $like', { filter: { notes: { $like: '' } } }, 'needs some text'],
    ['$substr without length', { select: [{ x: { $substr: ['$notes', 5] } }] }, '2 integer argument'],
    ['$idiv by 0', { select: [{ x: { $idiv: ['$amount', 0] } }] }, 'cannot divide by 0'],
    ['$gt null', { filter: { amount: { $gt: null } } }, 'not null'],
    ['$oneof on a boolean field', { filter: { 'account.offbudget': { $oneof: ['false'] } } }, 'only matches ids'],
    ['aggregate in $transform', { filter: { amount: { $transform: '$sum', $gt: 1 } } }, 'not supported in $transform'],
    ['$condition as a value', { filter: { cleared: { $eq: { $condition: { amount: 1 } } } } }, 'needs a plain value'],
    ['condition without operator', { filter: { amount: {} } }, 'has no operator'],
    ['alias id', { select: [{ id: 'payee.name' }] }, 'could clash'],
    ['duplicate alias', { select: [{ n: 'payee.name' }, { n: 'category.name' }] }, 'could clash'],
    ['alias equal to a selected field', { select: [{ amount: 'notes' }, 'amount'] }, 'could clash'],
    ['alias next to *', { select: ['*', { amount: 'notes' }] }, 'could clash'],
    ['$count without $', { select: [{ n: { $count: 'category' } }] }, 'needs a field written with $'],
    ['null select value', { select: [{ x: null }] }, 'Expected a function object'],
    ['$ on a plain select field', { select: [{ x: '$amount' }] }, 'without $'],
    ['$substr from 0', { select: [{ x: { $substr: ['$notes', 0, 3] } }] }, 'start at 1'],
    ['extra argument', { select: [{ x: { $sum: ['$amount', 1] } }] }, 'exactly one argument'],
    ['plain field next to a total', { select: ['payee.name', { t: { $sum: '$amount' } }] }, 'neither grouped'],
    [
      'ungrouped part of an aggregate expression',
      { select: [{ x: { $abs: { $lower: '$notes' } } }], groupBy: ['category'] },
      'neither grouped',
    ],
    ['ungrouped orderBy', { select: ['category'], groupBy: ['category'], orderBy: ['date'] }, 'neither grouped'],
    ['aggregate orderBy without groupBy', { select: ['id'], orderBy: [{ $sum: '$amount' }] }, 'needs groupBy'],
    ['aggregate in groupBy', { select: ['id'], groupBy: [{ $sum: '$amount' }] }, 'cannot contain'],
  ])('rejects %s', (_, query, message) => {
    expect(check(query)).toThrow(message);
  });

  it.each<[string, Partial<QueryArgs>]>([
    ['* and joined *', { select: ['*', 'payee.*'] }],
    ['a renamed joined field', { select: ['id', { payee_name: 'payee.name' }] }],
    ['$substr and nested functions', { select: [{ x: { $lower: { $substr: ['$notes', 1, 3] } } }] }],
    ['$count *', { select: [{ n: { $count: '*' } }] }],
    [
      'a renamed grouped field and a function of a total',
      { select: [{ cat: 'category' }, { t: { $abs: { $sum: ['$amount'] } } }], groupBy: ['category'] },
    ],
    [
      'a function of a grouped field',
      { select: [{ m: { $month: ['$date'] } }], groupBy: ['date'], orderBy: [{ date: 'desc' }] },
    ],
    [
      '$transform by name and by object',
      {
        filter: {
          date: { $transform: '$month', $eq: '2026-01' },
          notes: { $transform: { $substr: ['$', 1, 3] }, $eq: 'abc' },
        },
      },
    ],
    ['field compared with a field', { filter: { notes: { $ne: '$imported_payee' } } }],
    ['null on an id and false on a boolean', { filter: { category: null, 'category.is_income': false } }],
    ['escaped backslash and ? in $like', { filter: { notes: { $like: '%a\\\\b\\?%' } } }],
    ['$idiv', { select: [{ x: { $idiv: ['$amount', 100] } }] }],
    ['escaped $ in $like', { filter: { notes: { $like: '\\$5%' } } }],
    ['case-insensitive sort', { orderBy: [{ $nocase: '$payee.name', $dir: 'asc' }] }],
  ])('accepts %s', (_, query) => {
    expect(check(query)).not.toThrow();
  });
});
