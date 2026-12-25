import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';
import { createSyncedBudget, type SyncedBudget } from './helpers/budget.js';
import { TODAY_RANGE, seedLedger, type LedgerIds } from './helpers/ledger.js';

const ctx = inject('e2e');

describe.skipIf(!ctx.syncId)('budget currency and number format (e2e)', () => {
  let budget: SyncedBudget;
  let ids: LedgerIds;
  let mcp: McpClientHandle;

  beforeAll(async () => {
    budget = await createSyncedBudget(ctx, 'E2E Euro', async (lib) => {
      ids = await seedLedger();
      await lib.send('preferences/save', { id: 'defaultCurrencyCode', value: 'EUR' });
      await lib.send('preferences/save', { id: 'numberFormat', value: 'dot-comma' });
    });
    mcp = await createMcpClient({ ...ctx, syncId: budget.syncId }, { enableWrite: false });
  });

  afterAll(async () => {
    await mcp?.close();
    budget?.cleanup();
  });

  it.each([
    ['get-accounts', {}, '5.634,50 €'],
    ['get-transactions', { ...TODAY_RANGE, minAmount: -90, maxAmount: -80 }, '-85,50 €'],
    ['spending-by-category', TODAY_RANGE, '-115,50 €'],
    ['monthly-summary', { months: 1 }, '2.824,50 €'],
    ['balance-history', { months: 1 }, '5.634,50 €'],
  ] as Array<[string, Record<string, unknown>, string]>)(
    '%s shows euros and no dollar sign',
    async (name, args, expected) => {
      const res = await mcp.callTool(name, args);
      expect(res.isError).toBe(false);
      // Reason: Intl puts a no-break space before the currency sign.
      expect(res.text.replace(/\u00a0/g, ' ')).toContain(expected);
      expect(res.text).not.toContain('$');
    }
  );

  it('account resource shows euros', async () => {
    const res = await mcp.client.readResource({ uri: `actual://accounts/${ids.checking}` });
    const text = (res.contents[0] as { text: string }).text.replace(/\u00a0/g, ' ');
    expect(text).toContain('5.634,50 €');
  });
});
