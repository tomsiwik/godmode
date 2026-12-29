import { createServer, type RequestListener, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { secureFetch } from './transport.js';

const servers: Server[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.closeAllConnections();
    server.close(() => resolve());
  })));
});

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  return `http://127.0.0.1:${address.port}`;
}

describe('secure outbound transport', () => {
  it.each(['http://api.example', 'http://localhost.example', 'ftp://api.example'])(
    'rejects %s without sending credentials', async url => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      await expect(secureFetch(url, { headers: { Authorization: 'Bearer test-token' } })).rejects.toThrow('HTTPS');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('refuses an environment that disables certificate verification', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(secureFetch('https://api.example')).rejects.toThrow('certificate verification');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows local HTTP development and preserves request data', async () => {
    const url = await listen((req, res) => {
      res.end(`${req.method} ${req.headers.authorization}`);
    });
    const res = await secureFetch(url, { method: 'POST', headers: { Authorization: 'Bearer test-token' } });
    expect(await res.text()).toBe('POST Bearer test-token');
  });

  it('preserves embedded specifications without network access', async () => {
    const response = await secureFetch('data:application/json,%7B%22openapi%22%3A%223.0.0%22%7D');
    expect(await response.json()).toEqual({ openapi: '3.0.0' });
  });

  it('does not forward a request to a redirect target', async () => {
    let redirectedRequests = 0;
    const target = await listen((_req, res) => { redirectedRequests++; res.end('unexpected'); });
    const origin = await listen((_req, res) => { res.writeHead(307, { Location: target }); res.end(); });
    await expect(secureFetch(origin, { headers: { Authorization: 'Bearer test-token' } })).rejects.toThrow();
    expect(redirectedRequests).toBe(0);
  });

  it('does not allow a caller to re-enable automatic redirects', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetch);
    await secureFetch('https://api.example', { redirect: 'follow' });
    expect(fetch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ redirect: 'error' }));
  });
});
