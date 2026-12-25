// Builds the ActualQL filter for get-transactions from its named inputs
import type { ParsedGetTransactionsInput } from './input-parser.js';

// Reason: copied from Actual's desktop client (packages/desktop-client/src/queries/index.ts,
// the `accountId === 'uncategorized'` branch) so results match its Uncategorized view:
// on-budget, no category, not a split parent, not a transfer between on-budget accounts.
export const UNCATEGORIZED_FILTER: Readonly<Record<string, unknown>> = Object.freeze({
  'account.offbudget': false,
  category: null,
  is_parent: false,
  $or: [{ 'payee.transfer_acct.offbudget': true, 'payee.transfer_acct': null }],
});

/**
 * Builds a flat ActualQL filter object; every key is ANDed by the compiler.
 *
 * @param input - Parsed get-transactions input
 * @param categoryId - Category ID resolved from categoryId or categoryName
 * @returns The filter, or {} when nothing applies (all history, all accounts)
 */
export function buildTransactionFilter(
  input: ParsedGetTransactionsInput,
  categoryId: string | undefined
): Record<string, unknown> {
  // Reason: a flat object, not an `$and` array. Actual's grouped executor has a fast path
  // for filters on account and date only (isHappyPathQuery), and any `$and` wrapper turns it off.
  // An array on one field compiles to AND, which covers the two ends of a range.
  const filter: Record<string, unknown> = {};

  if (input.accountId !== undefined) filter.account = input.accountId;

  const date = [
    ...(input.startDate !== undefined ? [{ $gte: input.startDate }] : []),
    ...(input.endDate !== undefined ? [{ $lte: input.endDate }] : []),
  ];
  if (date.length > 0) filter.date = date;

  const amount = [
    ...(input.minAmount !== undefined ? [{ $gte: Math.round(input.minAmount * 100) }] : []),
    ...(input.maxAmount !== undefined ? [{ $lte: Math.round(input.maxAmount * 100) }] : []),
  ];
  if (amount.length > 0) filter.amount = amount;

  if (categoryId !== undefined) filter.category = categoryId;
  if (input.payeeName !== undefined) {
    // Reason: Actual's $like turns % and ? into regex wildcards run on every row, so a
    // payee name full of % can hang the server; escaping matches the text literally.
    const escaped = input.payeeName.replace(/[\\%?]/g, '\\$&');
    filter['payee.name'] = { $like: `%${escaped}%` };
  }
  // Reason: keys can't collide with `category`; the parser rejects uncategorized + a category.
  if (input.uncategorized) Object.assign(filter, UNCATEGORIZED_FILTER);

  return filter;
}
