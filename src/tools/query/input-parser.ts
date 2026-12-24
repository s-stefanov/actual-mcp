// Parses and validates input arguments for the query tool
import { QUERY_TABLES, QueryArgsSchema } from '../../types.js';
import { assertSupportedQuery } from './query-validator.js';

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
  assertSupportedQuery(parsed);
  return {
    ...parsed,
    limit: parsed.limit ?? DEFAULT_QUERY_LIMIT,
    offset: parsed.offset ?? 0,
    count: parsed.count ?? false,
  };
}
