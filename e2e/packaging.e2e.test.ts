import { describe, it, expect, afterAll, inject } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GenericContainer, Wait } from 'testcontainers';
import { createMcpClient } from './helpers/mcp-client.js';

const ctx = inject('e2e');
const run = promisify(execFile);
const BUILD_TIMEOUT = 600_000;

// These test what users install, not the working tree: the npm tarball and the Docker image.
describe.skipIf(!ctx.syncId)('published packages (e2e)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-pack-'));

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it(
    'the npm tarball installs and answers a tool call',
    async () => {
      const { stdout } = await run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dir]);
      const [{ filename }] = JSON.parse(stdout) as Array<{ filename: string }>;
      await run('npm', ['init', '-y'], { cwd: dir });
      await run('npm', ['install', '--no-audit', '--no-fund', `./${filename}`], { cwd: dir, maxBuffer: 2 ** 26 });

      const mcp = await createMcpClient(ctx, { entry: path.join(dir, 'node_modules/actual-mcp/build/index.js') });
      const res = await mcp.callTool('get-accounts');
      await mcp.close();
      expect(res.isError, res.text).toBe(false);
      expect(res.text).toContain('Checking');
    },
    BUILD_TIMEOUT
  );

  it(
    'the Docker image starts, passes the README healthcheck and enforces the token',
    async () => {
      const image = 'actual-mcp:e2e';
      await run('docker', ['build', '-t', image, '.'], { maxBuffer: 2 ** 26 });
      const container = await new GenericContainer(image)
        .withCommand(['--sse', '--enable-bearer'])
        .withEnvironment({ BEARER_TOKEN: 'e2e', ACTUAL_DATA_DIR: '/data' })
        .withExposedPorts(3000)
        .withWaitStrategy(Wait.forHttp('/health', 3000).forStatusCode(200))
        .start();
      try {
        const health = await container.exec(['wget', '-qO-', 'http://127.0.0.1:3000/health']);
        expect(health.exitCode).toBe(0);
        expect(health.output).toContain('"ok"');
        const mcp = await fetch(`http://${container.getHost()}:${container.getMappedPort(3000)}/mcp`);
        expect(mcp.status).toBe(401);
      } finally {
        await container.stop();
      }
    },
    BUILD_TIMEOUT
  );
});
