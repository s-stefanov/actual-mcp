import * as api from '@actual-app/api';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { BudgetFile } from '../../types.js';
import { setAmountFormat } from '../../utils.js';

const DEFAULT_DATA_DIR: string = path.resolve(os.homedir() || '.', '.actual');
const DEFAULT_SYNC_TTL_MS = 60_000;

/**
 * Build the `api.init()` config from environment variables.
 *
 * `ACTUAL_SESSION_TOKEN` takes precedence over `ACTUAL_PASSWORD`. A session token is
 * the only way to authenticate against a server where password login is disabled,
 * e.g. when OpenID is enforced with `ACTUAL_OPENID_ENFORCE=true`.
 *
 * @param dataDir - Local directory for budget data
 * @returns The init config for `@actual-app/api`
 */
export function buildInitConfig(dataDir: string): InitConfig {
  const serverURL = process.env.ACTUAL_SERVER_URL;
  // Reason: InitConfig is a discriminated union in 26.x — NoServerConfig forbids serverURL/password,
  // and password and sessionToken are mutually exclusive.
  if (!serverURL) return { dataDir };
  const sessionToken = process.env.ACTUAL_SESSION_TOKEN;
  if (sessionToken) {
    if (process.env.ACTUAL_PASSWORD) {
      console.error('Both ACTUAL_SESSION_TOKEN and ACTUAL_PASSWORD are set; using ACTUAL_SESSION_TOKEN.');
    }
    return { dataDir, serverURL, sessionToken };
  }
  return { dataDir, serverURL, password: process.env.ACTUAL_PASSWORD ?? '' };
}

/**
 * Open a budget already stored in the data directory. `api.downloadBudget()` syncs with
 * the server, so it cannot be used when no server URL is configured.
 *
 * `ACTUAL_BUDGET_SYNC_ID` may hold the budget's sync ID, cloud file ID or local ID.
 * Without it, the first budget is used.
 *
 * @param budgets - Budgets returned by `api.getBudgets()`
 * @param dataDir - Local directory for budget data, for the error message
 */
async function loadLocalBudget(budgets: BudgetFile[], dataDir: string): Promise<void> {
  const wanted = process.env.ACTUAL_BUDGET_SYNC_ID;
  const budget = wanted ? budgets.find((b) => [b.groupId, b.cloudFileId, b.id].includes(wanted)) : budgets[0];
  if (!budget?.id) {
    throw new Error(`Budget "${wanted ?? budget?.name}" not found in ${dataDir}.`);
  }
  console.error(`Loading local budget: ${budget.id}`);
  await api.loadBudget(budget.id);
}

interface BudgetChoice {
  /** The ID to pass to `api.downloadBudget()`. */
  syncId: string;
  /** Folder of the local copy that the download overwrites, e.g. after a sync reset. */
  overwrittenId?: string;
}

/**
 * Choose which budget to download when `ACTUAL_BUDGET_SYNC_ID` is not set.
 *
 * `api.getBudgets()` lists local copies first and does not check them against the server.
 * A copy is only used if the server still has that file, and then with the server's sync ID,
 * because a sync reset gives the file a new one.
 *
 * @param budgets - Budgets returned by `api.getBudgets()`
 * @returns The budget to download
 */
function chooseBudget(budgets: BudgetFile[]): BudgetChoice {
  const serverSyncIds = new Map(budgets.filter((b) => b.state === 'remote').map((b) => [b.cloudFileId, b.groupId]));
  const synced = budgets.filter((b) => b.groupId);
  // Reason: no server files are listed when the server has none or the request failed, so try the local copy.
  const chosen = synced.find((b) => serverSyncIds.has(b.cloudFileId)) ?? synced[0];
  if (!chosen?.groupId) return { syncId: budgets[0].cloudFileId || budgets[0].id || '' };

  // Reason: the server has no sync ID while a reset is unfinished. The old one then fails, which is
  // better than switching to another budget.
  const syncId = serverSyncIds.get(chosen.cloudFileId) || chosen.groupId;
  const local = budgets.filter((b) => b.id);
  // Reason: downloadBudget() syncs a copy with this sync ID, else it overwrites the first copy of the file.
  if (local.some((b) => b.groupId === syncId)) return { syncId };
  return { syncId, overwrittenId: local.find((b) => b.cloudFileId === chosen.cloudFileId)?.id };
}

/**
 * Set aside a local database that is about to be replaced. Changes that were never synced exist only there.
 *
 * @param budgetDir - Folder of the local copy
 * @param syncId - Sync ID of the budget that replaces it
 */
