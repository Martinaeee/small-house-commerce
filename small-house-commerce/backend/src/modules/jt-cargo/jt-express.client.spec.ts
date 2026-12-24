import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JtExpressClient, jtExpressDigest } from './jt-express.client.js';
import type { JtExpressConfig } from './jt-express.config.js';

const KEY = 'k'.repeat(32);
const config: JtExpressConfig = {
  enabled: true,
  baseUrl: 'https://jtapi.jtexpress.ph',
  eccompanyid: 'ECC-SYNTHETIC',
  customerid: 'CUSTOMER-SYNTHETIC',
  key: KEY,
  timeoutMs: 1000,
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('jtExpressDigest', () => {
  it('base64 encodes the hex MD5 of payload + key', () => {
    const payload = '{"billcode":"JT-TEST-1","lang":"en"}';
    const expected = Buffer.from(
      createHash('md5').update(payload + KEY).digest('hex'),
    ).toString('base64');
    expect(jtExpressDigest(payload, KEY)).toBe(expected);
    expect(jtExpressDigest(payload, KEY)).toBe(
      'MGFmYWZhMjk1OTkxNTJkOGZmYTY0ZTE0YzE1ODgxM2U=',
    );
  });
});

describe('JtExpressClient.trace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the signed TRACKQUERY form to the legacy gateway', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://jtapi.jtexpress.ph/jts-phl-order-api/api/track/trackForJson',
      );
      expect(init.method).toBe('POST');
      const form = new URLSearchParams(String(init.body));
      expect(form.get('msg_type')).toBe('TRACKQUERY');
      expect(form.get('eccompanyid')).toBe('ECC-SYNTHETIC');
      expect(form.get('logistics_interface')).toBe(
        '{"billcode":"JT-TEST-1","lang":"en"}',
      );
      expect(form.get('data_digest')).toBe(
        jtExpressDigest('{"billcode":"JT-TEST-1","lang":"en"}', KEY),
      );
      return response({
        logisticproviderid: 'JT',
        responseitems: [
          {
            success: 'true',
            billcode: 'JT-TEST-1',
            details: [
              { scantime: '2026-10-13 13:59:41', scantype: 'Delivered', desc: 'ok', code: '113' },
            ],
          },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new JtExpressClient(config);
    await expect(client.trace(['JT-TEST-1'])).resolves.toEqual({
      items: [
        {
          billCode: 'JT-TEST-1',
          details: [
            { scantime: '2026-10-13 13:59:41', scantype: 'Delivered', desc: 'ok', code: '113' },
          ],
        },
      ],
      failures: [],
    });
  });

  it('accepts the documented tracesList envelope shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          responseitems: [
            {
              success: 'true',
              tracesList: [
                {
                  billcode: 'JT-TEST-2',
                  details: [
                    { scantime: '2026-10-13 10:00:00', scantype: 'On Delivery', code: 112 },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );

    const client = new JtExpressClient(config);
    await expect(client.trace(['JT-TEST-2'])).resolves.toEqual({
      items: [
        {
          billCode: 'JT-TEST-2',
          details: [
            { scantime: '2026-10-13 10:00:00', scantype: 'On Delivery', code: 112 },
          ],
        },
      ],
      failures: [],
    });
  });

  it('reports per-waybill rejection without discarding successful items', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({
          responseitems: [
            { success: 'true', billcode: 'GOOD-1', details: [] },
            { success: 'false', billcode: 'BAD-1', reason: 'S04' },
          ],
        }),
      ),
    );

    const client = new JtExpressClient(config);
    await expect(client.trace(['GOOD-1', 'BAD-1'])).resolves.toEqual({
      items: [{ billCode: 'GOOD-1', details: [] }],
      failures: [{ billCode: 'BAD-1', reason: 'S04' }],
    });
  });

  it('rejects a request when the envelope has no responseitems', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response({ reason: 'digest mismatch', message: 'sign error' }),
      ),
    );

    const client = new JtExpressClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'SIGNATURE',
      code: 'digest mismatch',
    });
  });

  it('classifies a non-JSON body as PARSE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>bad</html>')),
    );
    const client = new JtExpressClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'PARSE',
    });
  });

  it('throws DISABLED when the client is not enabled', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtExpressClient({ ...config, enabled: false });
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'DISABLED',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('marks a transport failure as retryable TRANSPORT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const client = new JtExpressClient(config);
    await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
      kind: 'TRANSPORT',
      retryable: true,
    });
  });

  it('marks 5xx and 429 responses as retryable SERVER', async () => {
    for (const status of [500, 429]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response({ msg: 'boom' }, status)),
      );
      const client = new JtExpressClient(config);
      await expect(client.trace(['JT-TEST-1'])).rejects.toMatchObject({
        kind: 'SERVER',
        retryable: true,
      });
    }
  });

  it('deduplicates and drops empty waybills before calling', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const form = new URLSearchParams(String(init.body));
      expect(form.get('logistics_interface')).toBe(
        '{"billcode":"A,B","lang":"en"}',
      );
      return response({ responseitems: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtExpressClient(config);
    await expect(client.trace([' A ', 'A', '', 'B'])).resolves.toEqual({
      items: [],
      failures: [],
    });
  });
});

