import { afterEach, describe, expect, it, vi } from 'vitest';
import { JtCargoClient } from './jt-cargo.client.js';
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
    [145003030, 'AUTH', false],
    [145003031, 'BUSINESS_AUTH', false],
    [145003100, 'VALIDATION', false],
  ])(
    'classifies business code %s as %s (retryable=%s)',
    async (code, kind, retryable) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response({ code, msg: 'failure' })),
      );
      const client = new JtCargoClient(config);
      await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
        kind,
        retryable,
      });
    },
  );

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

  it('returns no items when data is null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ code: 1, msg: 'success', data: null })),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toEqual([]);
  });

  it('marks a transport failure as retryable TRANSPORT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'TRANSPORT',
      retryable: true,
    });
  });

  it('marks a 5xx response as retryable SERVER', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ code: 1, msg: 'boom' }, 500)),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'SERVER',
      retryable: true,
    });
  });

  it('marks HTTP 429 as retryable so a rate-limited batch backs off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ code: 0, msg: 'too many requests' }, 429)),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'SERVER',
      retryable: true,
    });
  });

  it('marks a body-read interruption as retryable TRANSPORT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return {
          status: 200,
          text: async () => {
            throw new Error('terminated');
          },
        } as unknown as Response;
      }),
    );
    const client = new JtCargoClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'TRANSPORT',
      retryable: true,
    });
  });
});
