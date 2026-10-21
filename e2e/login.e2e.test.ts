import { spawn } from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import { createMcpClient } from './helpers/mcp-client.js';

const ctx = inject('e2e');

/** Run `node build/index.js <args>` with the password piped on stdin; resolves with the exit code and output. */
function runCli(args: string[], dataDir: string, stdin = ''): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ACTUAL_SERVER_URL: ctx.url, ACTUAL_DATA_DIR: dataDir };
    delete env.ACTUAL_PASSWORD;
    delete env.ACTUAL_SESSION_TOKEN;
    const child = spawn('node', ['build/index.js', ...args], { env });
    let output = '';
    child.stdout.on('data', (d: Buffer) => (output += d.toString()));
    child.stderr.on('data', (d: Buffer) => (output += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
    child.stdin.end(stdin);
  });
}

describe.skipIf(!ctx.syncId)('login / logout (e2e)', () => {
  let dataDir: string;

  beforeAll(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-login-'));
  });

  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('rejects a wrong password and saves nothing', async () => {
    const res = await runCli(['login'], dataDir, 'definitely-wrong\n');
    expect(res.code).toBe(1);
    expect(fs.existsSync(path.join(dataDir, 'mcp-session.json'))).toBe(false);
  });

  it('password login saves a session that the server then uses without env credentials', async () => {
    const res = await runCli(['login'], dataDir, `${ctx.password}\n`);
    expect(res.output).toContain('Logged in');
    expect(res.code).toBe(0);
    expect(fs.existsSync(path.join(dataDir, 'mcp-session.json'))).toBe(true);

    const mcp = await createMcpClient({ ...ctx, password: '' }, dataDir);
    try {
      const accounts = await mcp.callTool('get-accounts', {});
      expect(accounts.isError).toBe(false);
      expect(accounts.text).toContain('Checking');
    } finally {
      await mcp.close();
    }
  });

  it('logout removes the session locally and says so when the server cannot revoke it', async () => {
    const file = path.join(dataDir, 'mcp-session.json');
    expect(fs.existsSync(file)).toBe(true);

    const res = await runCli(['logout'], dataDir);
    expect(res.code).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
    // Reason: the pinned server image (26.10.0) predates POST /account/logout, so revocation is not possible
    // there; the CLI must say so instead of claiming the session is gone. Update once the image has the route.
    expect(res.output).toContain('does not support remote logout');
  });
});
