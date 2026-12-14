import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';

const ctx = inject('e2e');

interface ScheduleView {
  id: string;
  name: string;
  category: { id: string; name: string | null } | null;
  amount?: number;
  amountRange?: { min: number; max: number };
  amountOp: string;
  postsTransaction: boolean;
  upcoming?: string[];
}

describe.skipIf(!ctx.syncId)('schedules (e2e)', () => {
  // Reason: two clients are two MCP sessions, so delete-schedule's per-session guard can be checked.
  let mcp: McpClientHandle;
  let otherSession: McpClientHandle;
  let scheduleId = '';

  const schedules = async (args: Record<string, unknown> = {}): Promise<ScheduleView[]> => {
    const res = await mcp.callTool('get-schedules', args);
    expect(res.isError).toBe(false);
    return JSON.parse(res.text) as ScheduleView[];
  };

  beforeAll(async () => {
    mcp = await createMcpClient(ctx);
    otherSession = await createMcpClient(ctx);
  });

  afterAll(async () => {
    await mcp?.close();
    await otherSession?.close();
  });

  const groceries = {
    name: 'E2E Groceries',
    account: 'Checking',
    payee: 'Whole Foods',
    amount: -8_500,
    category: 'Groceries',
    recurrence: { frequency: 'monthly', start: '2030-01-31', monthDays: [-1], weekend: 'before' },
  };

  it('get-schedules returns without error (happy path)', async () => {
    expect(Array.isArray(await schedules())).toBe(true);
  });

  it('create-schedule with dryRun saves nothing', async () => {
    const res = await mcp.callTool('create-schedule', { ...groceries, dryRun: true });
    expect(res.isError).toBe(false);
    expect(JSON.parse(res.text).wouldCreate.upcoming.length).toBeGreaterThan(0);

    expect((await schedules()).some((s) => s.name === groceries.name)).toBe(false);
  });

  it('create-schedule persists, with names resolved and a category, and links a transaction', async () => {
    const res = await mcp.callTool('create-schedule', {
      ...groceries,
      linkTransactionIds: [ctx.ids.transactions['grocery-1']],
    });
    expect(res.isError).toBe(false);
    scheduleId = JSON.parse(res.text).schedule.id;

    const found = (await schedules({ upcomingCount: 3 })).find((s) => s.id === scheduleId);
    expect(found?.category?.id).toBe(ctx.ids.categories['Groceries']);
    expect(found?.upcoming).toHaveLength(3);

    // The link persisted: the same transaction cannot be linked to a second schedule.
    const again = await mcp.callTool('create-schedule', {
      ...groceries,
      name: 'E2E second link',
      linkTransactionIds: [ctx.ids.transactions['grocery-1']],
    });
    expect(again.isError).toBe(true);
    expect(again.text).toContain('Already linked');
  });

  it('update-schedule changes the amount to a range, auto-posts and clears the category', async () => {
    const res = await mcp.callTool('update-schedule', {
      id: scheduleId,
      amountRange: { min: -9_000, max: -8_000 },
      postsTransaction: true,
      category: null,
    });
    expect(res.isError).toBe(false);

    const found = (await schedules()).find((s) => s.id === scheduleId);
    expect(found).toMatchObject({
      amountOp: 'isbetween',
      amountRange: { min: -9_000, max: -8_000 },
      postsTransaction: true,
      category: null,
    });
  });

  it('create-schedule rejects invalid input (failure path)', async () => {
    const res = await mcp.callTool('create-schedule', { ...groceries, name: 'E2E bad', amount: -85.5 });
    expect(res.isError).toBe(true);
  });

  it('delete-schedule refuses another session, then deletes in the creating session', async () => {
    const refused = await otherSession.callTool('delete-schedule', { id: scheduleId });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('allowPreexisting');

    const res = await mcp.callTool('delete-schedule', { id: scheduleId });
    expect(res.isError).toBe(false);
    expect((await schedules({ includeCompleted: true })).some((s) => s.id === scheduleId)).toBe(false);
  });
});
