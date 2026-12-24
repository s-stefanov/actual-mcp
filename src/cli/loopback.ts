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

// Reason: the callback URL carries a session token; never cache it or leak it through a Referer header.
const NO_LEAK = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

function reply(res: http.ServerResponse, status: number, html: string): void {
  res.writeHead(status, { ...NO_LEAK, 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

// Reason: how long to keep listening for a browser that got the redirect but never asks for the result page.
const RESULT_GRACE_MS = 10_000;

/**
 * One-shot HTTP listener on `localhost` that receives Actual's `/<nonce>/openid-cb?token=` redirect.
 *
 * Anything other than that exact request (favicon, probes, a wrong nonce) gets a 404 and the
 * listener keeps waiting, so stray traffic can neither end nor hijack the login.
 */
export async function startLoopback({ nonce, timeoutMs, onToken }: LoopbackOptions): Promise<Loopback> {
  const callbackPath = `/${nonce}/openid-cb`;
  const resultPath = `/${nonce}/done`;
  let claimed = false;
  let result: { status: number; html: string; err?: Error } | undefined;
  let graceTimer: NodeJS.Timeout | undefined;
  let settled = false;
  let servers: http.Server[] = [];
  let settle!: (err?: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (err) => (err ? reject(err) : resolve());
  });

  const handler: http.RequestListener = (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return reply(res, 404, page('Not found'));
    }
    if (result && req.method === 'GET' && url.pathname === resultPath) {
      const { status, html, err } = result;
      result = undefined;
      res.once('close', () => end(err));
      return reply(res, status, html);
    }
    if (claimed || req.method !== 'GET' || url.pathname !== callbackPath) {
      return reply(res, 404, page('Not found'));
    }
    const token = url.searchParams.get('token');
    if (!token) return reply(res, 400, page('Missing token'));

    claimed = true;
    // Reason: validation is bounded by its own request timeout; the login timeout must not cut it short
    // and report "timed out" for a session that then gets saved anyway.
    clearTimeout(timer);
    onToken(token).then(
      () => finish(res, 200, page('Logged in to Actual. You can close this tab.')),
      (e: unknown) => {
        const err = e instanceof Error ? e : new Error(String(e));
        finish(res, 400, page(`Login failed: ${escapeHtml(err.message)}`), err);
      }
    );
  };

  /**
   * Redirect the browser to a token-free result page, then settle once that page is served.
   *
   * Reason: answering the callback with a page would leave the token URL in the address bar and as a
   * visible history entry; a 303 makes it a redirect hop. Settles right away if the browser dropped away,
   * and after a grace period if it never follows the redirect (the CLI exits as soon as `done` settles).
   */
  function finish(res: http.ServerResponse, status: number, html: string, err?: Error): void {
    if (res.destroyed) return end(err);
    result = { status, html, err };
    res.writeHead(303, { ...NO_LEAK, Location: resultPath });
    res.end();
    graceTimer = setTimeout(() => end(err), RESULT_GRACE_MS);
  }

  function end(err?: Error): void {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(graceTimer);
    let open = servers.length;
    for (const server of servers) {
      server.close(() => {
        if (--open === 0) settle(err);
      });
      // Reason: keep-alive connections would otherwise hold the listener (and the CLI process) open.
      server.closeAllConnections();
    }
  }

  const port = await bindLoopback(handler, (bound) => (servers = bound));
  // Reason: arm only once bound; firing earlier would end() with no servers to close, and `done` would never settle.
  const timer = setTimeout(
    () => end(new Error(`Login timed out after ${Math.round(timeoutMs / 1000)}s; run login again`)),
    timeoutMs
  );
  return { returnUrl: `http://localhost:${port}/${nonce}`, done, close: () => end() };
}

function listen(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

/**
 * Listen on a random port on both `127.0.0.1` and `::1`.
 *
 * Reason: `localhost` is one family per machine, and binding only that one lets another local process
 * take the same port on the other family and receive the browser's redirect (and the token with it).
 * Holding both closes that. A machine without an IPv6 loopback just gets IPv4.
 */
async function bindLoopback(handler: http.RequestListener, onBound: (servers: http.Server[]) => void): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    const v4 = http.createServer(handler);
    await listen(v4, 0, '127.0.0.1');
    const { port } = v4.address() as AddressInfo;
    const v6 = http.createServer(handler);
    try {
      await listen(v6, port, '::1');
      onBound([v4, v6]);
      return port;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT') {
        onBound([v4]);
        return port;
      }
      await closeServer(v4);
      // Reason: the random IPv4 port can be taken on ::1 by someone else; try another port.
      if (code !== 'EADDRINUSE' || attempt >= 4) throw e;
    }
  }
}
