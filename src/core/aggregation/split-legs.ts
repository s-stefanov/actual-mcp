import type { Transaction } from '../types/domain.js';

/**
 * The rows of a transaction that carry its real category, payee and amount: the lines of a split,
 * or the transaction itself.
 *
 * @param transaction - Transaction as returned by the Actual API, with splits grouped
 * @returns The split lines, or a one-item array
 */
export function splitLegs(transaction: Transaction): Transaction[] {
  // # Reason: ordinary transactions arrive with an empty `subtransactions` array, so test its length.
  return transaction.subtransactions?.length ? transaction.subtransactions : [transaction];
}
