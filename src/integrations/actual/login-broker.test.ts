import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActualAuthError, getLoginMethods, logout, passwordLogin, startOpenIdLogin, validate } from './login-broker.js';

const SERVER = 'https://budget.example.com';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function stubFetch(response: Response | Error): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => {
    if (response instanceof Error) throw response;
    // Reason: a Response body can be read once; clone so a stub can serve several calls.
    return response.clone();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (e) {
    if (e instanceof ActualAuthError) return e.code;
    throw e;
  }
  return 'no-error';
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getLoginMethods', () => {
  it('returns the methods list and tolerates a trailing slash on the server URL', async () => {
    const methods = [{ method: 'openid', active: 1, displayName: 'Google' }];
    const fetchMock = stubFetch(json({ methods }));
    await expect(getLoginMethods(`${SERVER}/`)).resolves.toEqual(methods);
    expect(fetchMock).toHaveBeenCalledWith(`${SERVER}/account/login-methods`, expect.anything());
  });

  it('returns no methods when the endpoint is missing (404)', async () => {
    stubFetch(new Response('Not Found', { status: 404 }));
    await expect(getLoginMethods(SERVER)).resolves.toEqual([]);
  });

  it('rejects other non-OK answers instead of treating them as password-only', async () => {
    stubFetch(new Response('Bad Gateway', { status: 502 }));
    expect(await codeOf(getLoginMethods(SERVER))).toBe('unexpected-response');
  });

  it('maps a network failure to network-failure', async () => {
    stubFetch(new TypeError('fetch failed'));
    expect(await codeOf(getLoginMethods(SERVER))).toBe('network-failure');
  });
});

describe('startOpenIdLogin', () => {
  it('posts the openid login and returns the IdP URL', async () => {
    const fetchMock = stubFetch(json({ status: 'ok', data: { returnUrl: 'https://idp.example/auth?x=1' } }));
    await expect(startOpenIdLogin(SERVER, 'http://localhost:4321/nonce1')).resolves.toBe(
      'https://idp.example/auth?x=1'
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${SERVER}/account/login`);
    expect(JSON.parse(init.body as string)).toEqual({
      loginMethod: 'openid',
      returnUrl: 'http://localhost:4321/nonce1',
    });
  });

  it.each([
    ['plain http on a remote host', 'http://budget.example.com/n'],
    ['http on 127.0.0.1 (Actual rejects it)', 'http://127.0.0.1:4321/n'],
    ['a query string', 'https://budget.example.com/n?x=1'],
    ['a fragment', 'https://budget.example.com/n#x'],
    ['an empty query marker', 'https://budget.example.com/n?'],
    ['a trailing slash', 'https://budget.example.com/n/'],
    ['a bare origin with trailing slash', 'http://localhost:4321/'],
    ['a non-URL', 'not a url'],
  ])('rejects a returnUrl with %s without calling Actual', async (_label, returnUrl) => {
    const fetchMock = stubFetch(json({}));
    expect(await codeOf(startOpenIdLogin(SERVER, returnUrl))).toBe('invalid-return-url');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts https and http://localhost returnUrls', async () => {
    stubFetch(json({ status: 'ok', data: { returnUrl: 'https://idp/' } }));
    await expect(startOpenIdLogin(SERVER, 'https://budget.example.com/mcp-cb/n')).resolves.toBe('https://idp/');
    await expect(startOpenIdLogin(SERVER, 'http://localhost:4321')).resolves.toBe('https://idp/');
  });

  it('maps an Actual 400 to invalid-return-url', async () => {
    stubFetch(json({ status: 'error', reason: 'Invalid redirect URL' }, 400));
    expect(await codeOf(startOpenIdLogin(SERVER, 'https://other.example.com/n'))).toBe('invalid-return-url');
  });
});

describe('passwordLogin', () => {
  it('returns the token on success', async () => {
    const fetchMock = stubFetch(json({ status: 'ok', data: { token: 'tok-1' } }));
    await expect(passwordLogin(SERVER, 'hunter2')).resolves.toBe('tok-1');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ loginMethod: 'password', password: 'hunter2' });
  });

  it('maps a wrong password to invalid-password and does not retry', async () => {
    const fetchMock = stubFetch(json({ status: 'error', reason: 'invalid-password' }, 400));
    expect(await codeOf(passwordLogin(SERVER, 'nope'))).toBe('invalid-password');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps a 429 to rate-limited and does not retry', async () => {
    const fetchMock = stubFetch(new Response('Too many', { status: 429 }));
    expect(await codeOf(passwordLogin(SERVER, 'nope'))).toBe('rate-limited');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('errors when a 200 response carries no token', async () => {
    stubFetch(json({ status: 'ok', data: {} }));
    expect(await codeOf(passwordLogin(SERVER, 'x'))).toBe('unexpected-response');
  });
});

describe('validate', () => {
  it('returns the user info and sends the token header', async () => {
    const fetchMock = stubFetch(
      json({ status: 'ok', data: { validated: true, userId: 'u1', userName: 'alice', permission: 'ADMIN', extra: 1 } })
    );
    await expect(validate(SERVER, 'tok')).resolves.toEqual({ userId: 'u1', userName: 'alice', permission: 'ADMIN' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${SERVER}/account/validate`);
    expect((init.headers as Record<string, string>)['X-ACTUAL-TOKEN']).toBe('tok');
  });

  it('maps a 401 token-expired reason to token-expired', async () => {
    stubFetch(json({ status: 'error', reason: 'token-expired' }, 401));
    expect(await codeOf(validate(SERVER, 'tok'))).toBe('token-expired');
  });

  it('maps a 401 unauthorized/token-not-found to token-not-found', async () => {
    stubFetch(json({ status: 'error', reason: 'unauthorized', details: 'token-not-found' }, 401));
    expect(await codeOf(validate(SERVER, 'tok'))).toBe('token-not-found');
  });

  it('keeps network errors distinct from auth errors', async () => {
    stubFetch(new TypeError('fetch failed'));
    expect(await codeOf(validate(SERVER, 'tok'))).toBe('network-failure');
  });

  it('treats a 5xx as unexpected-response, not as an expired token', async () => {
    stubFetch(new Response('boom', { status: 502 }));
    expect(await codeOf(validate(SERVER, 'tok'))).toBe('unexpected-response');
  });
});

describe('logout', () => {
  it('posts the token to /account/logout', async () => {
    const fetchMock = stubFetch(json({ status: 'ok', data: {} }));
    await logout(SERVER, 'tok');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${SERVER}/account/logout`);
    expect(JSON.parse(init.body as string)).toEqual({ token: 'tok' });
  });

  it('reports servers that predate /account/logout (404) as logout-unsupported', async () => {
    stubFetch(new Response('Not Found', { status: 404 }));
    expect(await codeOf(logout(SERVER, 'tok'))).toBe('logout-unsupported');
  });

  it('reports a network failure', async () => {
    stubFetch(new TypeError('fetch failed'));
    expect(await codeOf(logout(SERVER, 'tok'))).toBe('network-failure');
  });
});
