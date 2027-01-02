import { describe, it, expect, beforeAll, afterAll, inject, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { request } from 'node:http';
import { createServer, connect } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';
import { createSyncedBudget, type SyncedBudget } from './helpers/budget.js';
import { startActualServer } from './helpers/actual-server.js';
import { seedAccount } from './helpers/seed.js';

const ctx = inject('e2e');
const TOKEN = 'e2e-bearer';

// Reason: people upgrade the MCP server and their Actual server separately. Keep this a few releases
// behind E2E_SERVER_IMAGE.
const OLDER_SERVER_IMAGE = 'actualbudget/actual-server:26.9.0';

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

describe.skipIf(!ctx.syncId)('HTTP server with a bearer token (e2e)', () => {
  let server: ChildProcess;
  let base: string;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-http-'));
  const requestInit = { headers: { Authorization: `Bearer ${TOKEN}` } };

  beforeAll(async () => {
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn('node', ['build/index.js', '--sse', '--enable-bearer', '--port', String(port)], {
      env: {
        ...process.env,
        ACTUAL_SERVER_URL: ctx.url,
        ACTUAL_PASSWORD: ctx.password,
        ACTUAL_BUDGET_SYNC_ID: ctx.syncId,
        ACTUAL_DATA_DIR: dataDir,
        ACTUAL_SESSION_TOKEN: '',
        BEARER_TOKEN: TOKEN,
      },
      stdio: 'ignore',
    });
    await vi.waitFor(async () => expect((await fetch(`${base}/health`)).status).toBe(200), { timeout: 20_000 });
  });

  afterAll(() => {
    server?.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('serves /health without a token', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it.each(['/mcp', '/', '/sse'])('refuses %s without a valid token', async (route) => {
    expect((await fetch(`${base}${route}`)).status).toBe(401);
    const wrong = await fetch(`${base}${route}`, { headers: { Authorization: 'Bearer wrong' } });
    expect(wrong.status).toBe(401);
  });

  it('answers tool calls over streamable HTTP and legacy SSE, at the same time', async () => {
    const transports = [
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit }),
      new SSEClientTransport(new URL(`${base}/sse`), { requestInit }),
    ];
    const clients = await Promise.all(
      transports.map(async (transport) => {
        const client = new Client({ name: 'e2e-http', version: '1.0.0' }, { capabilities: {} });
        await client.connect(transport);
        return client;
      })
    );
    const results = await Promise.all(clients.map((c) => c.callTool({ name: 'get-accounts', arguments: {} })));
    for (const result of results) expect(JSON.stringify(result.content)).toContain('Checking');
    await Promise.all(clients.map((c) => c.close()));
  });

  it('exits cleanly on SIGTERM', async () => {
    const exited = new Promise<number | null>((resolve) => server.once('exit', resolve));
    server.kill('SIGTERM');
    expect(await exited).toBe(0);
  });
});

describe.skipIf(!ctx.syncId)('HTTP server without a bearer token (e2e)', () => {
  let server: ChildProcess;
  let port: number;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-local-only-'));
  const lanAddress = Object.values(os.networkInterfaces())
    .flat()
    .find((address) => address?.family === 'IPv4' && !address.internal)?.address;

  // Reason: fetch does not allow setting the Host header.
  const status = (method: string, route: string, headers: Record<string, string>): Promise<number | undefined> =>
    new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method, path: route, headers, agent: false }, (res) => {
        resolve(res.statusCode);
        res.destroy();
      });
      req.on('error', reject);
      req.end();
    });

  const canConnect = (host: string): Promise<boolean> =>
    new Promise((resolve) => {
      const socket = connect({ host, port, timeout: 5_000 });
      const finish = (connected: boolean): void => {
        socket.destroy();
        resolve(connected);
      };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
    });

  beforeAll(async () => {
    port = await freePort();
    server = spawn('node', ['build/index.js', '--sse', '--port', String(port)], {
      env: {
        ...process.env,
        ACTUAL_SERVER_URL: ctx.url,
        ACTUAL_PASSWORD: ctx.password,
        ACTUAL_BUDGET_SYNC_ID: ctx.syncId,
        ACTUAL_DATA_DIR: dataDir,
        ACTUAL_SESSION_TOKEN: '',
      },
      stdio: 'ignore',
    });
    await vi.waitFor(async () => expect(await status('GET', '/health', {})).toBe(200), { timeout: 20_000 });
  });

  afterAll(() => {
    server?.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('answers tool calls from this machine', async () => {
    const client = new Client({ name: 'e2e-local-only', version: '1.0.0' }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));
    const result = await client.callTool({ name: 'get-accounts', arguments: {} });
    expect(JSON.stringify(result.content)).toContain('Checking');
    await client.close();
  });

  it.each([
    ['POST', '/mcp'],
    ['POST', '/'],
    ['GET', '/sse'],
    ['POST', '/messages'],
  ])('refuses a foreign Host or Origin on %s %s', async (method, route) => {
    expect(await status(method, route, { Host: `evil.example:${port}` })).toBe(403);
    expect(await status(method, route, { Origin: 'https://evil.example' })).toBe(403);
  });

  it('serves /health whatever the Host header is', async () => {
    expect(await status('GET', '/health', { Host: 'actual-mcp:3000' })).toBe(200);
  });

  it.skipIf(!lanAddress)('does not accept connections on other network addresses', async () => {
    expect(await canConnect('127.0.0.1')).toBe(true);
    expect(await canConnect(lanAddress!)).toBe(false);
  });
});

