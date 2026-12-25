// Fetches transactions and related data for get-transactions tool
import { runAqlQueries } from '../../actual-api.js';
import { fetchAllCategories, fetchAllCategoryGroups } from '../../core/data/fetch-categories.js';
import type { Transaction } from '../../core/types/domain.js';
import type { ParsedGetTransactionsInput } from './input-parser.js';

export interface TransactionPage {
  transactions: Transaction[];
  total: number;
}

export class GetTransactionsDataFetcher {
  /**
   * Resolves the category filter to an ID, matching categoryName exactly (case-insensitive).
   *
   * @param input - Parsed get-transactions input
   * @returns The category ID, or undefined when no category filter was given
   * @throws Error when no category, or more than one, has the given name
   */
  async resolveCategoryId(input: ParsedGetTransactionsInput): Promise<string | undefined> {
    if (input.categoryId !== undefined) return input.categoryId;
    if (input.categoryName === undefined) return undefined;

    const wanted = input.categoryName.trim().toLowerCase();
    const matches = (await fetchAllCategories()).filter((c) => c.name.trim().toLowerCase() === wanted);
    if (matches.length === 1) return matches[0].id;
    if (matches.length === 0) {
      throw new Error(`No category named "${input.categoryName}". Use get-grouped-categories to see category names.`);
    }

    const groupNames = new Map((await fetchAllCategoryGroups()).map((g) => [g.id, g.name]));
    const listed = matches.map((c) => `${groupNames.get(c.group_id) ?? c.group_id} / ${c.name} (${c.id})`).join(', ');
    throw new Error(`Category name "${input.categoryName}" is ambiguous: ${listed}. Use categoryId instead.`);
  }

  /**
   * Fetches one page of whole transactions (splits grouped) plus the total number of matches.
   *
   * @param filter - ActualQL filter from buildTransactionFilter
   * @param limit - Top-level transactions per page
   * @param offset - Top-level transactions to skip
   * @returns The page and the total count, both in top-level transactions
   */
  async fetchPage(filter: Record<string, unknown>, limit: number, offset: number): Promise<TransactionPage> {
    // Reason: Actual's account-view order; AQL appends `id` to an explicit orderBy, so pages are stable.
    // Reason: one connection operation, so a sync can't change the data between page and total.
    const [transactions, ids] = (await runAqlQueries([
      (q) =>
        q('transactions')
          .filter(filter)
          .options({ splits: 'grouped' })
          .select(['*', { payee_name: 'payee.name' }, { category_name: 'category.name' }])
          .orderBy([{ date: 'desc' }, 'starting_balance_flag', { sort_order: 'desc' }])
          .limit(limit)
          .offset(offset),
      // Reason: a $count aggregate in grouped mode falls back to inline mode and counts split
      // lines (execTransactionsGrouped, isAggregateQuery branch); the page counts top-level rows.
      // ponytail: loads every matching id to count them, so each page costs as much as all matches;
      // a raw COUNT(DISTINCT IFNULL(parent_id, id)) would be cheaper if large budgets get slow.
      (q) => q('transactions').filter(filter).options({ splits: 'grouped' }).select(['id']),
    ])) as [Transaction[] | null, Array<{ id: string }> | null];
    return { transactions: transactions ?? [], total: (ids ?? []).length };
  }
}
