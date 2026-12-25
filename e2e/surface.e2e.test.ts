import { describe, it, expect, beforeAll, afterAll, inject } from 'vitest';
import * as api from '@actual-app/api';
import * as fs from 'fs';
import { createMcpClient, type McpClientHandle } from './helpers/mcp-client.js';
import { createSyncedBudget, type SyncedBudget } from './helpers/budget.js';
import { seedAccount } from './helpers/seed.js';

const ctx = inject('e2e');
const BIG = 2_500;
const PAGE = 1_000;

describe.skipIf(!ctx.syncId)('tool list, prompts and README (e2e)', () => {
  let writable: McpClientHandle;
  let readOnly: McpClientHandle;

  beforeAll(async () => {
    writable = await createMcpClient(ctx);
    readOnly = await createMcpClient(ctx, { enableWrite: false });
  });

  afterAll(async () => {
    await writable?.close();
    await readOnly?.close();
  });

  it('hides and refuses write tools without --enable-write', async () => {
    const all = (await writable.client.listTools()).tools.map((t) => t.name);
    const read = (await readOnly.client.listTools()).tools.map((t) => t.name);
    expect(read).toContain('query');
    expect(read.length).toBeLessThan(all.length);
    const writePrefix = /^(create|update|delete|merge|set|hold|reset|import|run|add|remove|rename|organize)-/;
    expect(read.filter((name) => writePrefix.test(name))).toEqual([]);

    const res = await readOnly.callTool('create-payee', { name: 'Nope' });
    expect(res.isError).toBe(true);
    expect((await readOnly.callTool('get-payees')).text).not.toContain('Nope');
  });

  it('every tool is called by some e2e test', async () => {
    const source = fs
      .readdirSync('e2e')
      .filter((file) => file.endsWith('.e2e.test.ts'))
      .map((file) => fs.readFileSync(`e2e/${file}`, 'utf8'))
      .join('\n');
    const { tools } = await writable.client.listTools();
    expect(tools.map((t) => t.name).filter((name) => !source.includes(`'${name}'`))).toEqual([]);
  });

  it('every prompt renders', async () => {
    const { prompts } = await readOnly.client.listPrompts();
    expect(prompts.length).toBeGreaterThan(0);
    for (const { name } of prompts) {
      const prompt = await readOnly.client.getPrompt({ name, arguments: {} });
      expect(prompt.messages.length, name).toBeGreaterThan(0);
    }
  });

  it('every query example in the README runs', async () => {
    const readme = fs.readFileSync('README.md', 'utf8');
    const examples = [...readme.matchAll(/```json\n([\s\S]*?)```/g)]
      .map((match) => match[1])
      .filter((block) => block.includes('"table"'));
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      const res = await readOnly.callTool('query', JSON.parse(example) as Record<string, unknown>);
      expect(res.isError, `${example}\n${res.text}`).toBe(false);
    }
  });
});

describe.skipIf(!ctx.syncId)('large budget paging (e2e)', () => {
  let budget: SyncedBudget;
  let mcp: McpClientHandle;

  beforeAll(async () => {
    budget = await createSyncedBudget(ctx, 'E2E Large', async () => {
      const account = await seedAccount('Checking', 0);
      // Reason: many rows share a date, so an unstable sort would repeat or drop rows between pages.
      await api.addTransactions(
        account,
        Array.from({ length: BIG }, (_, i) => ({
          date: `2025-01-${String((i % 5) + 1).padStart(2, '0')}`,
          amount: -(i + 1),
          notes: `row-${i}-`,
        })),
        { learnCategories: false, runTransfers: false }
      );
    });
    mcp = await createMcpClient({ ...ctx, syncId: budget.syncId }, { enableWrite: false });
  });

  afterAll(async () => {
    await mcp?.close();
    budget?.cleanup();
  });

  it('get-transactions pages through every row once', async () => {
    const seen: string[] = [];
    for (let offset = 0; offset < BIG; offset += PAGE) {
      const res = await mcp.callTool('get-transactions', { limit: PAGE, offset });
      expect(res.isError).toBe(false);
      expect(res.text).toContain(`of ${BIG} matching transactions.`);
      seen.push(...(res.text.match(/row-\d+-/g) ?? []));
    }
    expect(seen).toHaveLength(BIG);
    expect(new Set(seen).size).toBe(BIG);
  });

  it('get-transactions defaults to 100 rows and points to the next page', async () => {
    const res = await mcp.callTool('get-transactions', {});
    expect(res.text.match(/row-\d+-/g)).toHaveLength(100);
    expect(res.text).toContain('Next page: offset 100.');
  });
});
