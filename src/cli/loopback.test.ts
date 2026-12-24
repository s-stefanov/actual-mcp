import * as http from 'node:http';
import * as net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { startLoopback, type Loopback } from './loopback.js';

const NONCE = 'abc123nonce';

async function start(onToken: (token: string) => Promise<void> = async () => {}, timeoutMs = 5_000): Promise<Loopback> {
  return startLoopback({ nonce: NONCE, timeoutMs, onToken });
}

describe('startLoopback', () => {
  it('gives a localhost returnUrl with the nonce and no trailing slash, query or fragment', async () => {
    const lb = await start();
    expect(lb.returnUrl).toMatch(new RegExp(`^http://localhost:\\d+/${NONCE}$`));
    await fetch(`${lb.returnUrl}/openid-cb?token=t`);
    await lb.done;
  });

  it('accepts the nonce callback, passes the token on, answers with a no-referrer success page and closes', async () => {
    const onToken = vi.fn(async () => undefined);
    const lb = await start(onToken);
    const res = await fetch(`${lb.returnUrl}/openid-cb?token=tok-1`);
    expect(res.status).toBe(200);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await res.text()).toContain('close this tab');
    await expect(lb.done).resolves.toBeUndefined();
    expect(onToken).toHaveBeenCalledExactlyOnceWith('tok-1');
    await expect(fetch(`${lb.returnUrl}/openid-cb?token=tok-1`)).rejects.toThrow();
  });

  it('redirects the callback to a token-free result page so the token leaves the address bar', async () => {
    const lb = await start();
    const res = await fetch(`${lb.returnUrl}/openid-cb?token=secret-tok`, { redirect: 'manual' });
    expect(res.status).toBe(303);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    const location = res.headers.get('location') ?? '';
    expect(location).toBe(`/${NONCE}/done`);
    const origin = new URL(lb.returnUrl).origin;
    const done = await fetch(`${origin}${location}`);
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('close this tab');
    await expect(lb.done).resolves.toBeUndefined();
  });

  it('settles with the login outcome when the browser never follows the redirect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const lb = await start(async () => {
        throw new Error('nope');
      });
      const settled = expect(lb.done).rejects.toThrow('nope');
      await fetch(`${lb.returnUrl}/openid-cb?token=t`, { redirect: 'manual' });
      await vi.advanceTimersByTimeAsync(10_000);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles with a timeout even when the timeout is shorter than binding takes', async () => {
    const lb = await start(undefined, 0);
    await expect(lb.done).rejects.toThrow(/timed out/);
  });

  it('rejects a wrong nonce and keeps waiting for the real callback', async () => {
    const onToken = vi.fn(async () => undefined);
    const lb = await start(onToken);
    const origin = new URL(lb.returnUrl).origin;

    expect((await fetch(`${origin}/wrong/openid-cb?token=evil`)).status).toBe(404);
    expect((await fetch(`${origin}/favicon.ico`)).status).toBe(404);
    expect((await fetch(`${origin}/${NONCE}/openid-cb`, { method: 'POST' })).status).toBe(404);
    expect(onToken).not.toHaveBeenCalled();

    expect((await fetch(`${lb.returnUrl}/openid-cb?token=real`)).status).toBe(200);
    await lb.done;
    expect(onToken).toHaveBeenCalledExactlyOnceWith('real');
  });

  it('answers 400 and keeps waiting when the callback has no token', async () => {
    const onToken = vi.fn(async () => undefined);
    const lb = await start(onToken);
    expect((await fetch(`${lb.returnUrl}/openid-cb`)).status).toBe(400);
    expect(onToken).not.toHaveBeenCalled();
    await fetch(`${lb.returnUrl}/openid-cb?token=t`);
    await lb.done;
  });

  it('shows a failure page and rejects done when the token does not validate', async () => {
    const lb = await start(
      vi.fn(async () => {
        throw new Error('Actual does not know this session token');
      })
    );
    const settled = expect(lb.done).rejects.toThrow('does not know this session token');
    const res = await fetch(`${lb.returnUrl}/openid-cb?token=bad`);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Login failed');
    await settled;
  });

  it('close() stops the listener without waiting for the timeout', async () => {
    const lb = await start();
    lb.close();
    await expect(lb.done).resolves.toBeUndefined();
    await expect(fetch(`${lb.returnUrl}/openid-cb?token=t`)).rejects.toThrow();
  });

  it('rejects done on timeout and closes the listener', async () => {
    const lb = await start(undefined, 50);
    await expect(lb.done).rejects.toThrow(/timed out/i);
    await expect(fetch(`${lb.returnUrl}/openid-cb?token=late`)).rejects.toThrow();
  });

  it('settles as success when the browser drops the connection while the token is being validated', async () => {
    const onToken = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    const lb = await start(onToken, 5_000);
    const { port } = new URL(lb.returnUrl);
    const req = http.get({ host: '127.0.0.1', port, path: `/${NONCE}/openid-cb?token=t` });
    req.on('error', () => undefined);
    await new Promise((r) => setTimeout(r, 50));
    req.destroy();
    const started = Date.now();
    await expect(lb.done).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(onToken).toHaveBeenCalledOnce();
  });

  it('does not time out while a claimed token is still being validated', async () => {
    const lb = await start(
      vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 300))),
      100
    );
    await fetch(`${lb.returnUrl}/openid-cb?token=t`);
    await expect(lb.done).resolves.toBeUndefined();
  });

  it('holds the port on both loopback families so no other process can take the other one', async () => {
    const lb = await start();
    const port = Number(new URL(lb.returnUrl).port);
    const tryBind = (host: string): Promise<string | null> =>
      new Promise((resolve) => {
        const probe = net.createServer();
        probe.once('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'error'));
        probe.listen(port, host, () => probe.close(() => resolve(null)));
      });
    expect(await tryBind('127.0.0.1')).toBe('EADDRINUSE');
    const v6 = await tryBind('::1');
    // EADDRNOTAVAIL: this machine has no IPv6 loopback, nothing to hold.
    expect(['EADDRINUSE', 'EADDRNOTAVAIL']).toContain(v6);
    lb.close();
    await lb.done;
  });
});