describe('JtExpressClient order operations', () => {
  afterEach(() => vi.unstubAllGlobals());

  const orderInput = {
    txlogisticid: 'PH100001-BOX-1',
    sender: {
      name: 'Warehouse',
      mobile: '09000000001',
      prov: 'BULACAN',
      city: 'BALAGTAS',
      area: 'BOROL 1ST',
      address: 'Warehouse address',
    },
    receiver: {
      name: 'Buyer',
      mobile: '09000000002',
      prov: 'METRO-MANILA',
      city: 'QUEZON-CITY',
      area: 'CPO',
      address: 'Buyer address',
    },
    createordertime: '2026-12-23 10:00:00',
    weight: '1.5',
    itemsvalue: '1999',
    totalquantity: '2',
    items: [{ itemname: 'Desk', number: '2', itemvalue: '1999' }],
  };

  it('posts ORDERCREATE with customer credentials and returns the waybill', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://jtapi.jtexpress.ph/jts-phl-order-api/api/order/create');
      const form = new URLSearchParams(String(init.body));
      expect(form.get('msg_type')).toBe('ORDERCREATE');
      expect(form.get('eccompanyid')).toBe('ECC-SYNTHETIC');
      const payload = JSON.parse(form.get('logistics_interface') ?? '{}');
      expect(payload).toMatchObject({
        eccompanyid: 'ECC-SYNTHETIC',
        customerid: 'CUSTOMER-SYNTHETIC',
        txlogisticid: 'PH100001-BOX-1',
        actiontype: 'add',
        environment: 'production',
      });
      expect(form.get('data_digest')).toBe(
        jtExpressDigest(form.get('logistics_interface') ?? '', KEY),
      );
      return response({
        responseitems: [
          {
            txlogisticid: 'PH100001-BOX-1',
            mailno: 'JT000000000001',
            success: 'true',
            sortingcode: '622-720001',
            sortingNo: 'A130',
          },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtExpressClient(config);
    await expect(client.createOrder(orderInput)).resolves.toEqual({
      txlogisticid: 'PH100001-BOX-1',
      mailno: 'JT000000000001',
      sortingcode: '622-720001',
      sortingNo: 'A130',
    });
  });

  it('throws a BUSINESS error when ORDERCREATE is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ responseitems: [{ success: 'false', reason: 'S10' }] })),
    );
    const client = new JtExpressClient(config);
    await expect(client.createOrder(orderInput)).rejects.toMatchObject({
      kind: 'BUSINESS',
      code: 'S10',
    });
  });

  it('posts ORDERCANCEL and returns the cancelled order number', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://jtapi.jtexpress.ph/jts-phl-order-api/api/order/cancel');
      const form = new URLSearchParams(String(init.body));
      expect(form.get('msg_type')).toBe('ORDERCANCEL');
      const payload = JSON.parse(form.get('logistics_interface') ?? '{}');
      expect(payload).toMatchObject({
        eccompanyid: 'ECC-SYNTHETIC',
        customerid: 'CUSTOMER-SYNTHETIC',
        txlogisticid: 'PH100001-BOX-1',
        reason: 'customer cancelled',
        country: 'PH',
      });
      return response({
        responseitems: [{ txlogisticid: 'PH100001-BOX-1', success: 'true', reason: '' }],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtExpressClient(config);
    await expect(
      client.cancelOrder({ txlogisticid: 'PH100001-BOX-1', reason: 'customer cancelled' }),
    ).resolves.toEqual({ txlogisticid: 'PH100001-BOX-1', success: true });
  });

  it('posts ORDERQUERY and returns the orderList rows', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://jtapi.jtexpress.ph/jts-phl-order-api/api/order/queryOrder');
      const form = new URLSearchParams(String(init.body));
      expect(form.get('msg_type')).toBe('ORDERQUERY');
      const payload = JSON.parse(form.get('logistics_interface') ?? '{}');
      expect(payload).toMatchObject({
        eccompanyid: 'ECC-SYNTHETIC',
        customerid: 'CUSTOMER-SYNTHETIC',
        command: '1',
        serialnumber: 'PH100001-BOX-1',
      });
      return response({
        responseitems: [{ success: 'true', orderList: [{ mailno: 'JT1' }] }],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtExpressClient(config);
    await expect(
      client.queryOrder({ command: '1', serialnumber: 'PH100001-BOX-1' }),
    ).resolves.toEqual([{ mailno: 'JT1' }]);
  });

  it('throws on a cancelled order rejection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ responseitems: [{ success: 'false', reason: 'B055' }] })),
    );
    const client = new JtExpressClient(config);
    await expect(
      client.cancelOrder({ txlogisticid: 'PH100001-BOX-1', reason: 'x' }),
    ).rejects.toMatchObject({ kind: 'BUSINESS', code: 'B055' });
  });
});
