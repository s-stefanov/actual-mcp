// Read-only ActualQL pass-through, modelled on `actual query run` in @actual-app/cli
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toJSONSchema } from 'zod';
import { runAqlQuery, type AqlQuery, type AqlQueryFactory } from '../../actual-api.js';
import { errorFromCatch, successWithJson } from '../../utils/response.js';
import { QueryArgsSchema, type QueryArgs, type ToolInput } from '../../types.js';
import { parseQueryArgs, type ParsedQueryArgs } from './input-parser.js';

export const UNCATEGORIZED_HINT =
  '{"account.offbudget": false, "category": null, "is_parent": false, "$or": [{"payee.transfer_acct.offbudget": true}, {"payee.transfer_acct": null}]}';

// Reason: field names are taken from the 26.x AQL schema (@actual-app/core
// src/server/aql/schema/index.ts) so the agent needs no extra round trip to discover them.
const DESCRIPTION = [
  'Run a read-only ActualQL query. Returns JSON: {rows, rowCount, limit, offset}, or {count} with count: true.',
  "To list transactions or find uncategorized ones, prefer get-transactions: it applies Actual's Uncategorized rules and keeps splits whole.",
  'Tables and fields:',
  'transactions: id, date, amount, payee, category, account, notes, cleared, reconciled, is_parent, is_child, parent_id, transfer_id, imported_id, imported_payee, schedule, starting_balance_flag, sort_order.',
  'accounts: id, name, offbudget, closed, sort_order.',
  'categories: id, name, group, is_income, hidden, sort_order.',
  'payees: id, name, transfer_acct, favorite.',
  'rules: id, stage, conditions_op, conditions, actions.',
  'schedules: id, name, rule, next_date, completed, posts_transaction.',
  'Joined fields work with dots: payee.name, category.name, category.group.name, account.name, account.offbudget, payee.transfer_acct.',
  'Filter operators: $eq $ne $lt $lte $gt $gte $oneof $like $notlike, combined with $and / $or. $like ignores case, matches anywhere in the text ("rent" also finds "current"), and takes at most 2 % wildcards; % and ? do not cross line breaks.',
  'Functions: $sum $count $lower $nocase $substr (field, start from 1, length) $neg $abs $idiv $day $month $year. Inside a function write fields with $ ({"$sum": "$amount"}), elsewhere without. In a filter apply them with $transform: {"date": {"$transform": "$month", "$eq": "2026-01"}}. Anything else is rejected.',
  'Pitfalls: amounts are integer cents (-1234 = -12.34). splits defaults to "inline" (split lines, no parents); use "grouped" for whole splits.',
  'Filter is_parent: false when summing so splits are not counted twice. count in grouped mode counts split lines.',
  'count ignores limit, offset and orderBy, and cannot be combined with select or groupBy. For totals per month or year use {"$month": "$date"} or {"$year": "$date"}: select [{"month": {"$month": "$date"}}, {"total": {"$sum": "$amount"}}] with groupBy [{"$month": "$date"}].',
  'orderBy does not know select names: sort by a total with {"$sum": "$amount", "$dir": "desc"}.',
  `Uncategorized means Actual's full filter ${UNCATEGORIZED_HINT}, not just category: null.`,
  'limit defaults to 100 (no maximum); when rowCount equals limit, more rows may exist: raise limit or use offset.',
  'Without select, rows hold only id: list the fields you need. With $sum, $count or groupBy, every other selected or sorted field must be in groupBy.',
  'Select names must be unique plain identifiers, not id; single quotes in values are rejected (use $like with ?, which matches one character, for a quote).',
  'A string value starting with $ is read as a field reference ("$amount"), which never matches rows where that field is null; write \\$ for a literal $. Values cannot start with ":".',
  'One operator per object: write a range as {"date": [{"$gte": "2026-01-01"}, {"$lte": "2026-01-31"}]}.',
  'One key per object in an $or list; AND inside a branch is {"$or": [{"$and": [{"a": 1}, {"b": 2}]}, {"c": 3}]}.',
  '$oneof is for ids and text only and takes values literally (no \\$ escape); for amounts, dates, booleans or null use $or.',
  'Boolean fields cannot be compared with null. A joined boolean shows false when the join is empty, but a filter on false skips those rows: find them with the id, {"category": null}.',
].join(' ');

export const schema = {
  name: 'query',
  description: DESCRIPTION,
  inputSchema: toJSONSchema(QueryArgsSchema) as ToolInput,
};

function buildQuery(q: AqlQueryFactory, args: ParsedQueryArgs): AqlQuery {
  let query = q(args.table);
  if (args.filter) query = query.filter(args.filter);
  if (args.splits) query = query.options({ splits: args.splits });
  if (args.count) return query.calculate({ $count: '*' });

  if (args.select) query = query.select(args.select as Parameters<AqlQuery['select']>[0]);
  if (args.orderBy) query = query.orderBy(args.orderBy as Parameters<AqlQuery['orderBy']>[0]);
  if (args.groupBy) query = query.groupBy(args.groupBy as Parameters<AqlQuery['groupBy']>[0]);
  return query.limit(args.limit).offset(args.offset);
}

export async function handler(args: QueryArgs): Promise<CallToolResult> {
  try {
    const parsed = parseQueryArgs(args);
    const data = await runAqlQuery((q) => buildQuery(q, parsed));
    if (parsed.count) {
      return successWithJson({ count: data });
    }

    const rows = (data ?? []) as unknown[];
    return successWithJson({
      rows,
      rowCount: rows.length,
      limit: parsed.limit,
      offset: parsed.offset,
      ...(rows.length === parsed.limit ? { note: 'More rows may exist: raise limit or use offset.' } : {}),
    });
  } catch (err) {
    return errorFromCatch(err);
  }
}
