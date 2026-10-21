import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@actual-app/api', () => ({
  init: vi.fn(),
  getBudgets: vi.fn(),
  downloadBudget: vi.fn(),
  sync: vi.fn(),
  shutdown: vi.fn(),
}));

import * as api from '@actual-app/api';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getActualConnection, resetActualConnectionForTests } from './connection.js';
import { writeSession } from './session-store.js';

const HINT = 'Not logged in to Actual — run "npx actual-mcp login"';

describe('ActualConnection without any credential', () => {
  let dataDir: string;
  const saved = { ...process.env };

  beforeEach(() => {
    resetActualConnectionForTests();
    vi.clearAllMocks();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-conn-login-'));
    process.env.ACTUAL_DATA_DIR = dataDir;
    process.env.ACTUAL_SERVER_URL = 'https://example.invalid';
    delete process.env.ACTUAL_PASSWORD;
    delete process.env.ACTUAL_SESSION_TOKEN;
    vi.mocked(api.init).mockResolvedValue(undefined as never);
    vi.mocked(api.shutdown).mockResolvedValue(undefined as never);
    vi.mocked(api.downloadBudget).mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    resetActualConnectionForTests();
    process.env = { ...saved };
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('points to login when init finds no budgets because nobody is signed in', async () => {
    vi.mocked(api.getBudgets).mockResolvedValue([] as never);
    await expect(getActualConnection().ensureReady()).rejects.toThrow(HINT);
  });

  it('points to login when the saved session belongs to a different server', async () => {
    writeSession(dataDir, { serverURL: 'https://other.invalid', token: 'tok', userId: 'u1' });
    vi.mocked(api.getBudgets).mockResolvedValue([] as never);
    await expect(getActualConnection().ensureReady()).rejects.toThrow(HINT);
  });

  it('does not touch a setup that works without credentials', async () => {
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'b1', cloudFileId: 'cb1' }] as never);
    await expect(getActualConnection().ensureReady()).resolves.toBeUndefined();
  });

  it('leaves errors alone when a password is configured', async () => {
    process.env.ACTUAL_PASSWORD = 'secret';
    vi.mocked(api.getBudgets).mockResolvedValue([] as never);
    const err = await getActualConnection()
      .ensureReady()
      .catch((e: Error) => e);
    expect((err as Error).message).toContain('No budgets found');
    expect((err as Error).message).not.toContain('login');
  });
});
