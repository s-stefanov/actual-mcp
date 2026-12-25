import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';

const ctx = inject('e2e');

describe.skipIf(!ctx.syncId)('accounts + transactions (e2e)', () => {
  let mcp: McpClientHandle;

  beforeAll(async () => {
    mcp = await createMcpClient(ctx);
  });

  afterAll(async () => {
    await mcp?.close();
  });

  it('get-accounts returns the seeded accounts (happy path, JSON)', async () => {
    const res = await mcp.callTool('get-accounts', {});
    expect(res.isError).toBe(false);
    const accounts = JSON.parse(res.text) as Array<{ id: string; name: string }>;
    const names = accounts.map((a) => a.name);
    expect(names).toContain('Checking');
    expect(names).toContain('Savings');
  });

  it('get-transactions returns seeded transactions (happy path, Markdown)', async () => {
    const res = await mcp.callTool('get-transactions', {
      accountId: ctx.ids.accounts['Checking'],
      startDate: '2025-01-01',
      endDate: '2025-01-31',
    });
    expect(res.isError).toBe(false);
    expect(res.text).toContain('Whole Foods');
  });

  it('get-transactions without accountId searches across all accounts', async () => {
    // Reason: accountId became optional in #242; omitting it fetches every
    // account (on- and off-budget) instead of returning an error.
    const res = await mcp.callTool('get-transactions', {
      startDate: '2025-01-01',
      endDate: '2025-01-31',
    });
    expect(res.isError).toBe(false);
    expect(res.text).toContain('Whole Foods');
    expect(res.text).toContain('Employer');
  });

  it('create-transaction persists and is visible via get-transactions (mutation + persistence)', async () => {
    const token = `E2E ${randomUUID()}`;
    const create = await mcp.callTool('create-transaction', {
      // Reason: create-transaction's real schema (CreateTransactionArgsSchema) names
      // the account field `account`, not `accountId` — confirmed in
      // src/tools/create-transaction/index.ts / src/types.ts. Amount is an integer
      // in cents (no decimal places), e.g. -1234 == -$12.34.
      account: ctx.ids.accounts['Checking'],
      amount: -1234,
      date: '2025-02-10',
      payee_name: token,
      notes: token,
    });
    expect(create.isError).toBe(false);

    const read = await mcp.callTool('get-transactions', {
      accountId: ctx.ids.accounts['Checking'],
      startDate: '2025-02-01',
      endDate: '2025-02-28',
    });
    expect(read.isError).toBe(false);
    expect(read.text).toContain(token);
  });

  it('query lists seeded payees (read-only ActualQL, JSON)', async () => {
    const res = await mcp.callTool('query', { table: 'payees', select: ['name'] });
    expect(res.isError).toBe(false);
    const body = JSON.parse(res.text) as { rows: Array<{ name: string }> };
    expect(body.rows.map((r) => r.name)).toContain('Whole Foods');
  });

  it('query rejects a table outside the allowlist (failure path)', async () => {
    const res = await mcp.callTool('query', { table: 'preferences' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Unknown table "preferences"');
  });

  it('get-transactions pages with limit and offset', async () => {
    // Reason: Checking holds exactly the two seeded rows in Jan 2025; the create test
    // writes to February and the import test to Savings in March.
    const range = { accountId: ctx.ids.accounts['Checking'], startDate: '2025-01-01', endDate: '2025-01-31' };

    const first = await mcp.callTool('get-transactions', { ...range, limit: 1 });
    expect(first.isError).toBe(false);
    expect(first.text).toContain('Showing 1–1 of 2 matching transactions. Next page: offset 1.');

    const second = await mcp.callTool('get-transactions', { ...range, limit: 1, offset: 1 });
    expect(second.text).toContain('Showing 2–2 of 2 matching transactions.');
  });

  it('get-transactions matches categoryName exactly', async () => {
    const partial = await mcp.callTool('get-transactions', { categoryName: 'Grocer' });
    expect(partial.isError).toBe(true);

    const exact = await mcp.callTool('get-transactions', { categoryName: 'groceries' });
    expect(exact.isError).toBe(false);
    expect(exact.text).toContain('Whole Foods');
  });

  it('get-transactions uncategorized finds an uncategorized transaction', async () => {
    const token = `E2E ${randomUUID()}`;
    const create = await mcp.callTool('create-transaction', {
      account: ctx.ids.accounts['Checking'],
      amount: -999,
      date: '2025-02-11',
      payee_name: token,
      notes: token,
    });
    expect(create.isError).toBe(false);

    const mine = await mcp.callTool('get-transactions', { uncategorized: true, payeeName: token });
    expect(mine.isError).toBe(false);
    expect(mine.text.toLowerCase()).toContain(token.toLowerCase());

    // Reason: other tests add uncategorized rows to the shared budget, so only assert that
    // categorized seeds stay out rather than expecting an exact result.
    const all = await mcp.callTool('get-transactions', { uncategorized: true });
    expect(all.text).not.toContain('Whole Foods');
  });

  it('get-transactions returns a split whole when only a line matches, counted once', async () => {
    // Reason: June 2024 holds no other Checking transactions, so this split is the only match.
    const create = await mcp.callTool('create-transaction', {
      account: ctx.ids.accounts['Checking'],
      date: '2024-06-10',
      amount: -5000,
      subtransactions: [
        { amount: -3000, category: ctx.ids.categories['Groceries'] },
        { amount: -2000, category: ctx.ids.categories['Dining'] },
      ],
    });
    expect(create.isError).toBe(false);

    const res = await mcp.callTool('get-transactions', {
      accountId: ctx.ids.accounts['Checking'],
      startDate: '2024-06-01',
      endDate: '2024-06-30',
      categoryName: 'Groceries',
    });
    expect(res.isError).toBe(false);
    expect(res.text).toContain('Showing 1–1 of 1 matching transactions.');
    expect(res.text).toContain('(Split)');
    expect(res.text.match(/\| ↳ /g)).toHaveLength(2);
  });
});
