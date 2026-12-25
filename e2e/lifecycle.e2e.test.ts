import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';
import { createSyncedBudget, type SyncedBudget } from './helpers/budget.js';
import { seedLedger, type LedgerIds } from './helpers/ledger.js';

const ctx = inject('e2e');
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;

interface Row {
  id: string;
  [field: string]: unknown;
}

// Create, change and delete each kind of object, reading it back after every step.
describe.skipIf(!ctx.syncId)('write tool lifecycles (e2e)', () => {
  let budget: SyncedBudget;
  let ids: LedgerIds;
  let mcp: McpClientHandle;

  const ok = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const res = await mcp.callTool(name, args);
    expect(res.isError, `${name}: ${res.text}`).toBe(false);
    return res.text;
  };
  const json = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> =>
    JSON.parse(await ok(name, args)) as T;
  const createdId = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const id = (await ok(name, args)).match(UUID)?.[0];
    if (!id) throw new Error(`${name} did not return an id`);
    return id;
  };
  const rows = async (args: Record<string, unknown>): Promise<Row[]> =>
    (await json<{ rows: Row[] }>('query', args)).rows;
  const findTransactions = (notes: string): Promise<Row[]> =>
    rows({
      table: 'transactions',
      filter: { notes },
      select: ['id', 'amount', 'category', 'account', 'transfer_id'],
      splits: 'all',
    });

  beforeAll(async () => {
    budget = await createSyncedBudget(ctx, 'E2E Lifecycle', async () => {
      ids = await seedLedger();
    });
    mcp = await createMcpClient({ ...ctx, syncId: budget.syncId });
  });

  afterAll(async () => {
    await mcp?.close();
    budget?.cleanup();
  });

  it('transaction: create, update, delete', async () => {
    const notes = 'lifecycle-txn';
    await ok('create-transaction', { account: ids.checking, date: '2025-05-01', amount: -1250, notes });
    const [created] = await findTransactions(notes);
    expect(created).toMatchObject({ amount: -1250, category: null });

    await ok('update-transaction', { id: created.id, amount: -1500, category: ids.groceries });
    expect(await findTransactions(notes)).toEqual([
      expect.objectContaining({ id: created.id, amount: -1500, category: ids.groceries }),
    ]);

    await ok('delete-transaction', { id: created.id });
    expect(await findTransactions(notes)).toEqual([]);
  });

  it('transfer: creates both sides, and deleting one removes the other', async () => {
    const range = { startDate: '2025-05-02', endDate: '2025-05-02' };
    await ok('create-transaction', {
      account: ids.checking,
      date: range.startDate,
      amount: -7777,
      transfer_account_id: ids.savings,
    });
    const both = await rows({
      table: 'transactions',
      filter: { date: range.startDate },
      select: ['id', 'amount', 'account', 'transfer_id'],
    });
    expect(both).toHaveLength(2);
    const out = both.find((t) => t.account === ids.checking);
    const into = both.find((t) => t.account === ids.savings);
    expect(out).toMatchObject({ amount: -7777, transfer_id: into?.id });
    expect(into).toMatchObject({ amount: 7777, transfer_id: out?.id });

    await ok('delete-transaction', { id: out?.id });
    expect(await ok('get-transactions', range)).toContain('No matching transactions.');
  });

  it('import: the same imported_id is not added twice, and dryRun adds nothing', async () => {
    const transactions = [
      { imported_id: 'bank-1', date: '2025-05-03', amount: -12.5, payee_name: 'Bakery', notes: 'lifecycle-import' },
    ];
    await ok('import-transactions', { accountId: ids.checking, transactions, dryRun: true });
    expect(await findTransactions('lifecycle-import')).toHaveLength(0);

    await ok('import-transactions', { accountId: ids.checking, transactions });
    await ok('import-transactions', { accountId: ids.checking, transactions });
    expect(await findTransactions('lifecycle-import')).toEqual([expect.objectContaining({ amount: -1250 })]);
  });

  it('category group and category: create, update, delete', async () => {
    const groupId = await createdId('create-category-group', { name: 'Travel' });
    const categoryId = await createdId('create-category', { name: 'Flights', groupId });
    await ok('update-category-group', { id: groupId, name: 'Trips' });
    await ok('update-category', { id: categoryId, name: 'Trains' });

    const groups = await json<Array<{ id: string; name: string; categories: Row[] }>>('get-grouped-categories');
    const group = groups.find((g) => g.id === groupId);
    expect(group?.name).toBe('Trips');
    expect(group?.categories.map((c) => c.name)).toEqual(['Trains']);

    await ok('delete-category', { id: categoryId });
    await ok('delete-category-group', { id: groupId });
    expect(await ok('get-grouped-categories')).not.toContain(groupId);
  });

  it('create-category in the income group makes an income category', async () => {
    const [income] = await rows({
      table: 'categories',
      filter: { id: ids.salary },
      select: ['id', 'group', 'is_income'],
    });
    const id = await createdId('create-category', { name: 'Bonus', groupId: income.group });
    expect(await rows({ table: 'categories', filter: { id }, select: ['id', 'is_income'] })).toEqual([
      expect.objectContaining({ is_income: true }),
    ]);
  });

  it('payee: create, rename, merge, delete', async () => {
    const keep = await createdId('create-payee', { name: 'Cafe' });
    const duplicate = await createdId('create-payee', { name: 'Cafe 2' });
    await ok('update-payee', { id: keep, name: 'Coffee House' });
    await ok('create-transaction', {
      account: ids.checking,
      date: '2025-05-04',
      amount: -400,
      payee: duplicate,
      notes: 'lifecycle-merge',
    });

    await ok('merge-payees', { targetId: keep, mergeIds: [duplicate] });
    const merged = await rows({
      table: 'transactions',
      filter: { notes: 'lifecycle-merge' },
      select: ['id', 'payee.name'],
    });
    expect(merged).toEqual([expect.objectContaining({ 'payee.name': 'Coffee House' })]);
    expect(await ok('get-payees')).not.toContain(duplicate);

    await ok('delete-payee', { id: keep });
    expect(await ok('get-payees')).not.toContain(keep);
  });

  it('rule: create, apply to a new transaction, update, delete', async () => {
    const payee = await createdId('create-payee', { name: 'Ruled Shop' });
    const rule = {
      stage: null,
      conditionsOp: 'and',
      conditions: [{ field: 'payee', op: 'is', value: payee }],
      actions: [{ field: 'category', op: 'set', value: ids.dining }],
    };
    const id = await createdId('create-rule', rule);
    await ok('import-transactions', {
      accountId: ids.checking,
      transactions: [{ date: '2025-05-05', amount: -3, payee, notes: 'lifecycle-rule' }],
    });
    expect(await findTransactions('lifecycle-rule')).toEqual([expect.objectContaining({ category: ids.dining })]);

    await ok('update-rule', { ...rule, id, actions: [{ field: 'category', op: 'set', value: ids.shopping }] });
    const updated = (await json<Array<Row & { actions: Array<{ value: string }> }>>('get-rules')).find(
      (r) => r.id === id
    );
    expect(updated?.actions[0].value).toBe(ids.shopping);

    await ok('delete-rule', { id });
    expect(await ok('get-rules')).not.toContain(id);
  });

  it('budget: carryover, hold and reset', async () => {
    const month = '2025-05';
    interface Month {
      forNextMonth: number;
      categoryGroups: Array<{ categories: Array<Row & { carryover?: boolean }> }>;
    }
    const read = (): Promise<Month> => json<Month>('get-budget-month', { month });
    const carryover = (m: Month): boolean | undefined =>
      m.categoryGroups.flatMap((g) => g.categories).find((c) => c.id === ids.groceries)?.carryover;

    await ok('set-budget-carryover', { month, categoryId: ids.groceries, flag: true });
    expect(carryover(await read())).toBe(true);
    await ok('set-budget-carryover', { month, categoryId: ids.groceries, flag: false });
    expect(carryover(await read())).toBe(false);

    // Reason: only money that is available to budget can be held, so give May some income first.
    await ok('create-transaction', { account: ids.checking, date: '2025-05-01', amount: 50_000, category: ids.salary });
    await ok('hold-budget-for-next-month', { month, value: 5_000 });
    expect(Math.abs((await read()).forNextMonth)).toBe(5_000);
    await ok('reset-budget-hold', { month });
    expect(Math.abs((await read()).forNextMonth)).toBe(0);
  });

  it('custom report: create, partial update keeps other fields, delete', async () => {
    const id = await createdId('create-custom-report', { name: 'By payee', conditionsOp: 'and', groupBy: 'Payee' });
    await ok('update-custom-report', { id, name: 'Renamed' });
    const report = (await json<Row[]>('get-custom-reports')).find((r) => r.id === id);
    expect(report).toMatchObject({ name: 'Renamed', groupBy: 'Payee' });

    await ok('delete-custom-report', { id });
    expect(await ok('get-custom-reports')).not.toContain(id);
  });

  it('dashboard: page and widget create, change, move, delete', async () => {
    const pageId = await createdId('create-dashboard-page', { name: 'Page' });
    const spare = await createdId('create-dashboard-page', { name: 'Spare' });
    const widgets = async (): Promise<Row[]> => {
      const pages = await json<Array<Row & { widgets: Row[] }>>('get-dashboards');
      return pages.find((p) => p.id === pageId)?.widgets ?? [];
    };

    await ok('rename-dashboard-page', { id: pageId, name: 'Spending Plan' });
    await ok('add-dashboard-widget', {
      dashboard_page_id: pageId,
      type: 'markdown-card',
      meta: { content: 'hello' },
      x: 0,
      y: 0,
      width: 4,
      height: 2,
    });
    const [widget] = await widgets();
    expect(widget).toMatchObject({ type: 'markdown-card', width: 4 });

    await ok('update-dashboard-widget', { id: widget.id, meta: { content: 'changed' } });
    await ok('organize-dashboard', { widgets: [{ id: widget.id, x: 2, y: 1, width: 6, height: 3 }] });
    expect(await widgets()).toEqual([
      expect.objectContaining({
        x: 2,
        y: 1,
        width: 6,
        height: 3,
        meta: expect.objectContaining({ content: 'changed' }),
      }),
    ]);

    await ok('remove-dashboard-widget', { id: widget.id });
    expect(await widgets()).toEqual([]);
    await ok('delete-dashboard-page', { id: pageId });
    await ok('delete-dashboard-page', { id: spare });
    expect(await ok('get-dashboards')).not.toContain('Spending Plan');
  });

  it.each([
    ['delete-transaction', { id: 'missing' }],
    ['delete-category', { id: 'missing' }],
    ['create-category', { name: 'X', groupId: 'missing' }],
    ['merge-payees', { targetId: 'missing', mergeIds: ['missing-2'] }],
    ['update-custom-report', { id: 'missing', name: 'X' }],
    ['delete-dashboard-page', { id: 'missing' }],
    ['get-budget-month', { month: '1900-01' }],
  ])('%s with an unknown target returns a readable error', async (name, args) => {
    const res = await mcp.callTool(name, args);
    expect(res.isError).toBe(true);
    expect(res.text).not.toContain('[object Object]');
    expect(res.text.length).toBeGreaterThan('Error: '.length);
  });

  it('kept stdout clean through every call above', () => {
    expect(mcp.protocolErrors).toEqual([]);
  });
});
