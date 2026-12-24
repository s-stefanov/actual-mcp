// Parses and validates input arguments for the query tool
import { QUERY_TABLES, QueryArgsSchema, type QueryArgs } from '../../types.js';

export const DEFAULT_QUERY_LIMIT = 100;

export interface ParsedQueryArgs {
  table: (typeof QUERY_TABLES)[number];
  select?: Array<string | Record<string, unknown>>;
  filter?: Record<string, unknown>;
  orderBy?: Array<string | Record<string, unknown>>;
  groupBy?: string[];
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
// select name produces a syntax error. Its list is not exported; this covers the common ones.
const RESERVED_ALIASES = new Set(
  'all and as asc between by case cast desc distinct else end exists from group having in index is join like limit not null offset on or order select table then union when where'.split(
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

// Reason: compileOp drops $transform and then uses only the first remaining key, so
// {"$gte": a, "$lte": b} would silently become just $gte. compileConditions ANDs an array of
// operator objects for one field, so that is the form to point the caller to.
function assertSingleOperator(field: string, cond: unknown): void {
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) return;
  const ops = Object.keys(cond).filter((key) => key !== '$transform');
  if (ops.length > 1) {
    throw new Error(
      `Filter on "${field}" has more than one operator (${ops.join(', ')}); use one object per operator: {"${field}": [{"${ops[0]}": ...}, {"${ops[1]}": ...}]}`
    );
  }
}

function assertSingleOperators(conds: unknown): void {
  if (Array.isArray(conds)) {
    conds.forEach(assertSingleOperators);
    return;
  }
  if (!conds || typeof conds !== 'object') return;
  for (const [field, cond] of Object.entries(conds)) {
    if (field === '$and' || field === '$or') assertSingleOperators(cond);
    else if (Array.isArray(cond)) cond.forEach((c) => assertSingleOperator(field, c));
    else assertSingleOperator(field, cond);
  }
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
    if (RESERVED_ALIASES.has(alias.toLowerCase())) {
      throw new Error(`Select name "${alias}" is a reserved SQL word; choose another name`);
    }
  }
  [parsed.select, parsed.filter, parsed.orderBy, parsed.groupBy].forEach(assertSafeExpression);
  assertSingleOperators(parsed.filter);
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
