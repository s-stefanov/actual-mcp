import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as readline from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import {
  errorMessage,
  getLoginMethods,
  logout,
  normalizeServerURL,
  passwordLogin,
  startOpenIdLogin,
  validate,
} from '../integrations/actual/login-broker.js';
import { clearSession, readSession, resolveDataDir, writeSession } from '../integrations/actual/session-store.js';
import { startLoopback } from './loopback.js';

/** Side effects of the CLI, injectable so tests need no browser, TTY or real timers. */
export interface CliDeps {
  openBrowser: (url: string) => void;
  /** Read a secret (password or session token): no echo on a TTY, one line from piped stdin. */
  promptSecret: (label: string) => Promise<string>;
  timeoutMs: number;
  log: (message: string) => void;
}

// Reason: Actual keeps a pending OpenID request for 5 minutes, so waiting longer cannot succeed.
const LOGIN_TIMEOUT_MS = 5 * 60_000;

const USAGE = 'Usage: actual-mcp login [--token]\n       actual-mcp logout';

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  // Reason: best effort only. A missing opener (e.g. no xdg-open) must not crash; the URL is printed anyway.
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true })
    .on('error', () => undefined)
    .unref();
}

function promptSecret(label: string): Promise<string> {
  const tty = !!process.stdin.isTTY;
  const muted = new Writable({ write: (_chunk, _enc, cb) => cb() });
  process.stderr.write(`${label}: `);
  const rl = readline.createInterface({ input: process.stdin, output: tty ? muted : undefined, terminal: tty });
  return new Promise((resolve) => {
    rl.once('close', () => resolve(''));
    // Reason: with terminal:true and no SIGINT listener, readline pauses on Ctrl-C instead of closing.
    rl.once('SIGINT', () => rl.close());
    rl.question('', (answer) => {
      if (tty) process.stderr.write('\n');
      rl.removeAllListeners('close');
      rl.close();
      resolve(answer);
    });
  });
}

const defaultDeps: CliDeps = { openBrowser, promptSecret, timeoutMs: LOGIN_TIMEOUT_MS, log: console.log };

async function offersOpenId(serverURL: string): Promise<boolean> {
  // Reason: a server switched back to password keeps an inactive openid row.
  return (await getLoginMethods(serverURL)).some((m) => m.method === 'openid' && !!m.active);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

async function login(withToken: boolean, deps: CliDeps): Promise<number> {
  const serverURL = process.env.ACTUAL_SERVER_URL;
  if (!serverURL) {
    deps.log('ACTUAL_SERVER_URL is not set. Set it to your Actual server URL (env var or .env) and run login again.');
    return 1;
  }
  const parsed = new URL(serverURL);
  const { protocol, hostname, username, password: urlPassword } = parsed;
  // Reason: show the parsed, percent-encoded form; raw env text could carry terminal escapes that fake the host.
  const shownURL = normalizeServerURL(parsed.href);
  if (username || urlPassword) {
    // Reason: fetch refuses URLs with credentials anyway, and they would leak into every message that names the server.
    deps.log('ACTUAL_SERVER_URL must not contain a username or password. Remove them and run login again.');
    return 1;
  }
  if (protocol === 'http:' && !LOOPBACK_HOSTS.has(hostname)) {
    deps.log(`Warning: ${shownURL} is plain HTTP; your password and session token cross the network unencrypted.`);
  }
  for (const name of ['ACTUAL_SESSION_TOKEN', 'ACTUAL_PASSWORD']) {
    if (process.env[name]) {
      deps.log(`Warning: ${name} is set and takes precedence over the saved session. Unset it to use this login.`);
    }
  }

  const dataDir = resolveDataDir();
  const save = async (sessionToken: string): Promise<void> => {
    const user = await validate(serverURL, sessionToken);
    const previous = readSession(dataDir);
    writeSession(dataDir, { serverURL, token: sessionToken, userId: user.userId });
    deps.log(`Logged in as ${user.userName || user.userId}. Session saved in ${dataDir}.`);
    // Reason: Actual sessions never expire by default, and once overwritten here `logout` can no longer reach
    // the old one. Revoking it automatically would break a running MCP server still using it (and a web
    // session whose token was pasted with --token), so tell the user instead.
    // ponytail: warn-only; auto-revoke once connection.ts re-inits when its session token is rejected.
    if (previous && previous.token !== sessionToken) {
      deps.log(
        `Note: the previous session for ${previous.serverURL} is still active on the server. ` +
          'To revoke it next time, run "actual-mcp logout" before logging in again.'
      );
    }
  };

  if (withToken) {
    // Reason: read the token from a prompt or stdin, never argv, which leaks into shell history and `ps`.
    const token = (await deps.promptSecret(`Actual session token for ${shownURL}`)).trim();
    if (!token) {
      deps.log('Login cancelled.');
      return 1;
    }
    await save(token);
  } else if (await offersOpenId(serverURL)) {
    const nonce = randomBytes(16).toString('hex');
    const loopback = await startLoopback({ nonce, timeoutMs: deps.timeoutMs, onToken: save });
    // Reason: `done` can reject (timeout) before it is awaited below; mark it handled so Node does not crash.
    loopback.done.catch(() => undefined);
    try {
      const idp = new URL(await startOpenIdLogin(serverURL, loopback.returnUrl));
      // Reason: the URL comes from the server. Only hand real web URLs to the OS opener, and only ever print or
      // open the parsed href: raw text could carry terminal escapes that redraw the "Sign in to" line.
      if (!/^https?:$/.test(idp.protocol)) throw new Error(`Refusing to open a ${idp.protocol} URL`);
      const idpUrl = idp.href;
      deps.log(`Sign in to Actual at ${shownURL} in your browser. If it does not open, visit:\n${idpUrl}`);
      deps.openBrowser(idpUrl);
    } catch (e) {
      loopback.close();
      throw e;
    }
    await loopback.done;
  } else {
    const password = await deps.promptSecret(`Actual password for ${shownURL}`);
    if (!password) {
      // Reason: Ctrl-C / Ctrl-D / an empty line must not reach Actual; a failed attempt counts toward its lockout.
      deps.log('Login cancelled.');
      return 1;
    }
    await save(await passwordLogin(serverURL, password));
  }
  return 0;
}

async function logoutCommand(deps: CliDeps): Promise<number> {
  const dataDir = resolveDataDir();
  const session = readSession(dataDir);
  if (!session) {
    deps.log('Not logged in.');
    return 0;
  }
  try {
    await logout(session.serverURL, session.token);
  } catch (e) {
    deps.log(`Warning: ${errorMessage(e)}. The session may still be active on the server; remove it in Actual.`);
  }
  // Reason: clear locally even when Actual is unreachable, or a dead server leaves the token on disk forever.
  clearSession(dataDir);
  deps.log('Logged out.');
  return 0;
}

/**
 * Run `login` or `logout`.
 *
 * @param argv - `['login' | 'logout', ...flags]`
 * @returns The process exit code
 */
export async function runCli(argv: string[], deps: CliDeps = defaultDeps): Promise<number> {
  const [command, ...rest] = argv;
  let withToken: boolean;
  try {
    withToken = !!parseArgs({ args: rest, options: { token: { type: 'boolean' } } }).values.token;
  } catch (e) {
    deps.log(`${errorMessage(e)}\n${USAGE}`);
    return 2;
  }
  try {
    return command === 'logout' ? await logoutCommand(deps) : await login(withToken, deps);
  } catch (e) {
    deps.log(`${command} failed: ${errorMessage(e)}`);
    return 1;
  }
}
