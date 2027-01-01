import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';

// Reason: the same names the SDK's localhostHostValidation() accepts.
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

const isLocalOrigin = (origin: string): boolean => {
  try {
    return LOCAL_HOSTNAMES.includes(new URL(origin).hostname);
  } catch {
    return false;
  }
};

const localOriginValidation = (req: Request, res: Response, next: NextFunction): void => {
  const { origin } = req.headers;
  // Reason: MCP clients that are not web pages send no Origin, but neither do browsers for
  // some requests, such as <img src>. Those are recognised by Sec-Fetch-Site instead.
  const allowed = origin === undefined ? req.headers['sec-fetch-site'] !== 'cross-site' : isLocalOrigin(origin);
  if (!allowed) {
    res.status(403).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Invalid Origin: only local web pages can connect without a bearer token' },
      id: null,
    });
    return;
  }
  next();
};

/**
 * Refuses requests that web pages from other sites can send to a server on this machine,
 * directly (foreign Origin, or cross-site without one) or through DNS rebinding (foreign Host).
 *
 * Use together with listening on 127.0.0.1: another machine can fake both headers.
 */
export const localOnly: RequestHandler[] = [localhostHostValidation(), localOriginValidation];