function saveDatabase(budgetDir: string, syncId: string): void {
  const database = path.join(budgetDir, 'db.sqlite');
  const name = path.join(budgetDir, `db.before-reset-${encodeURIComponent(syncId)}`);
  let saved = `${name}.sqlite`;
  // Reason: after a failed download, Actual can create an empty database here. It must not replace the saved one.
  for (let n = 2; fs.existsSync(saved); n++) saved = `${name}-${n}.sqlite`;
  // Reason: an interrupted write leaves a journal that SQLite needs to repair this database. Moved along
  // and moved first, it can never be applied to the downloaded one.
  for (const suffix of ['-journal', '']) {
    if (fs.existsSync(database + suffix)) fs.renameSync(database + suffix, saved + suffix);
  }
  if (fs.existsSync(saved)) {
    console.error(`The server has a new version of this budget. The previous local database is kept as ${saved}`);
  }
}

/**
 * Download a budget from the server, or sync the local copy if there is one.
 *
 * @param budgets - Budgets returned by `api.getBudgets()`
 * @param dataDir - Local directory for budget data
 */
async function downloadServerBudget(budgets: BudgetFile[], dataDir: string): Promise<void> {
  const wanted = process.env.ACTUAL_BUDGET_SYNC_ID;
  const { syncId, overwrittenId }: BudgetChoice = wanted ? { syncId: wanted } : chooseBudget(budgets);
  if (overwrittenId) saveDatabase(path.join(dataDir, overwrittenId), syncId);
  console.error(`Loading budget: ${syncId}`);
  const password = process.env.ACTUAL_BUDGET_ENCRYPTION_PASSWORD;
  try {
    await api.downloadBudget(syncId, password ? { password } : undefined);
  } catch (err) {
    if (wanted) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `${reason} To choose which budget opens, set ACTUAL_BUDGET_SYNC_ID to the sync ID of a budget on the Actual server.`,
      { cause: err }
    );
  }
}

type ConnectionState = 'idle' | 'initializing' | 'ready' | 'closing' | 'closed' | 'failed';
type ActualApi = Awaited<ReturnType<typeof api.init>>;
type InitConfig = NonNullable<Parameters<typeof api.init>[0]>;

export class ActualConnection {
  private state: ConnectionState = 'idle';
  private inflightInit: Promise<void> | null = null;
  private inflightSync: Promise<void> | null = null;
  private lastSyncAt = 0;
  private queueTail: Promise<unknown> = Promise.resolve();
  private closePromise: Promise<void> | null = null;
  private actualLib: ActualApi | null = null;
  // Reason: api.init() opens native handles (lmdb/sqlite) before it resolves, and it can
  // resolve while a later init step still fails. Track "handle may exist" separately from
  // state so drainAndClose() still shuts the API down after a failed init.
  private apiOpened = false;

  private isClosingOrClosed(): boolean {
    return this.state === 'closing' || this.state === 'closed';
  }

  /** Add work to the shared lifecycle queue without letting a failure block later work. */
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queueTail.then(operation);
    this.queueTail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /**
   * Ensure readiness, then run an operation after all preceding operations.
   *
   * `operation` must call raw `api.*` functions. Calling an actual-api facade
   * wrapper would re-enter this queue and wait for its own queued operation.
   *
   * @param operation - The raw Actual API operation to execute.
   * @returns The operation result.
   */
  run<T>(operation: (actualLib: ActualApi) => Promise<T>): Promise<T> {
    if (this.isClosingOrClosed()) {
      return Promise.reject(new Error('ActualConnection is closed'));
    }
    const ready = this.ensureReady();
    return this.enqueue(async () => {
      await ready;
      return operation(this.actualLib as ActualApi);
    });
  }

  /**
   * Ensure the connection is initialized and (when already ready) not stale.
   * Concurrent callers share one in-flight init; a failed attempt is not
   * cached — the next call starts a fresh attempt.
   */
  async ensureReady(): Promise<void> {
    if (this.state === 'closing' || this.state === 'closed') {
      throw new Error('ActualConnection is closed');
    }
    if (this.state === 'ready') {
      return this.syncIfStale();
    }
    if (this.state === 'initializing' && this.inflightInit) {
      return this.inflightInit;
    }
    // idle or failed → start a fresh attempt
    this.state = 'initializing';
    this.inflightInit = this.enqueue(() => this.doInit())
      .then(() => {
        if (this.state === 'initializing') {
          this.state = 'ready';
        }
      })
      .catch((err: unknown) => {
        if (this.state === 'initializing') {
          this.state = 'failed';
        }
        this.inflightInit = null;
        throw err;
      });
    return this.inflightInit;
  }

