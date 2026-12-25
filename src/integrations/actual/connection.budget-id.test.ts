import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
});
