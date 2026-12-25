// Groups transactions by payee for spending-by-payee tool
import { splitLegs } from '../../core/aggregation/split-legs.js';
import type { Transaction } from '../../core/types/domain.js';
import type { PayeeSpending } from './types.js';

export class PayeeAggregator {
  /**
   * Total spend (or income) per payee across the given transactions.
   *
   * Transfers are excluded: they move money between the user's own accounts
   * and would otherwise show up as large, meaningless "payees". Split lines are
   * totalled separately, since each can have its own payee or be a transfer.
   */
  aggregate(transactions: Transaction[], includeIncome: boolean): PayeeSpending[] {
    const totals = new Map<string, PayeeSpending>();

    transactions.forEach((transaction) => {
      // Reason: a split with several lines for one payee is still one purchase, so count it once.
      const counted = new Set<string>();
      splitLegs(transaction)
        .filter((leg) => !leg.transfer_id)
        .filter((leg) => (includeIncome ? leg.amount > 0 : leg.amount < 0))
        .forEach((leg) => {
          const id = leg.payee ?? 'unknown';
          const name = leg.payee_name ?? 'Unknown payee';

          const existing = totals.get(id) ?? { id, name, total: 0, transactions: 0, average: 0, share: 0 };
          existing.total += Math.abs(leg.amount);
          if (!counted.has(id)) existing.transactions += 1;
          counted.add(id);
          totals.set(id, existing);
        });
    });

    const grandTotal = [...totals.values()].reduce((sum, payee) => sum + payee.total, 0);

    return [...totals.values()]
      .map((payee) => ({
        ...payee,
        average: payee.transactions > 0 ? payee.total / payee.transactions : 0,
        share: grandTotal > 0 ? (payee.total / grandTotal) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);
  }
}