  private syncTtlMs(): number {
    const raw = process.env.ACTUAL_SYNC_TTL_MS;
    if (raw === undefined || raw === '') return DEFAULT_SYNC_TTL_MS;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : DEFAULT_SYNC_TTL_MS;
  }

  /**
   * Pull remote changes into local data when the TTL has elapsed. Concurrent
   * stale callers share one in-flight sync. A failed sync is logged, not thrown:
   * answering from slightly stale data beats failing the call.
   */
  private syncIfStale(): Promise<void> {
    const ttl = this.syncTtlMs();
    // Reason: without a server URL the budget is local only, so there is nothing to sync with.
    if (ttl < 0 || !process.env.ACTUAL_SERVER_URL) return Promise.resolve();
    if (Date.now() - this.lastSyncAt < ttl) return Promise.resolve();
    if (this.inflightSync) return this.inflightSync;

    this.inflightSync = this.enqueue(() => api.sync())
      .then(() => {
        this.lastSyncAt = Date.now();
      })
      .catch((error: unknown) => {
        console.error('Failed to sync with Actual server, continuing with local data:', error);
      })
      .finally(() => {
        this.inflightSync = null;
      });
    return this.inflightSync;
  }

  /**
   * Stop accepting new operations, await all in-flight work (init, sync, and
   * the operation queue), then shut down the underlying API. Idempotent.
   */
  async drainAndClose(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.state = 'closing';

    this.closePromise = (async () => {
      // Await in-flight init and sync first, then whatever operations are queued.
      await Promise.allSettled([this.inflightInit ?? Promise.resolve(), this.inflightSync ?? Promise.resolve()]);
      await this.queueTail.catch(() => undefined);

      if (this.apiOpened) {
        try {
          await api.shutdown();
        } catch (err) {
          console.error('Error shutting down Actual Budget API:', err);
        }
      }
      this.state = 'closed';
      this.lastSyncAt = 0;
      this.apiOpened = false;
      this.actualLib = null;
    })();

    return this.closePromise;
  }

  /**
   * Open the API, pick a budget, and download it. On any failure after `api.init()`
   * has opened handles, releases them before rethrowing so a retry starts clean.
   */
  private async doInit(): Promise<void> {
    console.error('Initializing Actual Budget API...');
    const dataDir = process.env.ACTUAL_DATA_DIR || DEFAULT_DATA_DIR;
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.apiOpened = true;
    this.actualLib = await api.init(buildInitConfig(dataDir));

    try {
      const budgets: BudgetFile[] = await api.getBudgets();
      if (!budgets || budgets.length === 0) {
        throw new Error('No budgets found. Please create a budget in Actual first.');
      }

      if (process.env.ACTUAL_SERVER_URL) {
        await downloadServerBudget(budgets, dataDir);
      } else {
        await loadLocalBudget(budgets, dataDir);
      }

      // Reason: formatting is cosmetic; failing to read the preferences must not block the connection.
      try {
        setAmountFormat((await api.getPreferences()) ?? {});
      } catch (prefErr) {
        console.error('Could not read the budget formatting preferences; amounts keep the default format:', prefErr);
      }

      // Reason: seed lastSyncAt so the first call after init does not immediately sync.
      this.lastSyncAt = Date.now();
    } catch (err) {
      // Reason: api.init() already opened native handles. Release them here, before a
      // retry can call api.init() again, instead of leaving the failed attempt's state
      // around for drainAndClose() to find later. If shutdown itself fails, keep
      // apiOpened=true so drainAndClose() still attempts cleanup, but always rethrow the
      // original error rather than the shutdown error.
      try {
        await api.shutdown();
        this.apiOpened = false;
        this.actualLib = null;
      } catch (shutdownErr) {
        console.error('Error shutting down Actual Budget API after failed init:', shutdownErr);
      }
      throw err;
    }
    console.error('Actual Budget API initialized successfully');
  }
}

let instance: ActualConnection | null = null;

/** Process-wide connection accessor. */
export function getActualConnection(): ActualConnection {
  if (!instance) {
    instance = new ActualConnection();
  }
  return instance;
}

/** Test-only: discard the singleton so each test starts from a clean state. */
export function resetActualConnectionForTests(): void {
  instance = null;
}
