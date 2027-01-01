import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('@actual-app/api', () => ({
  init: vi.fn(),
  getBudgets: vi.fn(),
  downloadBudget: vi.fn(),
  getPreferences: vi.fn(),
  loadBudget: vi.fn(),
  sync: vi.fn(),
  shutdown: vi.fn(),
}));

import * as api from '@actual-app/api';
import { getActualConnection, resetActualConnectionForTests } from './connection.js';

describe('ActualConnection budget choice with a server URL', () => {
  beforeEach(() => {
    resetActualConnectionForTests();
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('ACTUAL_SERVER_URL', 'https://example.invalid');
    vi.stubEnv('ACTUAL_PASSWORD', 'secret');
    vi.stubEnv('ACTUAL_BUDGET_SYNC_ID', '');
    vi.stubEnv('ACTUAL_BUDGET_ENCRYPTION_PASSWORD', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetActualConnectionForTests();
  });

  it.each([
    [
      'the sync ID (groupId), not the cloud file ID',
      [{ id: 'local-1', cloudFileId: 'cloud-1', groupId: 'sync-1', name: 'B' }],
      'sync-1',
    ],
    [
      'the first budget that has a sync ID',
      [
        { id: 'local-1', name: 'Local' },
        { id: 'local-2', cloudFileId: 'cloud-2', groupId: 'sync-2', name: 'Remote' },
      ],
      'sync-2',
    ],
    [
      'the cloud file ID when no budget has a sync ID',
      [{ id: 'local-1', cloudFileId: 'cloud-1', name: 'B' }],
      'cloud-1',
    ],
    ['the local ID when there is nothing else', [{ id: 'local-1', name: 'B' }], 'local-1'],
  ])('without ACTUAL_BUDGET_SYNC_ID, downloads by %s', async (_label, budgets, expected) => {
    vi.mocked(api.getBudgets).mockResolvedValue(budgets as never);
    await getActualConnection().ensureReady();
    expect(api.downloadBudget).toHaveBeenCalledExactlyOnceWith(expected, undefined);
  });

  it('uses ACTUAL_BUDGET_SYNC_ID as given when it is set', async () => {
    vi.stubEnv('ACTUAL_BUDGET_SYNC_ID', 'chosen');
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'local-1', groupId: 'sync-1', name: 'B' }] as never);
    await getActualConnection().ensureReady();
    expect(api.downloadBudget).toHaveBeenCalledExactlyOnceWith('chosen', undefined);
  });

  describe('with local copies that may be outdated', () => {
    const local = (n: number, groupId: string | null = `sync-${n}`): object => ({
      id: `local-${n}`,
      cloudFileId: `cloud-${n}`,
      groupId,
      name: `Budget ${n}`,
    });
    const remote = (n: number, groupId: string | null = `sync-${n}`): object => ({
      state: 'remote',
      cloudFileId: `cloud-${n}`,
      groupId,
      name: `Budget ${n}`,
    });
    let dataDir: string;

    beforeEach(() => {
      dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-budget-id-'));
      vi.stubEnv('ACTUAL_DATA_DIR', dataDir);
      for (const id of ['local-1', 'local-2']) {
        fs.mkdirSync(path.join(dataDir, id));
        fs.writeFileSync(path.join(dataDir, id, 'db.sqlite'), `data of ${id}`);
      }
    });

    afterEach(() => {
      fs.rmSync(dataDir, { recursive: true, force: true });
    });

    it.each([
      ['keeps the first local copy when it is current', [local(2), local(1), remote(1), remote(2)], 'sync-2'],
      ['skips a copy whose budget was deleted', [local(1), local(2), remote(3), remote(2)], 'sync-2'],
      ['uses a server budget when every copy was deleted', [local(1), remote(3)], 'sync-3'],
      ['stays on the same budget after a sync reset', [local(1, 'old'), local(2), remote(2), remote(1)], 'sync-1'],
      ['does not switch budgets while a reset is unfinished', [local(1), remote(1, null), remote(2)], 'sync-1'],
      ['tries the local copy when the server lists nothing', [local(1)], 'sync-1'],
    ])('%s', async (_label, budgets, expected) => {
      vi.mocked(api.getBudgets).mockResolvedValue(budgets as never);
      await getActualConnection().ensureReady();
      expect(api.downloadBudget).toHaveBeenCalledExactlyOnceWith(expected, undefined);
    });

    it('saves the local database before a reset budget replaces it', async () => {
      const saved = path.join(dataDir, 'local-1', 'db.before-reset-sync-1.sqlite');
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1)] as never);
      vi.mocked(api.downloadBudget).mockImplementationOnce(async () => {
        expect(fs.readFileSync(saved, 'utf8')).toBe('data of local-1');
      });
      await getActualConnection().ensureReady();
      expect(api.downloadBudget).toHaveBeenCalledOnce();
    });

    it('keeps the saved database in the budget folder whatever the sync ID contains', async () => {
      const syncId = 'x/../../new';
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1, syncId)] as never);
      await getActualConnection().ensureReady();
      expect(fs.readdirSync(dataDir)).toEqual(['local-1', 'local-2']);
      expect(fs.readdirSync(path.join(dataDir, 'local-1'))).toEqual(['db.before-reset-x%2F..%2F..%2Fnew.sqlite']);
    });

    it('saves the copy that gets replaced even if it has no sync ID', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, null), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(fs.readdirSync(path.join(dataDir, 'local-1'))).toContain('db.before-reset-sync-1.sqlite');
    });

    it('moves the rollback journal of an interrupted write along with the database', async () => {
      const dir = path.join(dataDir, 'local-1');
      fs.writeFileSync(path.join(dir, 'db.sqlite-journal'), 'journal');
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(fs.readFileSync(path.join(dir, 'db.before-reset-sync-1.sqlite-journal'), 'utf8')).toBe('journal');
      expect(fs.existsSync(path.join(dir, 'db.sqlite-journal'))).toBe(false);
    });

    it('retries the download when an earlier attempt already saved and removed the database', async () => {
      const dir = path.join(dataDir, 'local-1');
      fs.renameSync(path.join(dir, 'db.sqlite'), path.join(dir, 'db.before-reset-sync-1.sqlite'));
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(api.downloadBudget).toHaveBeenCalledExactlyOnceWith('sync-1', undefined);
      expect(fs.readdirSync(dir)).toEqual(['db.before-reset-sync-1.sqlite']);
    });

    it('never overwrites a database that was saved earlier', async () => {
      const dir = path.join(dataDir, 'local-1');
      fs.writeFileSync(path.join(dir, 'db.before-reset-sync-1.sqlite'), 'unsynced changes');
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(fs.readFileSync(path.join(dir, 'db.before-reset-sync-1.sqlite'), 'utf8')).toBe('unsynced changes');
      expect(fs.readdirSync(dir)).toEqual(['db.before-reset-sync-1-2.sqlite', 'db.before-reset-sync-1.sqlite']);
    });

    it('does not download a reset budget when the local database cannot be saved', async () => {
      // Reason: the sync ID makes the file name too long for the file system, so the rename fails.
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1, 'x'.repeat(300))] as never);
      await expect(getActualConnection().ensureReady()).rejects.toThrow('ENAMETOOLONG');
      expect(api.downloadBudget).not.toHaveBeenCalled();
    });

    it('downloads a reset budget when the local database is missing', async () => {
      fs.rmSync(path.join(dataDir, 'local-1', 'db.sqlite'));
      vi.mocked(api.getBudgets).mockResolvedValue([local(1, 'old'), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(api.downloadBudget).toHaveBeenCalledExactlyOnceWith('sync-1', undefined);
    });

    it('saves nothing when the local copy is current', async () => {
      vi.mocked(api.getBudgets).mockResolvedValue([local(1), remote(1)] as never);
      await getActualConnection().ensureReady();
      expect(fs.readdirSync(path.join(dataDir, 'local-1'))).toEqual(['db.sqlite']);
    });
  });

  it('names ACTUAL_BUDGET_SYNC_ID when the budget cannot be opened', async () => {
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'local-1', groupId: 'sync-1', name: 'B' }] as never);
    vi.mocked(api.downloadBudget).mockRejectedValueOnce(new Error('unknown problem'));
    await expect(getActualConnection().ensureReady()).rejects.toThrow(/unknown problem.*ACTUAL_BUDGET_SYNC_ID/);
  });

  it('passes the error on unchanged when ACTUAL_BUDGET_SYNC_ID is set', async () => {
    vi.stubEnv('ACTUAL_BUDGET_SYNC_ID', 'chosen');
    vi.mocked(api.getBudgets).mockResolvedValue([{ id: 'local-1', groupId: 'sync-1', name: 'B' }] as never);
    const error = new Error('not found');
    vi.mocked(api.downloadBudget).mockRejectedValueOnce(error);
    await expect(getActualConnection().ensureReady()).rejects.toBe(error);
  });
});