describe.skipIf(!ctx.syncId)('local budget without a server URL (e2e)', () => {
  let budget: SyncedBudget;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-local-'));

  beforeAll(async () => {
    budget = await createSyncedBudget(ctx, 'E2E Local', async () => {
      await seedAccount('Local Checking', 12_345);
    });
    // Reason: only a downloaded copy records its sync ID, so fetch one the way a user would.
    const online = await createMcpClient(ctx, {
      env: {
        ACTUAL_SERVER_URL: ctx.url,
        ACTUAL_PASSWORD: ctx.password,
        ACTUAL_BUDGET_SYNC_ID: budget.syncId,
        ACTUAL_DATA_DIR: dataDir,
      },
    });
    const res = await online.callTool('get-accounts');
    await online.close();
    if (res.isError) throw new Error(res.text);
  });

  afterAll(() => {
    budget?.cleanup();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it.each([
    ['without a sync ID', false],
    ['with a sync ID', true],
  ])('opens the budget %s', async (_label, withId) => {
    const mcp = await createMcpClient(ctx, {
      env: {
        ACTUAL_SERVER_URL: '',
        ACTUAL_DATA_DIR: dataDir,
        ...(withId ? { ACTUAL_BUDGET_SYNC_ID: budget.syncId } : {}),
      },
    });
    const res = await mcp.callTool('get-accounts');
    await mcp.close();
    expect(res.isError, res.text).toBe(false);
    expect(res.text).toContain('123.45');
  });

  it('names the missing budget when the sync ID is wrong', async () => {
    const mcp = await createMcpClient(ctx, {
      env: { ACTUAL_SERVER_URL: '', ACTUAL_DATA_DIR: dataDir, ACTUAL_BUDGET_SYNC_ID: 'no-such-budget' },
    });
    const res = await mcp.callTool('get-accounts');
    await mcp.close();
    expect(res.isError).toBe(true);
    expect(res.text).toContain('no-such-budget');
  });
});

describe.skipIf(!ctx.syncId)('server URL without a sync ID (e2e)', () => {
  it('downloads a budget from the server', async () => {
    const mcp = await createMcpClient(ctx, {
      env: { ACTUAL_SERVER_URL: ctx.url, ACTUAL_PASSWORD: ctx.password },
    });
    const res = await mcp.callTool('get-accounts');
    await mcp.close();
    expect(res.isError, res.text).toBe(false);
  });
});

describe.skipIf(!ctx.syncId)('encrypted budget (e2e)', () => {
  const encryptionPassword = 'e2e-encryption-password';
  let budget: SyncedBudget;

  const openWith = (password: string): Promise<McpClientHandle> =>
    createMcpClient(ctx, {
      env: {
        ACTUAL_SERVER_URL: ctx.url,
        ACTUAL_PASSWORD: ctx.password,
        ACTUAL_BUDGET_SYNC_ID: budget.syncId,
        ACTUAL_BUDGET_ENCRYPTION_PASSWORD: password,
      },
    });

  beforeAll(async () => {
    budget = await createSyncedBudget(
      ctx,
      'E2E Encrypted',
      async () => {
        await seedAccount('Encrypted Checking', 12_345);
      },
      encryptionPassword
    );
  });

  afterAll(() => budget?.cleanup());

  it('reads and writes with the encryption password', async () => {
    const writer = await openWith(encryptionPassword);
    const create = await writer.callTool('create-payee', { name: 'Written Encrypted' });
    await writer.close();
    expect(create.isError, create.text).toBe(false);

    // Reason: a second client has its own data directory, so it has to decrypt what reached the server.
    const reader = await openWith(encryptionPassword);
    const accounts = await reader.callTool('get-accounts');
    const payees = await reader.callTool('get-payees');
    await reader.close();
    expect(accounts.text).toContain('Encrypted Checking');
    expect(payees.text).toContain('Written Encrypted');
  });

  it('a wrong encryption password gives a readable error', async () => {
    const mcp = await openWith('wrong');
    const res = await mcp.callTool('get-accounts');
    await mcp.close();
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Unable to decrypt file with this password');
  });
});

describe.skipIf(!ctx.syncId)('connection problems (e2e)', () => {
  it('a wrong password gives a readable error and the server keeps running', async () => {
    const mcp = await createMcpClient({ ...ctx, password: 'wrong' });
    const res = await mcp.callTool('get-accounts');
    const stillListsTools = (await mcp.client.listTools()).tools.length > 0;
    await mcp.close();
    expect(res.isError).toBe(true);
    expect(res.text).not.toContain('[object Object]');
    expect(stillListsTools).toBe(true);
  });

  it('reads and writes against an older Actual server', async () => {
    const older = await startActualServer(OLDER_SERVER_IMAGE);
    try {
      const budget = await createSyncedBudget(older, 'E2E Older', async () => {
        await seedAccount('Old Checking', 10_000);
      });
      budget.cleanup();
      const target = { ...older, syncId: budget.syncId };

      const writer = await createMcpClient(target);
      const create = await writer.callTool('create-payee', { name: 'Written To Old Server' });
      await writer.close();
      expect(create.isError, create.text).toBe(false);

      // Reason: a second client has its own data directory, so it can only see what reached the server.
      const reader = await createMcpClient(target);
      const accounts = await reader.callTool('get-accounts');
      const payees = await reader.callTool('get-payees');
      await reader.close();
      expect(accounts.text).toContain('Old Checking');
      expect(payees.text).toContain('Written To Old Server');
    } finally {
      await older.stop();
    }
  });
});
