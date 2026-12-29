import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { localOnly } from './local-only.js';

describe('localOnly', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    const app = express();
    app.use(localOnly);
    app.get('/', (_req, res) => {
      res.json({ ok: true });
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => {
    server.close();
  });

  // Reason: fetch does not allow setting the Host header.
  const get = (headers: IncomingHttpHeaders): Promise<{ status?: number; body: string }> =>
    new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, headers, agent: false }, (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      req.end();
    });

  it.each(['localhost:3000', 'LOCALHOST', '127.0.0.1:3000', '[::1]:3000'])('accepts Host %s', async (host) => {
    expect((await get({ host })).status).toBe(200);
  });

  it.each([
    'evil.example:3000',
    'localhost.evil.example',
    '127.0.0.1.evil.example',
    '192.168.1.20:3000',
    '0.0.0.0:3000',
  ])('refuses Host "%s"', async (host) => {
    expect((await get({ host })).status).toBe(403);
  });

  it.each(['http://localhost:6274', 'http://127.0.0.1:3000', 'https://localhost', 'http://[::1]:6274'])(
    'accepts Origin %s',
    async (origin) => {
      expect((await get({ host: 'localhost', origin })).status).toBe(200);
    }
  );

  it.each([
    'https://evil.example',
    'http://localhost.evil.example',
    'http://localhost@evil.example',
    'http://192.168.1.20:3000',
    'null',
    'not a url',
    '',
  ])('refuses Origin "%s"', async (origin) => {
    const res = await get({ host: 'localhost', origin });
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body)).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null });
  });

  it('refuses a cross-site browser request without an Origin', async () => {
    expect((await get({ host: 'localhost', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });

  it.each(['none', 'same-origin', 'same-site'])('accepts Sec-Fetch-Site %s without an Origin', async (site) => {
    expect((await get({ host: 'localhost', 'sec-fetch-site': site })).status).toBe(200);
  });

  // Reason: browsers call a page on localhost cross-site to 127.0.0.1.
  it('accepts a cross-site request from a local Origin', async () => {
    const headers = { host: '127.0.0.1', origin: 'http://localhost:6274', 'sec-fetch-site': 'cross-site' };
    expect((await get(headers)).status).toBe(200);
  });
});
