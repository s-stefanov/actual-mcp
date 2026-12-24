// Parses and validates input arguments for the query tool
import { QUERY_TABLES, QueryArgsSchema, type QueryArgs } from '../../types.js';

export const DEFAULT_QUERY_LIMIT = 100;

export interface ParsedQueryArgs {
  table: (typeof QUERY_TABLES)[number];
  select?: Array<string | Record<string, unknown>>;
  filter?: Record<string, unknown>;
  orderBy?: Array<string | Record<string, unknown>>;
  groupBy?: Array<string | Record<string, unknown>>;
  limit: number;
  offset: number;
  count: boolean;
  splits?: 'inline' | 'grouped' | 'all' | 'none';
}

// Reason: the ActualQL compiler in @actual-app/core 26.x (src/server/aql/compiler.ts) pastes
// select aliases, $literal values and literals compared with id fields into SQL unescaped,
// which would let a query read tables outside QUERY_TABLES. Field names are safe: the
// compiler checks them against its schema.
const ALIAS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Reason: the compiler's isKeyword() only quotes "group", so any other SQL keyword used as a
// select name produces a syntax error. These are the SQLite keywords that fail as an unquoted alias.
const RESERVED_ALIASES = new Set(
  'add all alter and as autoincrement between case check collate commit constraint create default deferrable delete distinct drop else escape except exists foreign from group having in index insert intersect into is isnull join limit not nothing notnull null on or order primary references returning select set table then to transaction union unique update using values when where'.split(
    ' '
  )
);

function assertSafeExpression(value: unknown): void {
  if (typeof value === 'string') {
    if (value.includes("'")) {
      throw new Error(
        'Single quotes are not allowed in query values; use $like with ? (one character) in their place ("%Joe?s%")'
      );
    }
    // Reason: the compiler reads a string starting with ":" as a named parameter, which is never bound.
    if (value.startsWith(':')) {
      throw new Error(`Values cannot start with ":" ("${value}"); use $like with a leading ? or % instead`);
    }
  } else if (Array.isArray(value)) {
    value.forEach(assertSafeExpression);
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$literal') throw new Error('$literal is not supported');
      assertSafeExpression(inner);
    }
  }
}

// Reason: $like is compiled to a RegExp where each % is ".*", run synchronously per row, so many
// wildcards backtrack for seconds and block the server. $regexp has the same problem, unbounded.
// ponytail: flat cap; very long texts can still be slow. Lift it if Actual gets a linear matcher.
const MAX_LIKE_WILDCARDS = 2;

const DATE_LIKE = /^\d{4}-\d{2}(-\d{2})?$/;

function assertLikePattern(op: string, pattern: unknown): void {
  if (typeof pattern !== 'string') throw new Error(`${op} needs a text pattern`);
  const wildcards = pattern.replace(/\\./g, '').split('%').length - 1;
  if (wildcards > MAX_LIKE_WILDCARDS) {
    throw new Error(
      `${op} allows at most ${MAX_LIKE_WILDCARDS} % wildcards; split the pattern into several conditions`
    );
  }
}

// Reason: the compiler quotes $oneof elements as text without casting or unescaping them, so
// numbers, booleans, null, dates and "\$" would silently match nothing.
function assertOneOf(field: string, values: unknown): void {
  if (!Array.isArray(values)) throw new Error(`$oneof on "${field}" needs an array`);
  const isAmount = field.split('.').pop() === 'amount';
  if (values.some((v) => typeof v !== 'string' || isAmount || DATE_LIKE.test(v) || v.includes('\\$'))) {
    throw new Error(
      `$oneof on "${field}" only matches ids and plain text, taken literally (no \\$ escape); for other values use {"$or": [{"${field}": ...}, {"${field}": ...}]}`
    );
  }
}

// Reason: compileOp drops $transform and then uses only the first remaining key, so
// {"$gte": a, "$lte": b} would silently become just $gte. compileConditions ANDs an array of
// operator objects for one field, so that is the form to point the caller to.
function assertOperator(field: string, cond: unknown): void {
  if (!cond || typeof cond !== 'object') return;
  const { $transform, ...operators } = cond as Record<string, unknown>;
  const ops = Object.keys(operators);
  if (ops.length > 1) {
    throw new Error(
      `Filter on "${field}" has more than one operator (${ops.join(', ')}); use one object per operator: {"${field}": [{"${ops[0]}": ...}, {"${ops[1]}": ...}]}`
    );
  }
  assertExpression($transform);
  for (const [op, value] of Object.entries(operators)) {
    if (op === '$regexp' || op === '$notregexp') throw new Error(`${op} is not supported; use $like or $notlike`);
    if (op === '$like' || op === '$notlike') assertLikePattern(op, value);
    else if (op === '$oneof') assertOneOf(field, value);
    else assertExpression(value);
  }
}

function assertBranches(op: string, value: unknown): void {
  const branches = Array.isArray(value) ? value : [value];
  // Reason: the compiler drops empty and falsy branches, which would silently widen the result.
  if (!branches.length || branches.some((b) => !b || typeof b !== 'object' || !Object.keys(b).length)) {
    throw new Error(`${op} needs a non-empty list of conditions`);
  }
  // Reason: the compiler ORs every key of every branch, so [{a, b}, {c}] would mean a OR b OR c.
  if (op === '$or' && Array.isArray(value) && branches.some((b) => Object.keys(b).length > 1)) {
    throw new Error(
      'Each object in an $or list must have exactly one key; to AND fields in a branch use {"$or": [{"$and": [{"a": 1}, {"b": 2}]}, {"c": 3}]}'
    );
  }
  branches.forEach(assertConditions);
}

