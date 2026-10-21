import { describe, expect, it, vi } from 'vitest';
import { startLoopback, type Loopback } from './loopback.js';

const NONCE = 'abc123nonce';

async function start(onToken = vi.fn(async () => undefined), timeoutMs = 5_000): Promise<Loopback> {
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
});
