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
      promptPassword: vi.fn(async () => 'pw'),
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
    it('validates the token and saves the session', async () => {
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token', 'tok-9'], deps)).toBe(0);
      expect(readSession(dataDir)).toEqual({ serverURL: SERVER, token: 'tok-9', userId: 'u1' });
    });

    it('saves nothing when Actual rejects the token', async () => {
      stubActual({ 'GET /account/validate': () => json({ status: 'error', reason: 'token-expired' }, 401) });
      expect(await runCli(['login', '--token', 'old'], deps)).toBe(1);
      expect(readSession(dataDir)).toBeNull();
      expect(logs.join('\n')).toMatch(/expired/i);
    });

    it('warns that env credentials override the saved session', async () => {
      process.env.ACTUAL_SESSION_TOKEN = 'from-env';
      stubActual({ 'GET /account/validate': () => VALID_USER.clone() });
      expect(await runCli(['login', '--token', 'tok'], deps)).toBe(0);
      expect(logs.join('\n')).toMatch(/ACTUAL_SESSION_TOKEN.*(override|takes precedence|win)/i);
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

    it('refuses to open a non-http(s) URL handed back by the server', async () => {
      stubActual({
        ...openid,
        'POST /account/login': () => json({ status: 'ok', data: { returnUrl: 'file:///etc/passwd' } }),
      });
      expect(await runCli(['login'], deps)).toBe(1);
      expect(deps.openBrowser).not.toHaveBeenCalled();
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
      expect(readSession(dataDir)).toEqual({ serverURL: SERVER, token: 'pw-tok', userId: 'u1' });
    });

    it('cancels without calling Actual when the prompt returns nothing (Ctrl-C, Ctrl-D, empty line)', async () => {
      deps.promptPassword = vi.fn(async () => '');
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