/** Checks a filter-shaped object: field conditions combined with $and / $or. */
function assertConditions(conds: unknown): void {
  if (Array.isArray(conds)) {
    conds.forEach(assertConditions);
    return;
  }
  if (!conds || typeof conds !== 'object') return;
  for (const [field, cond] of Object.entries(conds)) {
    if (field === '$and' || field === '$or') {
      assertBranches(field, cond);
    } else if (Array.isArray(cond)) {
      // Reason: the compiler drops an empty array, so the query would match every row.
      if (!cond.length || cond.some((c) => !c || typeof c !== 'object')) {
        throw new Error(
          `Filter on "${field}" must be a value or a non-empty list of operator objects; to match any of several values use $oneof or $or`
        );
      }
      cond.forEach((c) => assertOperator(field, c));
    } else {
      assertOperator(field, cond);
    }
  }
}

/** Checks a function call such as {"$sum": "$amount"}, including nested calls and $condition. */
function assertExpression(expr: unknown): void {
  if (Array.isArray(expr)) {
    expr.forEach(assertExpression);
    return;
  }
  if (!expr || typeof expr !== 'object') return;
  const entries = Object.entries(expr);
  // Reason: the compiler only reads the first key of a function object and ignores the rest.
  if (entries.length !== 1) {
    throw new Error(
      `Each expression object must have exactly one key, got ${entries.length} (${entries.map(([key]) => key).join(', ')})`
    );
  }
  const [name, args] = entries[0];
  if (name === '$condition') assertConditions(args);
  else assertExpression(args);
}

function assertOrderBy(item: string | Record<string, unknown>): void {
  if (typeof item === 'string') return;
  const { $dir: _dir, ...expr } = item;
  assertExpression(expr);
}

function assertSafeQuery(parsed: QueryArgs): void {
  for (const item of parsed.select ?? []) {
    if (typeof item === 'string') continue;
    const aliases = Object.keys(item);
    // Reason: the compiler only reads the first key of a select object and ignores the rest.
    if (aliases.length !== 1) {
      throw new Error('Each select object must have exactly one key: [{"a": "amount"}, {"b": "notes"}]');
    }
    const alias = aliases[0];
    if (!ALIAS_PATTERN.test(alias)) {
      throw new Error(`Invalid select name "${alias}": use letters, digits and _ only`);
    }
    if (alias !== 'group' && RESERVED_ALIASES.has(alias.toLowerCase())) {
      throw new Error(`Select name "${alias}" is a reserved SQL word; choose another name`);
    }
    assertExpression(item[alias]);
  }
  [parsed.select, parsed.filter, parsed.orderBy, parsed.groupBy].forEach(assertSafeExpression);
  assertConditions(parsed.filter);
  parsed.orderBy?.forEach(assertOrderBy);
  assertExpression(parsed.groupBy);
}

function isNonNegativeInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Validates query tool arguments and applies defaults.
 *
 * @param args - Raw tool arguments
 * @returns Parsed arguments with limit, offset and count filled in
 * @throws Error with an agent-readable message when the input is invalid
 */
export function parseQueryArgs(args: unknown): ParsedQueryArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('Arguments must be an object');
  }
  const raw = args as Record<string, unknown>;

  // Reason: checked by hand before Zod so the messages are exact and list the allowed tables.
  if (!(QUERY_TABLES as readonly unknown[]).includes(raw.table)) {
    throw new Error(`Unknown table "${String(raw.table)}". Allowed tables: ${QUERY_TABLES.join(', ')}.`);
  }
  if (raw.count === true && raw.select !== undefined) {
    throw new Error('count cannot be combined with select');
  }
  // Reason: calculate() ignores groupBy, so count + groupBy would silently return one overall number.
  if (raw.count === true && raw.groupBy !== undefined) {
    throw new Error(
      'count cannot be combined with groupBy; use select with {"n": {"$count": "$id"}} and groupBy instead'
    );
  }
  // Reason: the compiler adds no default id column to grouped queries, so the SELECT list would be empty.
  if (Array.isArray(raw.groupBy) && raw.groupBy.length && !(Array.isArray(raw.select) && raw.select.length)) {
    throw new Error('groupBy needs select: list the grouped fields and aggregates to return');
  }
  if (raw.splits !== undefined && raw.table !== 'transactions') {
    throw new Error('splits only applies to table "transactions"');
  }
  if (raw.limit !== undefined && !(isNonNegativeInteger(raw.limit) && (raw.limit as number) >= 1)) {
    throw new Error('limit must be a positive integer');
  }
  if (raw.offset !== undefined && !isNonNegativeInteger(raw.offset)) {
    throw new Error('offset must be a non-negative integer');
  }

  const parsed = QueryArgsSchema.parse(raw);
  assertSafeQuery(parsed);
  return {
    ...parsed,
    limit: parsed.limit ?? DEFAULT_QUERY_LIMIT,
    offset: parsed.offset ?? 0,
    count: parsed.count ?? false,
  };
}
