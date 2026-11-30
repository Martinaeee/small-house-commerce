import { afterEach, describe, expect, it, vi } from 'vitest';
import { JtCargoClient, JtCargoError } from './jt-cargo.client.js';
import { jtHeaderDigest } from './jt-cargo.signing.js';

const KEY = 'p'.repeat(32);
const config = {
  enabled: true,
  baseUrl: 'https://openapi.jtcargo.com.ph',
  apiAccount: 'api-account-synthetic',
  privateKey: KEY,
  timeoutMs: 1000,
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('JtCargoClient.trace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends one serialized bizContent and a matching header digest', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      expect(body).toBe('bizContent=%7B%22billCodes%22%3A%22JT-TEST-1%22%7D');
      const digest = (init.headers as Record<string, string>).digest;
      expect(digest).toBe(jtHeaderDigest('{"billCodes":"JT-TEST-1"}', KEY));
      return response({ code: 1, msg: 'success', data: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toEqual([]);
  });

  it.each([
    [145003030, 'AUTH'],
    [145003031, 'BUSINESS_AUTH'],
    [145003100, 'VALIDATION'],
  ])('classifies business code %s as %s', async (code, kind) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ code, msg: 'failure' })),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({ kind });
  });

  it('classifies a non-JSON body as PARSE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>bad</html>')),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'PARSE',
    });
  });

  it('normalizes a single-object data item', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          code: 1,
          msg: 'success',
          data: { billCode: 'JT-TEST-1', details: [] },
        }),
      ),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toHaveLength(1);
  });
});
