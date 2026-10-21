import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Loopback {
  /** Pass this to Actual as `returnUrl`; Actual appends `/openid-cb?token=...`. */
  returnUrl: string;
  /** Resolves once a token was accepted by `onToken`; rejects if it failed or the login timed out. */
  done: Promise<void>;
  /** Stop listening now (e.g. when starting the login failed); `done` resolves. */
  close: () => void;
}

export interface LoopbackOptions {
  nonce: string;
  timeoutMs: number;
  /** Validate and persist the token. Throw to fail the login. */
  onToken: (token: string) => Promise<void>;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (message: string): string =>
  `<!doctype html><meta charset="utf-8"><title>actual-mcp</title><p>${message}</p>`;

function reply(res: http.ServerResponse, status: number, html: string, onFlushed?: () => void): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    // Reason: the callback URL carries a session token; never leak it through a Referer header.
    'Referrer-Policy': 'no-referrer',
  });
  res.end(html, onFlushed);
}

/**
 * One-shot HTTP listener on `localhost` that receives Actual's `/<nonce>/openid-cb?token=` redirect.
 *
 * Anything other than that exact request (favicon, probes, a wrong nonce) gets a 404 and the
 * listener keeps waiting, so stray traffic can neither end nor hijack the login.
 */
export async function startLoopback({ nonce, timeoutMs, onToken }: LoopbackOptions): Promise<Loopback> {
  const callbackPath = `/${nonce}/openid-cb`;
  let claimed = false;
  let settled = false;
  let settle!: (err?: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (err) => (err ? reject(err) : resolve());
  });

  const server = http.createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return reply(res, 404, page('Not found'));
    }
    if (claimed || req.method !== 'GET' || url.pathname !== callbackPath) {
      return reply(res, 404, page('Not found'));
    }
    const token = url.searchParams.get('token');
    if (!token) return reply(res, 400, page('Missing token'));

    claimed = true;
    onToken(token).then(
      () => reply(res, 200, page('Logged in to Actual. You can close this tab.'), () => end()),
      (e: unknown) => {
        const err = e instanceof Error ? e : new Error(String(e));
        reply(res, 400, page(`Login failed: ${escapeHtml(err.message)}`), () => end(err));
      }
    );
  });

  const timer = setTimeout(
    () => end(new Error(`Login timed out after ${Math.round(timeoutMs / 1000)}s; run login again`)),
    timeoutMs
  );

  function end(err?: Error): void {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    server.close(() => settle(err));
    // Reason: keep-alive connections would otherwise hold the listener (and the CLI process) open.
    server.closeAllConnections();
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    server.listen(0, 'localhost', resolve);
  });

  const { port } = server.address() as AddressInfo;
  return { returnUrl: `http://localhost:${port}/${nonce}`, done, close: () => end() };
}
