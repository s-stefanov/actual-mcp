import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  clearSession,
  readSession,
  resolveDataDir,
  sessionForServer,
  writeSession,
  type StoredSession,
} from './session-store.js';

const session: StoredSession = { serverURL: 'https://budget.example.com', token: 'tok-123', userId: 'user-1' };

describe('session-store', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-session-'));
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('round-trips a written session', () => {
    writeSession(dataDir, session);
    expect(readSession(dataDir)).toEqual(session);
  });

  it('returns null when no session file exists', () => {
    expect(readSession(dataDir)).toBeNull();
  });

  it('returns null for a corrupt or incomplete file instead of throwing', () => {
    fs.writeFileSync(path.join(dataDir, 'mcp-session.json'), '{not json');
    expect(readSession(dataDir)).toBeNull();
    fs.writeFileSync(path.join(dataDir, 'mcp-session.json'), JSON.stringify({ serverURL: 'x' }));
    expect(readSession(dataDir)).toBeNull();
  });

  it.skipIf(process.platform === 'win32')('writes the file with mode 0600', () => {
    writeSession(dataDir, session);
    const mode = fs.statSync(path.join(dataDir, 'mcp-session.json')).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('tightens permissions when overwriting a looser file', () => {
    const file = path.join(dataDir, 'mcp-session.json');
    fs.writeFileSync(file, '{}', { mode: 0o644 });
    writeSession(dataDir, session);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('replaces a planted symlink instead of writing through it', () => {
    const victim = path.join(dataDir, 'victim.txt');
    fs.writeFileSync(victim, 'keep me');
    const file = path.join(dataDir, 'mcp-session.json');
    fs.symlinkSync(victim, file);
    writeSession(dataDir, session);
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep me');
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(false);
    expect(fs.readdirSync(dataDir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('removes the temp file holding the token when the rename fails', () => {
    // A non-empty directory at the target path makes the rename fail on every OS.
    fs.mkdirSync(path.join(dataDir, 'mcp-session.json', 'blocker'), { recursive: true });
    expect(() => writeSession(dataDir, session)).toThrow();
    expect(fs.readdirSync(dataDir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('creates the data dir when it does not exist', () => {
    const nested = path.join(dataDir, 'nested', 'dir');
    writeSession(nested, session);
    expect(readSession(nested)).toEqual(session);
  });

  it('clear removes the session and is a no-op when none exists', () => {
    writeSession(dataDir, session);
    clearSession(dataDir);
    expect(readSession(dataDir)).toBeNull();
    expect(() => clearSession(dataDir)).not.toThrow();
  });

  it('resolveDataDir prefers ACTUAL_DATA_DIR and falls back to ~/.actual', () => {
    const prev = process.env.ACTUAL_DATA_DIR;
    try {
      process.env.ACTUAL_DATA_DIR = '/custom/dir';
      expect(resolveDataDir()).toBe('/custom/dir');
      delete process.env.ACTUAL_DATA_DIR;
      expect(resolveDataDir()).toBe(path.resolve(os.homedir(), '.actual'));
    } finally {
      if (prev === undefined) delete process.env.ACTUAL_DATA_DIR;
      else process.env.ACTUAL_DATA_DIR = prev;
    }
  });

  it('sessionForServer returns the session only for the server it was issued for', () => {
    writeSession(dataDir, session);
    expect(sessionForServer(dataDir, 'https://budget.example.com')).toEqual(session);
    expect(sessionForServer(dataDir, 'https://budget.example.com/')).toEqual(session);
    expect(sessionForServer(dataDir, 'https://other.example.com')).toBeNull();
  });
});
