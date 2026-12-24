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
import { buildInitConfig, getActualConnection, resetActualConnectionForTests } from './connection.js';
import { writeSession } from './session-store.js';

const SERVER = 'https://example.invalid';
const HINT = 'Not logged in to Actual — run "npx actual-mcp login"';

describe('ActualConnection with the session saved by login', () => {
  let dataDir: string;
  const saved = { ...process.env };
  const store = (token = 'stored-tok', serverURL = SERVER): void =>
    writeSession(dataDir, { serverURL, token, userId: 'u1' });

  beforeEach(() => {
    resetActualConnectionForTests();
    vi.clearAllMocks();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-conn-login-'));
    process.env.ACTUAL_DATA_DIR = dataDir;
    process.env.ACTUAL_SERVER_URL = SERVER;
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

  describe('buildInitConfig', () => {
    it('uses the stored session when no env credentials are set', () => {
      store();
      expect(buildInitConfig(dataDir)).toEqual({ dataDir, serverURL: SERVER, sessionToken: 'stored-tok' });
    });

    it('lets env ACTUAL_PASSWORD win over the stored session', () => {
      store();
      process.env.ACTUAL_PASSWORD = 'secret';
      expect(buildInitConfig(dataDir)).toEqual({ dataDir, serverURL: SERVER, password: 'secret' });
    });

    it('lets env ACTUAL_SESSION_TOKEN win over the stored session', () => {
      store();
      process.env.ACTUAL_SESSION_TOKEN = 'env-tok';
      expect(buildInitConfig(dataDir)).toEqual({ dataDir, serverURL: SERVER, sessionToken: 'env-tok' });
    });

    it('tolerates a trailing slash difference in the server URL', () => {
      store();
      process.env.ACTUAL_SERVER_URL = `${SERVER}/`;
      expect(buildInitConfig(dataDir)).toMatchObject({ sessionToken: 'stored-tok' });
    });

    it('never sends the stored token to a different server', () => {
      store();
      process.env.ACTUAL_SERVER_URL = 'https://other.invalid';
      expect(buildInitConfig(dataDir)).toEqual({ dataDir, serverURL: 'https://other.invalid', password: '' });
    });
  });

  describe('expired token', () => {
    const expired = (): Error =>
      Object.assign(new Error('Authentication failed: invalid or expired session token'), { code: 'token-expired' });

    it('tells the user to run login when the stored session is dead', async () => {
      store();
      vi.mocked(api.init).mockRejectedValueOnce(expired());
      await expect(getActualConnection().ensureReady()).rejects.toThrow(
        'Actual session expired — run "npx actual-mcp login"'
      );
    });

    it('keeps the original error when the dead token came from env, where login would not help', async () => {
      store();
      process.env.ACTUAL_SESSION_TOKEN = 'expired-token';
      vi.mocked(api.init).mockRejectedValueOnce(expired());
      await expect(getActualConnection().ensureReady()).rejects.toThrow('invalid or expired session token');
    });

    it('does not rewrite unrelated init failures of a stored session', async () => {
      store();
      vi.mocked(api.init).mockRejectedValueOnce(
        Object.assign(new Error('Authentication failed: server offline or unreachable'), { code: 'network-failure' })
      );
      await expect(getActualConnection().ensureReady()).rejects.toThrow('server offline or unreachable');
    });
  });

  it('reconnects with a freshly stored session after a failed init, without a restart', async () => {
    vi.mocked(api.init).mockRejectedValueOnce(new Error('Authentication failed'));
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'b1', cloudFileId: 'cb1' }] as never);

    const conn = getActualConnection();
    await expect(conn.ensureReady()).rejects.toThrow('Authentication failed');

    // The user runs `login` in another terminal.
    store('fresh-tok');
    await conn.ensureReady();
    expect(api.init).toHaveBeenLastCalledWith(expect.objectContaining({ sessionToken: 'fresh-tok' }));
  });

  describe('without any credential', () => {
    it('points to login when init finds no budgets because nobody is signed in', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([] as never);
      await expect(getActualConnection().ensureReady()).rejects.toThrow(HINT);
    });

    it('points to login when the download cannot list remote files', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'b1', cloudFileId: 'cb1' }] as never);
      vi.mocked(api.downloadBudget).mockRejectedValueOnce(new Error('Could not get remote files'));
      await expect(getActualConnection().ensureReady()).rejects.toThrow(HINT);
    });

    it('points to login when the saved session belongs to a different server', async () => {
      store('tok', 'https://other.invalid');
      vi.mocked(api.getBudgets).mockResolvedValue([] as never);
      await expect(getActualConnection().ensureReady()).rejects.toThrow(HINT);
    });

    it('keeps failures that login would not fix, e.g. a wrong sync id', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'b1', cloudFileId: 'cb1' }] as never);
      vi.mocked(api.downloadBudget).mockRejectedValueOnce(new Error('Budget "x" not found.'));
      const err = (await getActualConnection()
        .ensureReady()
        .catch((e: unknown) => e)) as Error;
      expect(err.message).toBe('Budget "x" not found.');
    });

    it('does not touch a setup that works without credentials', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'b1', cloudFileId: 'cb1' }] as never);
      await expect(getActualConnection().ensureReady()).resolves.toBeUndefined();
    });

    it('leaves errors alone when a password is configured', async () => {
      process.env.ACTUAL_PASSWORD = 'secret';
      vi.mocked(api.getBudgets).mockResolvedValue([] as never);
      const err = (await getActualConnection()
        .ensureReady()
        .catch((e: unknown) => e)) as Error;
      expect(err.message).toContain('No budgets found');
      expect(err.message).not.toContain('login');
    });
  });
});
