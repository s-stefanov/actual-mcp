import * as api from '@actual-app/api';
import { seedAccount, seedCategoryGroup } from './seed.js';

const monthKey = (offset: number): string => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// Reason: most reports cover "the last N months", so the ledger is dated relative to today. The 1st is
// used for the current month because balances leave out future-dated transactions.
export const THIS_MONTH = monthKey(0);
export const LAST_MONTH = monthKey(-1);
export const TODAY_RANGE = { startDate: `${THIS_MONTH}-01`, endDate: `${THIS_MONTH}-28` };

/** Expected totals in cents, worked out by hand from the transactions in seedLedger. */
export const EXPECTED = {
  income: 300_000,
  groceries: 11_550, // 85.50 + 30.00 split line
  dining: 3_000, // 20.00 + 10.00, both split lines
  shopping: 1_500, // 20.00 bought, 5.00 refunded
  uncategorized: 1_500,
  expenses: 17_550,
  net: 282_450,
  checking: 563_450,
  savings: 15_000,
  netWorth: 578_450,
  lastMonthNetWorth: 296_000,
  groceriesBudget: 20_000,
};

export interface LedgerIds {
  checking: string;
  savings: string;
  groceries: string;
  dining: string;
  shopping: string;
  salary: string;
}

/**
 * A small household ledger with the cases that reports tend to get wrong: a split, a split with a
 * transfer line, a plain transfer, a refund and an uncategorized expense.
 */
export async function seedLedger(): Promise<LedgerIds> {
  const checking = await seedAccount('Checking', 0);
  const savings = await seedAccount('Savings', 0);
  const { catIds } = await seedCategoryGroup('Everyday', ['Groceries', 'Dining', 'Shopping']);
  const { catIds: incomeIds } = await seedCategoryGroup('Income', ['Salary'], { isIncome: true });
  const { Groceries: groceries, Dining: dining, Shopping: shopping } = catIds;
  const salary = incomeIds['Salary'];

  const toSavings = (await api.getPayees()).find((p) => p.transfer_acct === savings)?.id;
  if (!toSavings) throw new Error('No transfer payee for Savings');

  const date = `${THIS_MONTH}-01`;
  const lastMonth = `${LAST_MONTH}-15`;
  // Reason: Actual accepts a payee on a split line, but the published type leaves it out.
  const transactions = [
    { date: lastMonth, amount: 300_000, payee_name: 'Employer', category: salary },
    { date: lastMonth, amount: -4_000, payee_name: 'Whole Foods', category: groceries },
    { date, amount: 300_000, payee_name: 'Employer', category: salary },
    { date, amount: -8_550, payee_name: 'Whole Foods', category: groceries },
    {
      date,
      amount: -5_000,
      payee_name: 'Costco',
      subtransactions: [
        { amount: -3_000, category: groceries },
        { amount: -2_000, category: dining },
      ],
    },
    {
      date,
      amount: -6_000,
      payee_name: 'Costco',
      subtransactions: [
        { amount: -1_000, category: dining },
        { amount: -5_000, payee: toSavings },
      ],
    },
    { date, amount: -1_500, payee_name: 'Corner Shop' },
    { date, amount: -2_000, payee_name: 'Outfitter', category: shopping },
    { date, amount: 500, payee_name: 'Outfitter', category: shopping },
    { date, amount: -10_000, payee: toSavings },
  ];
  await api.addTransactions(checking, transactions as Parameters<typeof api.addTransactions>[1], {
    runTransfers: true,
    learnCategories: false,
  });
  await api.setBudgetAmount(THIS_MONTH, groceries, EXPECTED.groceriesBudget);

  return { checking, savings, groceries, dining, shopping, salary };
}
