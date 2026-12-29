// ----------------------------
// SCHEDULE LINKS: check transactions before linking them to a schedule
// ----------------------------

import { findLinkProblem, getTransactionsByIds, type LinkableTransaction } from '../../actual-schedule-api.js';

/**
 * Checks that every transaction exists and is not linked to another schedule.
 *
 * @param ids - Transaction IDs to link
 * @param scheduleId - The schedule they will be linked to (null for a schedule not created yet)
 * @returns The transactions, or an error message
 */
export async function checkLinkableTransactions(
  ids: string[],
  scheduleId: string | null
): Promise<{ transactions: LinkableTransaction[] } | { error: string }> {
  const transactions = await getTransactionsByIds([...new Set(ids)]);
  const problem = findLinkProblem(ids, transactions, scheduleId);
  if (problem) {
    return { error: problem };
  }
  return { transactions };
}
