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

function assertSafeExpression(value: unknown): void {
  if (typeof value === 'string') {
    if (value.includes("'")) {
      throw new Error(
        'Single quotes are not allowed in query values; use $like with ? (one character) in their place ("%Joe?s%")'
      );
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

function assertSafeQuery(parsed: QueryArgs): void {
  for (const item of parsed.select ?? []) {
    if (typeof item === 'string') continue;
    for (const alias of Object.keys(item)) {
      if (!ALIAS_PATTERN.test(alias)) {
        throw new Error(`Invalid select name "${alias}": use letters, digits and _ only`);
      }
    }
  }
  [parsed.select, parsed.filter, parsed.orderBy, parsed.groupBy].forEach(assertSafeExpression);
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
