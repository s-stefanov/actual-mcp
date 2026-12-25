import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';
import { createSyncedBudget, type SyncedBudget } from './helpers/budget.js';
import { EXPECTED, LAST_MONTH, THIS_MONTH, TODAY_RANGE, seedLedger, type LedgerIds } from './helpers/ledger.js';

const ctx = inject('e2e');

// Every report reads the same hand-checked ledger, so each one has to agree on the same totals.
describe.skipIf(!ctx.syncId)('report totals (e2e)', () => {
  let budget: SyncedBudget;
  let ids: LedgerIds;
  let mcp: McpClientHandle;

  const callJson = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const res = await mcp.callTool(name, args);
    expect(res.isError, res.text).toBe(false);
    return JSON.parse(res.text) as T;
  };

  beforeAll(async () => {
    budget = await createSyncedBudget(ctx, 'E2E Reports', async () => {
      ids = await seedLedger();
    });
    mcp = await createMcpClient({ ...ctx, syncId: budget.syncId }, { enableWrite: false });
  });

  afterAll(async () => {
    await mcp?.close();
    budget?.cleanup();
  });

  it('get-accounts returns exact balances', async () => {
    const accounts = await callJson<Array<{ name: string; balance: string }>>('get-accounts', {});
    const balances = Object.fromEntries(accounts.map((a) => [a.name, a.balance]));
    expect(balances).toEqual({ Checking: '5,634.50', Savings: '150.00' });
  });

  it('spending-by-category counts split lines and uncategorized, not transfers', async () => {
    const res = await mcp.callTool('spending-by-category', TODAY_RANGE);
    expect(res.isError).toBe(false);
    expect(res.text).toContain('| Groceries | -115.50 | 2 |');
    expect(res.text).toContain('| Dining | -30.00 | 2 |');
    expect(res.text).toContain('| Shopping | -15.00 | 2 |');
    expect(res.text).toContain('| Uncategorized | -15.00 | 1 |');
    expect(res.text).not.toContain('Salary');
  });

  it('spending-by-category includes income on request', async () => {
    const res = await mcp.callTool('spending-by-category', { ...TODAY_RANGE, includeIncome: true });
    expect(res.text).toContain('| Salary | 3,000.00 | 1 |');
  });

  it('monthly-summary returns exact income, expenses and savings', async () => {
    const res = await mcp.callTool('monthly-summary', { months: 2 });
    expect(res.isError).toBe(false);
    expect(res.text).toContain('| 3,000.00 | 175.50 | 2,824.50 |');
    expect(res.text).toContain('| 3,000.00 | 40.00 | 2,960.00 |');
  });

  it('balance-history ends on the current balance', async () => {
    const res = await mcp.callTool('balance-history', { accountId: ids.checking, months: 2 });
    expect(res.isError).toBe(false);
    expect(res.text).toContain('5,634.50');
    expect(res.text).toContain('2,960.00');
  });

  it('net-worth equals the sum of the account balances', async () => {
    const report = await callJson<{ months: Array<{ month: string; netWorth: number }> }>('net-worth', { months: 2 });
    expect(report.months.map((m) => [m.month, m.netWorth])).toEqual([
      [LAST_MONTH, EXPECTED.lastMonthNetWorth],
      [THIS_MONTH, EXPECTED.netWorth],
    ]);
  });

  it('budget-vs-actual returns budgeted, spent and balance per category', async () => {
    const report = await callJson<{
      months: Array<{
        groups: Array<{ categories: Array<{ name: string; budgeted: number; spent: number; balance: number }> }>;
      }>;
      overspentCategories: Array<{ name: string }>;
    }>('budget-vs-actual', { months: 1 });
    const categories = report.months[0].groups.flatMap((g) => g.categories);
    expect(categories.find((c) => c.name === 'Groceries')).toMatchObject({
      budgeted: EXPECTED.groceriesBudget,
      spent: EXPECTED.groceries,
      balance: EXPECTED.groceriesBudget - EXPECTED.groceries,
    });
    expect(report.overspentCategories.map((c) => c.name).sort()).toEqual(['Dining', 'Shopping']);
  });

  it('cash-flow leaves transfers out, including a transfer inside a split', async () => {
    const report = await callJson<{ periods: Array<{ key: string; net: number }> }>('cash-flow', { months: 1 });
    expect(report.periods).toHaveLength(1);
    expect(report.periods[0]).toMatchObject({ key: THIS_MONTH, net: EXPECTED.net });
  });

  it('cash-flow weekly periods add up to the same net', async () => {
    const report = await callJson<{ summary: { net: number } }>('cash-flow', { months: 1, interval: 'weekly' });
    expect(report.summary.net).toBe(EXPECTED.net);
  });

  it('category-trends counts split lines', async () => {
    const report = await callJson<{
      categories: Array<{ name: string; amountsByMonth: Record<string, number> }>;
    }>('category-trends', { months: 2 });
    const byName = Object.fromEntries(report.categories.map((c) => [c.name, c.amountsByMonth]));
    expect(byName['Groceries']).toEqual({ [LAST_MONTH]: 4_000, [THIS_MONTH]: EXPECTED.groceries });
    expect(byName['Dining']).toEqual({ [LAST_MONTH]: 0, [THIS_MONTH]: EXPECTED.dining });
  });

  it('category-trends nets refunds against spending', async () => {
    const report = await callJson<{ categories: Array<{ name: string; total: number }> }>('category-trends', {
      months: 1,
    });
    expect(report.categories.find((c) => c.name === 'Shopping')?.total).toBe(EXPECTED.shopping);
  });

  it('spending-by-payee leaves out a transfer inside a split', async () => {
    const report = await callJson<{ payees: Array<{ name: string; total: number }> }>('spending-by-payee', TODAY_RANGE);
    const totals = Object.fromEntries(report.payees.map((p) => [p.name, p.total]));
    expect(totals).toEqual({ 'Whole Foods': 8_550, Costco: 6_000, Outfitter: 2_000, 'Corner Shop': 1_500 });
  });

  it('query agrees with the reports', async () => {
    const { rows } = await callJson<{ rows: Array<Record<string, unknown>> }>('query', {
      table: 'transactions',
      filter: { 'category.name': 'Groceries', date: { $gte: TODAY_RANGE.startDate } },
      select: [{ total: { $sum: '$amount' } }],
    });
    expect(rows).toEqual([{ total: -EXPECTED.groceries }]);
  });

  it('the account transactions resource shows payee and category names', async () => {
    const res = await mcp.client.readResource({ uri: `actual://accounts/${ids.checking}/transactions` });
    const text = (res.contents[0] as { text: string }).text;
    expect(text).toContain('Whole Foods');
    expect(text).toContain('Groceries');
  });

  it('account resources list both accounts and the balance', async () => {
    const { resources } = await mcp.client.listResources();
    expect(resources.map((r) => r.name).sort()).toEqual(['Checking', 'Savings']);
    const res = await mcp.client.readResource({ uri: `actual://accounts/${ids.checking}` });
    expect((res.contents[0] as { text: string }).text).toContain('Balance: 5,634.50');
  });
});
