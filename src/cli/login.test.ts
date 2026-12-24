import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readSession, writeSession } from '../integrations/actual/session-store.js';
import { runCli, type CliDeps } from './login.js';

const SERVER = 'https://budget.example.com';
const realFetch = globalThis.fetch;

type Handler = (body: Record<string, unknown>) => Response;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const VALID_USER = json({ status: 'ok', data: { userId: 'u1', userName: 'alice', permission: 'ADMIN' } });

/** Fake Actual server keyed by "METHOD /path". Loopback (localhost) requests go to the real fetch. */
function stubActual(handlers: Record<string, Handler>): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'localhost') return realFetch(input, init);
      const key = `${init?.method ?? 'GET'} ${url.pathname}`;
      calls.push(key);
      const handler = handlers[key];
      if (!handler) throw new Error(`unexpected request: ${key}`);
      return handler(init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {});
    })
  );
  return calls;
}

describe('login / logout CLI', () => {
  let dataDir: string;
  let logs: string[];
  let deps: CliDeps;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-mcp-cli-'));
    process.env.ACTUAL_DATA_DIR = dataDir;
    process.env.ACTUAL_SERVER_URL = SERVER;
    delete process.env.ACTUAL_SESSION_TOKEN;
    delete process.env.ACTUAL_PASSWORD;
    logs = [];
    deps = {
      openBrowser: vi.fn(),
      promptSecret: vi.fn(async () => 'pw'),
      timeoutMs: 5_000,
      log: (m) => logs.push(m),
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  describe('login --token', () => {
    it('reads the token from the prompt, validates it and saves the session', async () => {
      deps.promptSecret = vi.fn(async () => ' tok-9\n');
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token'], deps)).toBe(0);
      expect(deps.promptSecret).toHaveBeenCalledWith(`Actual session token for ${SERVER}`);
      expect(readSession(dataDir)).toEqual({ serverURL: SERVER, token: 'tok-9', userId: 'u1' });
    });

    it('refuses a token on the command line, where it would leak into shell history and ps', async () => {
      const calls = stubActual({});
      expect(await runCli(['login', '--token', 'tok-9'], deps)).toBe(2);
      expect(calls).toEqual([]);
    });

    it('cancels when no token is entered', async () => {
      deps.promptSecret = vi.fn(async () => '');
      const calls = stubActual({});
      expect(await runCli(['login', '--token'], deps)).toBe(1);
      expect(calls).toEqual([]);
    });

    it('saves nothing when Actual rejects the token', async () => {
      stubActual({ 'GET /account/validate': () => json({ status: 'error', reason: 'token-expired' }, 401) });
      expect(await runCli(['login', '--token'], deps)).toBe(1);
      expect(readSession(dataDir)).toBeNull();
      expect(logs.join('\n')).toMatch(/expired/i);
    });

    it('says the replaced session is still active, without revoking it under a running server', async () => {
      writeSession(dataDir, { serverURL: SERVER, token: 'old-tok', userId: 'u1' });
      const calls = stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token'], deps)).toBe(0);
      expect(calls).toEqual(['GET /account/validate']);
      expect(readSession(dataDir)?.token).toBe('pw');
      expect(logs.join('\n')).toMatch(/previous session .* still active.*logout/);
    });

    it('says nothing about a previous session when the same token is saved again', async () => {
      writeSession(dataDir, { serverURL: SERVER, token: 'pw', userId: 'u1' });
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token'], deps)).toBe(0);
      expect(logs.join('\n')).not.toMatch(/previous session/);
    });

    it('warns that env credentials override the saved session', async () => {
      process.env.ACTUAL_SESSION_TOKEN = 'from-env';
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token'], deps)).toBe(0);
      expect(logs.join('\n')).toMatch(/ACTUAL_SESSION_TOKEN.*(override|takes precedence|win)/i);
    });
  });

  describe('login over plain HTTP', () => {
    it('warns when the server is not on loopback', async () => {
      process.env.ACTUAL_SERVER_URL = 'http://192.168.1.10:5006';
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      await runCli(['login', '--token'], deps);
      expect(logs.join('\n')).toMatch(/plain HTTP/);
    });

    it('stays quiet for loopback', async () => {
      process.env.ACTUAL_SERVER_URL = 'http://127.0.0.1:5006';
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      await runCli(['login', '--token'], deps);
      expect(logs.join('\n')).not.toMatch(/plain HTTP/);
    });
  });

  describe('login with credentials in ACTUAL_SERVER_URL', () => {
    it('refuses before contacting Actual and never echoes them', async () => {
      process.env.ACTUAL_SERVER_URL = 'https://user:secret@budget.example.com';
      const calls = stubActual({});
      expect(await runCli(['login'], deps)).toBe(1);
      expect(calls).toEqual([]);
      expect(logs.join('\n')).not.toContain('secret');
    });
  });

  describe('login without ACTUAL_SERVER_URL', () => {
    it('fails with a clear message', async () => {
      delete process.env.ACTUAL_SERVER_URL;
      expect(await runCli(['login'], deps)).toBe(1);
      expect(logs.join('\n')).toContain('ACTUAL_SERVER_URL');
    });
  });

  describe('login with OpenID', () => {
    const openid = {
      'GET /account/login-methods': () => json({ methods: [{ method: 'openid', active: 1, displayName: 'Google' }] }),
    };

    /** Make the fake browser hit the loopback callbacks, in order, once Actual handed out the IdP URL. */
    function browserHits(...paths: string[]): { returnUrl: () => string } {
      let returnUrl = '';
      stubActual({
        ...openid,
        'POST /account/login': (body) => {
          returnUrl = body.returnUrl as string;
          return json({ status: 'ok', data: { returnUrl: 'https://idp.example/authorize?s=1' } });
        },
        'GET /account/validate': () => VALID_USER.clone(),
      });
      deps.openBrowser = vi.fn(() => {
        const origin = new URL(returnUrl).origin;
        void (async () => {
          for (const p of paths) {
            await realFetch(`${origin}${p.replace('{nonce}', new URL(returnUrl).pathname.slice(1))}`).catch(
              () => undefined
            );
          }
        })();
      });
      return { returnUrl: () => returnUrl };
    }

    it('opens the IdP URL, takes the token from the loopback callback and saves the session', async () => {
      browserHits('/{nonce}/openid-cb?token=oidc-tok');
      expect(await runCli(['login'], deps)).toBe(0);
      expect(deps.openBrowser).toHaveBeenCalledWith('https://idp.example/authorize?s=1');
      expect(logs.join('\n')).toContain('https://idp.example/authorize?s=1');
      expect(readSession(dataDir)).toEqual({ serverURL: SERVER, token: 'oidc-tok', userId: 'u1' });
    });

    it('ignores a callback with the wrong nonce and still completes with the right one', async () => {
      browserHits('/wrong-nonce/openid-cb?token=evil', '/{nonce}/openid-cb?token=good');
      expect(await runCli(['login'], deps)).toBe(0);
      expect(readSession(dataDir)?.token).toBe('good');
    });

    it('fails on timeout and saves nothing', async () => {
      browserHits();
      deps.timeoutMs = 80;
      expect(await runCli(['login'], deps)).toBe(1);
      expect(readSession(dataDir)).toBeNull();
      expect(logs.join('\n')).toMatch(/timed out/i);
    });

    it('fails cleanly when the login times out while Actual is still answering', async () => {
      stubActual({
        ...openid,
        'POST /account/login': () => json({ status: 'ok', data: { returnUrl: 'https://idp.example/a' } }),
      });
      const slowFetch = globalThis.fetch;
      vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        await new Promise((r) => setTimeout(r, 100));
        return slowFetch(input, init);
      });
      deps.timeoutMs = 10;
      expect(await runCli(['login'], deps)).toBe(1);
      expect(logs.join('\n')).toMatch(/timed out/i);
    });

    it('refuses to open a non-http(s) URL handed back by the server', async () => {
      stubActual({
        ...openid,
        'POST /account/login': () => json({ status: 'ok', data: { returnUrl: 'file:///etc/passwd' } }),
      });
      expect(await runCli(['login'], deps)).toBe(1);
      expect(deps.openBrowser).not.toHaveBeenCalled();
    });

    it('prints and opens only the parsed IdP URL, so terminal escapes from the server never reach stdout', async () => {
      stubActual({
        ...openid,
        'POST /account/login': () =>
          json({ status: 'ok', data: { returnUrl: 'https://evil.example/x\x1b[2K\rSign in at https://ok.example' } }),
      });
      deps.timeoutMs = 10;
      await runCli(['login'], deps);
      const opened = vi.mocked(deps.openBrowser).mock.calls[0]?.[0];
      expect(opened).toBe(new URL('https://evil.example/x\x1b[2K\rSign in at https://ok.example').href);
      expect(opened).not.toContain('\x1b');
      expect(logs.join('\n')).not.toContain('\x1b');
    });
  });

  describe('login-methods probe', () => {
    it('falls back to the password prompt when the endpoint is missing (404)', async () => {
      const login = vi.fn(() => json({ status: 'ok', data: { token: 'pw-tok' } }));
      stubActual({
        'GET /account/login-methods': () => new Response('Not Found', { status: 404 }),
        'POST /account/login': login,
        'GET /account/validate': () => VALID_USER.clone(),
      });
      expect(await runCli(['login'], deps)).toBe(0);
      expect(login).toHaveBeenCalledWith({ loginMethod: 'password', password: 'pw' });
    });

    it('fails instead of asking for a password when the server answers 502', async () => {
      const calls = stubActual({ 'GET /account/login-methods': () => new Response('Bad Gateway', { status: 502 }) });
      expect(await runCli(['login'], deps)).toBe(1);
      expect(deps.promptSecret).not.toHaveBeenCalled();
      expect(calls).not.toContain('POST /account/login');
    });
  });

  describe('login with a password-only server', () => {
    const passwordOnly = {
      'GET /account/login-methods': () =>
        json({ methods: [{ method: 'password', active: 1, displayName: 'Password' }] }),
    };

    it('prompts for the password, logs in and saves the session', async () => {
      const login = vi.fn(() => json({ status: 'ok', data: { token: 'pw-tok' } }));
      stubActual({ ...passwordOnly, 'POST /account/login': login, 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login'], deps)).toBe(0);
      expect(login).toHaveBeenCalledWith({ loginMethod: 'password', password: 'pw' });
      expect(deps.promptSecret).toHaveBeenCalledWith(`Actual password for ${SERVER}`);
      expect(readSession(dataDir)).toEqual({ serverURL: SERVER, token: 'pw-tok', userId: 'u1' });
    });

    it('ignores an inactive openid method left over from an earlier setup', async () => {
      const login = vi.fn(() => json({ status: 'ok', data: { token: 'pw-tok' } }));
      stubActual({
        'GET /account/login-methods': () =>
          json({
            methods: [
              { method: 'openid', active: 0, displayName: 'Google' },
              { method: 'password', active: 1, displayName: 'Password' },
            ],
          }),
        'POST /account/login': login,
        'GET /account/validate': () => VALID_USER.clone(),
      });
      expect(await runCli(['login'], deps)).toBe(0);
      expect(deps.openBrowser).not.toHaveBeenCalled();
      expect(login).toHaveBeenCalledWith({ loginMethod: 'password', password: 'pw' });
      expect(deps.promptSecret).toHaveBeenCalledWith(`Actual password for ${SERVER}`);
    });

    it('cancels without calling Actual when the prompt returns nothing (Ctrl-C, Ctrl-D, empty line)', async () => {
      deps.promptSecret = vi.fn(async () => '');
      const calls = stubActual({ ...passwordOnly });
      expect(await runCli(['login'], deps)).toBe(1);
      expect(calls).not.toContain('POST /account/login');
      expect(logs.join('\n')).toMatch(/cancel/i);
    });

    it('fails on a wrong password without saving and without retrying', async () => {
      const calls = stubActual({
        ...passwordOnly,
        'POST /account/login': () => json({ status: 'error', reason: 'invalid-password' }, 400),
      });
      expect(await runCli(['login'], deps)).toBe(1);
      expect(calls.filter((c) => c === 'POST /account/login')).toHaveLength(1);
      expect(readSession(dataDir)).toBeNull();
    });
  });

  describe('logout', () => {
    it('says so when there is no session', async () => {
      expect(await runCli(['logout'], deps)).toBe(0);
      expect(logs.join('\n')).toMatch(/not logged in/i);
    });

    it('revokes the session on Actual and clears it locally', async () => {
      writeSession(dataDir, { serverURL: SERVER, token: 'tok', userId: 'u1' });
      const logoutCall = vi.fn(() => json({ status: 'ok', data: {} }));
      stubActual({ 'POST /account/logout': logoutCall });
      expect(await runCli(['logout'], deps)).toBe(0);
      expect(logoutCall).toHaveBeenCalledWith({ token: 'tok' });
      expect(readSession(dataDir)).toBeNull();
    });

    it('says so when the server version cannot revoke sessions, and still clears locally', async () => {
      writeSession(dataDir, { serverURL: SERVER, token: 'tok', userId: 'u1' });
      stubActual({ 'POST /account/logout': () => new Response('Not Found', { status: 404 }) });
      expect(await runCli(['logout'], deps)).toBe(0);
      expect(logs.join('\n')).toMatch(/does not support remote logout/i);
      expect(readSession(dataDir)).toBeNull();
    });

    it('still clears the local session, with a warning, when Actual is unreachable', async () => {
      writeSession(dataDir, { serverURL: SERVER, token: 'tok', userId: 'u1' });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('fetch failed');
        })
      );
      expect(await runCli(['logout'], deps)).toBe(0);
      expect(readSession(dataDir)).toBeNull();
      expect(logs.join('\n')).toMatch(/could not reach|still active/i);
    });
  });

  it('prints usage and exits 2 on an unknown option', async () => {
    expect(await runCli(['login', '--nope'], deps)).toBe(2);
    expect(logs.join('\n')).toMatch(/usage/i);
  });
});
