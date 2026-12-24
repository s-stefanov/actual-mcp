import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { normalizeServerURL } from './login-broker.js';

/** An Actual server session obtained through `login`, persisted between server runs. */
export interface StoredSession {
  serverURL: string;
  token: string;
  userId: string;
}

const SESSION_FILE = 'mcp-session.json';

/** Where Actual budget data and the stored session live: `ACTUAL_DATA_DIR`, else `~/.actual`. */
export function resolveDataDir(): string {
  return process.env.ACTUAL_DATA_DIR || path.resolve(os.homedir() || '.', '.actual');
}

/**
 * Read the stored session.
 *
 * @param dataDir - Directory holding the session file
 * @returns The session, or null if the file is missing, unreadable or incomplete
 */
export function readSession(dataDir: string): StoredSession | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dataDir, SESSION_FILE), 'utf8'));
    const s = parsed as Partial<StoredSession> | null;
    if (typeof s?.serverURL === 'string' && typeof s.token === 'string' && typeof s.userId === 'string') {
      return { serverURL: s.serverURL, token: s.token, userId: s.userId };
    }
  } catch {
    // Reason: a missing or corrupt file means "not logged in", which callers handle; never crash startup on it.
  }
  return null;
}

/**
 * Read the stored session, but only if it was issued for `serverURL` (trailing slashes ignored),
 * so a credential is never sent to a server it does not belong to.
 */
export function sessionForServer(dataDir: string, serverURL: string): StoredSession | null {
  const stored = readSession(dataDir);
  return stored && normalizeServerURL(stored.serverURL) === normalizeServerURL(serverURL) ? stored : null;
}

/** Persist the session with owner-only permissions (the token is a full-power Actual credential). */
export function writeSession(dataDir: string, session: StoredSession): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, SESSION_FILE);
  // Reason: write a fresh 0600 file and rename over the target. A plain writeFileSync would keep the
  // mode of a pre-existing looser file, and rename is atomic so readers never see a half-written token.
  // 'wx' (O_EXCL) plus a random name: never follow a planted symlink or reuse someone else's file.
  const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (e) {
    // Reason: a failed write or rename (full disk, Windows file lock) must not leave a copy of the token behind.
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Delete the stored session. No-op when none exists. */
export function clearSession(dataDir: string): void {
  fs.rmSync(path.join(dataDir, SESSION_FILE), { force: true });
}
