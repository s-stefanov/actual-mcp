import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export interface CallToolResponse {
  text: string;
  isError: boolean;
  raw: unknown;
}

export interface McpClientHandle {
  callTool: (name: string, args?: Record<string, unknown>) => Promise<CallToolResponse>;
  /** The underlying SDK client, for tools/list, resources and prompts. */
  client: Client;
  /** Lines on stdout that were not valid JSON-RPC. Must stay empty (#180). */
  protocolErrors: Error[];
  close: () => Promise<void>;
}

export interface McpClientOptions {
  /** Start with --enable-write. Defaults to true. */
  enableWrite?: boolean;
  /** Replaces the server/budget variables, e.g. to run without a server URL. */
  env?: Record<string, string>;
  /** Path to the server entry point. Defaults to build/index.js. */
  entry?: string;
}

/**
 * Spawns the built MCP server (build/index.js --enable-write) as a stdio child
 * wired to the shared container, and connects an SDK Client over stdio.
 * ACTUAL_SYNC_TTL_MS=0 forces a sync before every tool call so this separate
 * process always sees seeded + mutated data (spec §7.3).
 */
export async function createMcpClient(
  ctx: { url: string; password: string; syncId: string },
  { enableWrite = true, env, entry = 'build/index.js' }: McpClientOptions = {}
): Promise<McpClientHandle> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-mcp-'));

  // Reason: a developer's own ACTUAL_* variables must never point the tests at a real budget.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      (pair): pair is [string, string] => pair[1] !== undefined && !pair[0].startsWith('ACTUAL_')
    )
  );
  const transport = new StdioClientTransport({
    command: 'node',
    args: enableWrite ? [entry, '--enable-write'] : [entry],
    env: {
      ...inherited,
      ACTUAL_SYNC_TTL_MS: '0',
      ACTUAL_DATA_DIR: dataDir,
      ...(env ?? {
        ACTUAL_SERVER_URL: ctx.url,
        ACTUAL_PASSWORD: ctx.password,
        ACTUAL_BUDGET_SYNC_ID: ctx.syncId,
      }),
    },
  });

  const client = new Client({ name: 'e2e-client', version: '1.0.0' }, { capabilities: {} });
  const protocolErrors: Error[] = [];
  client.onerror = (err): void => void protocolErrors.push(err);
  await client.connect(transport);

  return {
    client,
    protocolErrors,
    callTool: async (name, args = {}) => {
      const result = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content?: Array<{ type: string; text?: string }>;
      };
      const text = (result.content ?? [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('');
      return { text, isError: result.isError === true, raw: result };
    },
    close: async () => {
      await client.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
