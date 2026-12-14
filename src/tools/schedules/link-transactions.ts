// ----------------------------
// SCHEDULE LINKS: check transactions before linking them to a schedule
// ----------------------------

import { getTransactionsByIds, type LinkableTransaction } from '../../actual-schedule-api.js';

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
  const unique = [...new Set(ids)];
  const transactions = await getTransactionsByIds(unique);
  const found = new Set(transactions.map((t) => t.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) {
    return { error: `No transaction with ID ${missing.join(', ')}` };
  }
  const linkedElsewhere = transactions.filter((t) => t.schedule && t.schedule !== scheduleId);
  if (linkedElsewhere.length > 0) {
    const list = linkedElsewhere.map((t) => `${t.id} (schedule ${t.schedule})`).join(', ');
    return { error: `Already linked to another schedule: ${list}. Unlink it in Actual first.` };
  }
  return { transactions };
}
