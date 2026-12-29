import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ENTRY = fileURLToPath(new URL('./index.ts', import.meta.url));
const TSX = import.meta.resolve('tsx');
// Reason: a loaded budget keeps the event loop alive. This timer does the same without one.
const KEEP_ALIVE = 'data:text/javascript,setInterval(()=>{},1000)';

// Runs the real entry point as a child process, because the bug is in how it handles its own stdio.
describe('stdio client disconnect', () => {
  let dataDir: string;
  let child: ChildProcessWithoutNullStreams;
  let stdout: string;
  let exitCode: Promise<number | null>;

  const send = (message: Record<string, unknown>): void => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };

  /** Resolve to 'timeout' instead of failing, so the assertion shows what happened. */
  const within = <T>(promise: Promise<T>, ms = 5000): Promise<T | 'timeout'> =>
    Promise.race([promise, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms))]);

  const replyTo = (id: number): Promise<string> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (stdout.includes(`"id":${id}`)) resolve('replied');
      };
      child.stdout.on('data', check);
      check();
    });

  beforeEach(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), 'actual-mcp-stdio-'));
    const env: NodeJS.ProcessEnv = { ...process.env, ACTUAL_DATA_DIR: dataDir };
    delete env.ACTUAL_SERVER_URL;
    child = spawn(process.execPath, ['--import', TSX, '--import', KEEP_ALIVE, ENTRY], { cwd: dataDir, env });
    exitCode = new Promise((resolve) => child.once('exit', resolve));
    stdout = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', () => {});

    await new Promise<void>((resolve) => {
      child.stderr.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('(stdio) started')) resolve();
      });
    });
  }, 30_000);

  afterEach(async () => {
    child.kill('SIGKILL');
    await exitCode;
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('exits with code 0 when the client closes stdin', async () => {
    child.stdin.end();

    expect(await within(exitCode)).toBe(0);
  }, 15_000);

  it('exits with code 0 when the client closes every pipe during a tool call', async () => {
    send({ id: 1, method: 'tools/call', params: { name: 'get-accounts', arguments: {} } });
    child.stdout.destroy();
    child.stderr.destroy();
    child.stdin.end();

    expect(await within(exitCode)).toBe(0);
  }, 15_000);

  it('keeps answering when the client closes only stderr', async () => {
    child.stderr.destroy();
    // Fails, because the data directory is empty, and logs to the closed stderr on the way.
    send({ id: 1, method: 'tools/call', params: { name: 'get-accounts', arguments: {} } });
    expect(await within(replyTo(1))).toBe('replied');

    send({ id: 2, method: 'ping' });
    expect(await within(replyTo(2))).toBe('replied');
  }, 15_000);
});
