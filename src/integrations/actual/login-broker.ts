/** Thin `fetch` wrappers over Actual's own `/account/*` login endpoints. */

export type ActualAuthErrorCode =
  | 'network-failure'
  | 'token-expired'
  | 'token-not-found'
  | 'invalid-password'
  | 'invalid-return-url'
  | 'rate-limited'
  | 'logout-unsupported'
  | 'unexpected-response';

export class ActualAuthError extends Error {
  constructor(
    readonly code: ActualAuthErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'ActualAuthError';
  }
}

export interface LoginMethod {
  method: string;
  active: number | boolean;
  displayName: string;
}

export interface ActualUser {
  userId: string;
  userName: string;
  permission: string;
}

const REQUEST_TIMEOUT_MS = 15_000;

/** The message of a thrown value, whether or not it is an Error. */
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Server URL without trailing slashes: the one form used to build requests and to match a saved session. */
export const normalizeServerURL = (url: string): string => url.replace(/\/+$/, '');

type Json = Record<string, unknown>;

async function request(serverURL: string, path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${normalizeServerURL(serverURL)}${path}`, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ActualAuthError('network-failure', `Could not reach Actual at ${serverURL}: ${(e as Error).message}`);
  }
}

function post(serverURL: string, path: string, body: Json): Promise<Response> {
  return request(serverURL, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function readJson(res: Response): Promise<Json> {
  try {
    return (await res.json()) as Json;
  } catch {
    return {};
  }
}

function unexpected(res: Response, what: string): ActualAuthError {
  return new ActualAuthError('unexpected-response', `${what}: Actual answered HTTP ${res.status}`);
}

/**
 * Check a `returnUrl` against what Actual's `/openid-cb` redirect needs.
 *
 * Actual builds the redirect as `${returnUrl}/openid-cb?token=...` by plain concatenation, so a query,
 * fragment or trailing slash would corrupt it. Actual only accepts https hosts or `localhost`.
 */
function assertValidReturnUrl(returnUrl: string): void {
  let url: URL;
  try {
    url = new URL(returnUrl);
  } catch {
    throw new ActualAuthError('invalid-return-url', `returnUrl is not a valid URL: ${returnUrl}`);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  if (!secure) {
    throw new ActualAuthError('invalid-return-url', 'returnUrl must be https, or http://localhost');
  }
  // Reason: URL normalises an empty "?" away, so check the raw string.
  if (/[?#]/.test(returnUrl) || returnUrl.endsWith('/')) {
    throw new ActualAuthError('invalid-return-url', 'returnUrl must have no query, fragment or trailing slash');
  }
}

/** List the login methods the Actual server offers (`password`, `openid`, ...). */
export async function getLoginMethods(serverURL: string): Promise<LoginMethod[]> {
  const res = await request(serverURL, '/account/login-methods');
  // Reason: only a missing endpoint means a password-only server. A 5xx or proxy 401/403 must not silently
  // downgrade an OpenID server to a password prompt (wasted lockout attempts, or a MITM-forced downgrade).
  if (res.status === 404) return [];
  if (!res.ok) throw unexpected(res, 'Listing login methods failed');
  const body = await readJson(res);
  return Array.isArray(body.methods) ? (body.methods as LoginMethod[]) : [];
}

/**
 * Start Actual's OpenID login.
 *
 * @param returnUrl - Where Actual redirects the browser after sign-in, as `<returnUrl>/openid-cb?token=`
 * @returns The identity provider URL to send the browser to
 */
export async function startOpenIdLogin(serverURL: string, returnUrl: string): Promise<string> {
  assertValidReturnUrl(returnUrl);
  const res = await post(serverURL, '/account/login', { loginMethod: 'openid', returnUrl });
  if (res.status === 400) throw new ActualAuthError('invalid-return-url', 'Actual rejected the return URL');
  if (!res.ok) throw unexpected(res, 'OpenID login failed');
  const idpUrl = ((await readJson(res)).data as Json | undefined)?.returnUrl;
  if (typeof idpUrl !== 'string') throw new ActualAuthError('unexpected-response', 'Actual returned no IdP URL');
  return idpUrl;
}

/**
 * Log in with the server password.
 *
 * No retries on purpose: Actual locks an IP out after 5 failed attempts in 15 minutes.
 */
export async function passwordLogin(serverURL: string, password: string): Promise<string> {
  const res = await post(serverURL, '/account/login', { loginMethod: 'password', password });
  if (res.status === 429) throw new ActualAuthError('rate-limited', 'Too many failed logins; try again in 15 minutes');
  if (res.status === 400) throw new ActualAuthError('invalid-password', 'Invalid password');
  if (!res.ok) throw unexpected(res, 'Password login failed');
  const token = ((await readJson(res)).data as Json | undefined)?.token;
  if (typeof token !== 'string' || !token) throw new ActualAuthError('unexpected-response', 'Actual returned no token');
  return token;
}

/** Check a session token against Actual. Throws `token-expired` / `token-not-found` for dead tokens. */
export async function validate(serverURL: string, token: string): Promise<ActualUser> {
  const res = await request(serverURL, '/account/validate', { headers: { 'X-ACTUAL-TOKEN': token } });
  if (res.status === 401) {
    const body = await readJson(res);
    if (body.reason === 'token-expired') throw new ActualAuthError('token-expired', 'Actual session expired');
    throw new ActualAuthError('token-not-found', 'Actual does not know this session token');
  }
  if (!res.ok) throw unexpected(res, 'Validating the session failed');
  const data = ((await readJson(res)).data ?? {}) as Json;
  if (typeof data.userId !== 'string') throw new ActualAuthError('unexpected-response', 'Actual returned no user');
  return { userId: data.userId, userName: String(data.userName ?? ''), permission: String(data.permission ?? '') };
}

/** Delete the session on the Actual server. */
export async function logout(serverURL: string, token: string): Promise<void> {
  const res = await post(serverURL, '/account/logout', { token });
  // Reason: Actual releases up to 26.10.0 have no /account/logout, so the session cannot be revoked from here.
  if (res.status === 404) {
    throw new ActualAuthError('logout-unsupported', 'This Actual server version does not support remote logout');
  }
  if (!res.ok) throw unexpected(res, 'Logout failed');
}
