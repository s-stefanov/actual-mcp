import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as readline from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import {
  ActualAuthError,
  getLoginMethods,
  logout,
  passwordLogin,
  startOpenIdLogin,
  validate,
} from '../integrations/actual/login-broker.js';
import { clearSession, readSession, resolveDataDir, writeSession } from '../integrations/actual/session-store.js';
import { startLoopback } from './loopback.js';

/** Side effects of the CLI, injectable so tests need no browser, TTY or real timers. */
export interface CliDeps {
  openBrowser: (url: string) => void;
  promptPassword: () => Promise<string>;
  timeoutMs: number;
  log: (message: string) => void;
}

// Reason: Actual keeps a pending OpenID request for 5 minutes, so waiting longer cannot succeed.
const LOGIN_TIMEOUT_MS = 5 * 60_000;

const USAGE = 'Usage: actual-mcp login [--token <session-token>]\n       actual-mcp logout';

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

/** Read the password without echo on a TTY, or one line from piped stdin. */
function promptPassword(): Promise<string> {
  const tty = !!process.stdin.isTTY;
  const muted = new Writable({ write: (_chunk, _enc, cb) => cb() });
  process.stderr.write('Actual server password: ');
  const rl = readline.createInterface({ input: process.stdin, output: tty ? muted : undefined, terminal: tty });
  return new Promise((resolve) => {
    rl.once('close', () => resolve(''));
    rl.question('', (answer) => {
      if (tty) process.stderr.write('\n');
      rl.removeAllListeners('close');
      rl.close();
      resolve(answer);
    });
  });
}

const defaultDeps: CliDeps = { openBrowser, promptPassword, timeoutMs: LOGIN_TIMEOUT_MS, log: console.log };

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function offersOpenId(serverURL: string): Promise<boolean> {
  try {
    return (await getLoginMethods(serverURL)).some((m) => m.method === 'openid');
  } catch (e) {
    // Reason: servers without /account/login-methods are password-only; an unreachable server is a real error.
    if (e instanceof ActualAuthError && e.code === 'unexpected-response') return false;
    throw e;
  }
}

async function login(token: string | undefined, deps: CliDeps): Promise<number> {
  const serverURL = process.env.ACTUAL_SERVER_URL;
  if (!serverURL) {
    deps.log('ACTUAL_SERVER_URL is not set. Set it to your Actual server URL (env var or .env) and run login again.');
    return 1;
  }
  for (const name of ['ACTUAL_SESSION_TOKEN', 'ACTUAL_PASSWORD']) {
    if (process.env[name]) {
      deps.log(`Warning: ${name} is set and takes precedence over the saved session. Unset it to use this login.`);
    }
  }

  const dataDir = resolveDataDir();
  const save = async (sessionToken: string): Promise<void> => {
    const user = await validate(serverURL, sessionToken);
    writeSession(dataDir, { serverURL, token: sessionToken, userId: user.userId });
    deps.log(`Logged in as ${user.userName || user.userId}. Session saved in ${dataDir}.`);
  };

  if (token) {
    await save(token);
  } else if (await offersOpenId(serverURL)) {
    const nonce = randomBytes(16).toString('hex');
    const loopback = await startLoopback({ nonce, timeoutMs: deps.timeoutMs, onToken: save });
    try {
      const idpUrl = await startOpenIdLogin(serverURL, loopback.returnUrl);
      // Reason: the URL comes from the server; only hand real web URLs to the OS opener.
      if (!/^https?:$/.test(new URL(idpUrl).protocol)) throw new Error(`Refusing to open ${idpUrl}`);
      deps.log(`Sign in to Actual in your browser. If it does not open, visit:\n${idpUrl}`);
      deps.openBrowser(idpUrl);
    } catch (e) {
      loopback.close();
      throw e;
    }
    await loopback.done;
  } else {
    const password = await deps.promptPassword();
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
    deps.log(`Warning: ${messageOf(e)}. The session may still be active on the server; remove it in Actual.`);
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
  let token: string | undefined;
  try {
    token = parseArgs({ args: rest, options: { token: { type: 'string' } } }).values.token;
  } catch (e) {
    deps.log(`${messageOf(e)}\n${USAGE}`);
    return 2;
  }
  try {
    return command === 'logout' ? await logoutCommand(deps) : await login(token, deps);
  } catch (e) {
    deps.log(`${command} failed: ${messageOf(e)}`);
    return 1;
  }
}
