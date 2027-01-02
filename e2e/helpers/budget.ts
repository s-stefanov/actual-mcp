import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as api from '@actual-app/api';

export type ActualLib = Awaited<ReturnType<typeof api.init>>;

export interface SyncedBudget {
  syncId: string;
  /** Data directory holding a complete local copy of the budget. */
  dataDir: string;
  cleanup: () => void;
}

/**
 * Creates a budget, seeds it, uploads it to the server and closes the API again.
 * Test files that need exact totals use their own budget, so other files' writes cannot skew them.
 *
 * @param server - URL and password of the running Actual server
 * @param name - Unique budget name
 * @param seed - Fills the budget; runs inside an import, before the upload
 * @param encryptionPassword - Encrypts the budget with a new key made from this password
 * @returns The sync ID, plus the local copy the upload came from
 */
export async function createSyncedBudget(
  server: { url: string; password: string },
  name: string,
  seed: (lib: ActualLib) => Promise<void>,
  encryptionPassword?: string
): Promise<SyncedBudget> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-e2e-seed-'));
  const cleanup = (): void => fs.rmSync(dataDir, { recursive: true, force: true });

  try {
    const lib = await api.init({ dataDir, serverURL: server.url, password: server.password });
    await api.runImport(name, () => seed(lib));

    // Reason: sync-reset uploads the local budget, which gives it a groupId (the sync ID).
    await lib.send('sync-reset' as never);
    if (encryptionPassword) {
      // Reason: key-make reports failures in its result, and an unencrypted budget would make the tests pass.
      const { error } = await lib.send('key-make', { password: encryptionPassword });
      if (error) throw new Error(`Could not encrypt "${name}": ${JSON.stringify(error)}`);
    }
    await api.sync();

    // Reason: getBudgets can list a local and a remote entry under one name; only the remote has a groupId.
    const budgets = (await api.getBudgets()) as Array<{ name?: string; groupId?: string }>;
    const syncId = budgets.find((b) => b.name === name && b.groupId)?.groupId;
    if (!syncId) {
      throw new Error(`Could not resolve groupId for "${name}". getBudgets returned: ${JSON.stringify(budgets)}`);
    }
    return { syncId, dataDir, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  } finally {
    await api.shutdown().catch(() => undefined);
  }
}
