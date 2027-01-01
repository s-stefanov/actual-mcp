import { describe, it, expect, beforeEach, afterEach, inject } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as api from '@actual-app/api';
import { startActualServer, type ActualServerHandle } from './helpers/actual-server.js';
import { createSyncedBudget, type ActualLib } from './helpers/budget.js';
import { createMcpClient, type CallToolResponse } from './helpers/mcp-client.js';
import { seedAccount } from './helpers/seed.js';

const ctx = inject('e2e');

// Each case needs a server that holds only its own budgets, so it cannot use the shared container.
describe.skipIf(!ctx.syncId)('server URL without a sync ID, with a local copy (e2e)', () => {
  let server: ActualServerHandle;
  let dataDir: string;

  beforeEach(async () => {
    server = await startActualServer();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-outdated-'));
  });

  afterEach(async () => {
    await server?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  /** Creates a budget on the server with one account, named after the budget. */
  const createBudget = async (name: string): Promise<string> => {
    const budget = await createSyncedBudget(server, name, async () => {
      await seedAccount(`${name} account`, 10_000);
    });
    budget.cleanup();
    return budget.syncId;
  };

  /** Starts the MCP server on the shared data directory, makes one call and stops it again. */
  const call = async (tool: string, args = {}, env: Record<string, string> = {}): Promise<CallToolResponse> => {
    const mcp = await createMcpClient(ctx, {
      env: { ACTUAL_SERVER_URL: server.url, ACTUAL_PASSWORD: server.password, ACTUAL_DATA_DIR: dataDir, ...env },
    });
    try {
      return await mcp.callTool(tool, args);
    } finally {
      await mcp.close();
    }
  };

  /** Runs an action the way another device would: with its own data directory. */
  const onOtherDevice = async (action: (lib: ActualLib) => Promise<void>): Promise<void> => {
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-other-'));
    try {
      await action(await api.init({ dataDir: otherDir, serverURL: server.url, password: server.password }));
    } finally {
      await api.shutdown();
      fs.rmSync(otherDir, { recursive: true, force: true });
    }
  };

  const deleteBudget = (syncId: string): Promise<void> =>
    onOtherDevice(async (lib) => {
      const cloudFileId = (await api.getBudgets()).find((b) => b.groupId === syncId)?.cloudFileId;
      await lib.send('delete-budget', { cloudFileId });
      expect((await api.getBudgets()).some((b) => b.groupId === syncId)).toBe(false);
    });

  const resetSync = (syncId: string): Promise<void> =>
    onOtherDevice(async (lib) => {
      await api.downloadBudget(syncId);
      expect(await lib.send('sync-reset')).toEqual({});
    });

  it('opens another budget after the first one was deleted on the server', async () => {
    const first = await createBudget('First');
    expect((await call('get-accounts')).text).toContain('First account');
    await createBudget('Second');
    await deleteBudget(first);

    const res = await call('get-accounts');
    expect(res.isError, res.text).toBe(false);
    expect(res.text).toContain('Second account');
  });

  it('names ACTUAL_BUDGET_SYNC_ID when the only budget was deleted on the server', async () => {
    const only = await createBudget('Only');
    expect((await call('get-accounts')).text).toContain('Only account');
    await deleteBudget(only);

    const res = await call('get-accounts');
    expect(res.isError).toBe(true);
    expect(res.text).toContain('ACTUAL_BUDGET_SYNC_ID');
  });

  it('opens the same budget after a sync reset, and keeps the replaced database', async () => {
    const first = await createBudget('First');
    await createBudget('Second');
    const env = { ACTUAL_BUDGET_SYNC_ID: first };
    expect((await call('get-accounts', {}, env)).text).toContain('First account');
    await resetSync(first);

    const res = await call('get-accounts');
    expect(res.isError, res.text).toBe(false);
    expect(res.text).toContain('First account');
    const [budgetDir] = fs.readdirSync(dataDir).filter((dir) => fs.existsSync(path.join(dataDir, dir, 'db.sqlite')));
    expect(fs.readdirSync(path.join(dataDir, budgetDir)).filter((f) => f.startsWith('db.before-reset-'))).toHaveLength(
      1
    );
  });

  it('does not switch to another budget while a sync reset is unfinished', async () => {
    const first = await createBudget('First');
    await createBudget('Second');
    expect((await call('get-accounts', {}, { ACTUAL_BUDGET_SYNC_ID: first })).text).toContain('First account');
    // Reason: a reset first clears the sync ID on the server; the upload that sets a new one comes later.
    const post = async (route: string, body: object): Promise<{ data?: { token: string } }> => {
      const res = await fetch(`${server.url}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { data?: { token: string } };
    };
    let fileId: string | undefined;
    await onOtherDevice(async () => {
      fileId = (await api.getBudgets()).find((b) => b.groupId === first)?.cloudFileId;
    });
    const login = await post('/account/login', { loginMethod: 'password', password: server.password });
    await post('/sync/reset-user-file', { token: login.data?.token, fileId });

    const res = await call('get-accounts');
    expect(res.isError, res.text).toBe(true);
    expect(res.text).toContain('ACTUAL_BUDGET_SYNC_ID');
  });

  it('stays on the budget that is already downloaded when the server has several', async () => {
    const ids = [await createBudget('First'), await createBudget('Second')];
    for (const [i, name] of ['First', 'Second'].entries()) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      expect((await call('get-accounts', {}, { ACTUAL_BUDGET_SYNC_ID: ids[i] })).text).toContain(`${name} account`);
      expect((await call('get-accounts')).text).toContain(`${name} account`);
    }
  });
});
