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
  costEnabled: true,
  createEnabled: true,
  customerCode: '',
  passwordCipher: '',
  freightVatRate: '0.12',
  codFeeRate: '0.03',
  codFeeVatRate: '0.12',
  contractRates: null,
  contractRatesError: null,
  expressRates: null,
  expressRatesError: null,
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

describe('JtCargoClient order lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals());

  const createConfig = {
    ...config,
    customerCode: 'CUSTOMER-SYNTHETIC',
    passwordCipher: 'A'.repeat(32),
  };

  const party = {
    name: 'Test Party',
    mobile: '09000000000',
    phone: '09000000000',
    countryCode: 'PH',
    prov: 'BULACAN',
    city: 'BALAGTAS',
    area: 'BOROL 1ST',
    address: 'Test address',
  };

  it('creates an order through order/addOrder with the business digest', async () => {
    let postedBody = '';
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://openapi.jtcargo.com.ph/webopenplatformapi/api/order/addOrder',
      );
      const headers = init.headers as Record<string, string>;
      postedBody = String(init.body);
      const bizContent = new URLSearchParams(postedBody).get('bizContent') ?? '';
      expect(headers.digest).toBe(jtHeaderDigest(bizContent, KEY));
      expect(headers.apiAccount).toBe('api-account-synthetic');
      expect(JSON.parse(bizContent)).toMatchObject({
        customerCode: 'CUSTOMER-SYNTHETIC',
        txlogisticId: 'PH100001-1',
        orderType: '2',
        expressType: 'SC',
        serviceType: '01',
        deliveryType: '101',
        goodsType: 'bm000007',
        payType: 'CC_CASH',
        weight: '2.500',
        totalQuantity: 1,
        operateType: 1,
      });
      return response({
        code: '1',
        msg: 'success',
        data: {
          billCode: ['200000187863'],
          txlogisticId: 'PH100001-1',
          createOrderTime: '2026-12-23 10:00:00',
          sortingCode: 'TST-TST001A',
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(createConfig);
    await expect(
      client.createOrder({
        txlogisticId: 'PH100001-1',
        orderType: '2',
        expressType: 'SC',
        serviceType: '01',
        deliveryType: '101',
        goodsType: 'bm000007',
        payType: 'CC_CASH',
        sender: party,
        receiver: party,
        weight: '2.500',
        totalQuantity: 1,
        itemsValue: '999.00',
        priceCurrency: 'PHP',
        operateType: 1,
        items: [],
      }),
    ).resolves.toEqual({
      billCode: '200000187863',
      txlogisticId: 'PH100001-1',
      createOrderTime: '2026-12-23 10:00:00',
      sortingCode: 'TST-TST001A',
    });
    expect(postedBody).toContain('%3D%3D');
  });

  it('rejects order creation when the creation switch is off', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const client = new JtCargoClient({ ...createConfig, createEnabled: false });
    await expect(
      client.createOrder({} as never),
    ).rejects.toMatchObject({ kind: 'BUSINESS_AUTH' });
  });

  it('classifies duplicate order codes as BUSINESS', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ code: '145002001', msg: 'duplicate' })),
    );
    const client = new JtCargoClient(createConfig);
    await expect(
      client.createOrder({} as never),
    ).rejects.toMatchObject({ kind: 'BUSINESS', code: '145002001' });
  });

  it('cancels an order with bill code, transaction id and contract customer', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://openapi.jtcargo.com.ph/webopenplatformapi/api/order/cancelOrder',
      );
      const bizContent =
        new URLSearchParams(String(init.body)).get('bizContent') ?? '';
      expect(JSON.parse(bizContent)).toMatchObject({
        customerCode: 'CUSTOMER-SYNTHETIC',
        orderType: '2',
        billCode: '200000187863',
        txlogisticId: 'PH100001-1',
        reason: 'Customer cancelled',
      });
      return response({
        code: 1,
        msg: 'success',
        data: { billCode: '200000187863', txlogisticId: 'PH100001-1' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(createConfig);
    await expect(
      client.cancelOrder({
        billCode: '200000187863',
        txlogisticId: 'PH100001-1',
        reason: 'Customer cancelled',
      }),
    ).resolves.toEqual({
      billCode: '200000187863',
      txlogisticId: 'PH100001-1',
    });
  });

  it('queries orders by customer order number', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://openapi.jtcargo.com.ph/webopenplatformapi/api/order/getOrders',
      );
      const bizContent =
        new URLSearchParams(String(init.body)).get('bizContent') ?? '';
      expect(JSON.parse(bizContent)).toMatchObject({
        customerCode: 'CUSTOMER-SYNTHETIC',
        command: 1,
        serialNumber: ['PH100001-1'],
      });
      return response({
        code: '1',
        msg: 'success',
        data: [
          {
            txlogisticId: 'PH100001-1',
            billCode: '200000187863',
            sortingCode: 'TST-TST001A',
          },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(createConfig);
    await expect(
      client.queryOrder({ command: 1, serialNumber: ['PH100001-1'] }),
    ).resolves.toEqual([
      {
        txlogisticId: 'PH100001-1',
        billCode: '200000187863',
        sortingCode: 'TST-TST001A',
      },
    ]);
  });
});

describe('JtCargoClient.quote', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the single signed bizContent to the aging-cost endpoint', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://openapi.jtcargo.com.ph/webopenplatformapi/api/agingCost/get',
      );
      const body = String(init.body);
      expect(body.startsWith('bizContent=')).toBe(true);
      expect(body).not.toContain('+');
      expect(body).toContain('%2B');
      const bizContent = new URLSearchParams(body).get('bizContent') ?? '';
      expect(bizContent).toContain('CPO+TEST');
      const payload = JSON.parse(bizContent) as {
        customerCode?: string;
        digest?: string;
        receiveArea?: string;
      };
      expect(payload.customerCode).toBe('CUSTOMER-SYNTHETIC');
      expect(payload.receiveArea).toBe('CPO+TEST');
      expect(typeof payload.digest).toBe('string');
      expect(payload.digest).not.toBe('');
      const headers = init.headers as Record<string, string>;
      expect(headers.digest).toBe(jtHeaderDigest(bizContent, KEY));
      return new Response(
        JSON.stringify({
          code: 1,
          msg: 'success',
          data: {
            estimateSumFreight: '85',
            estimateCustomerCost: '85',
            estimateInsuranceCost: '0',
          },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient({
      ...config,
      customerCode: 'CUSTOMER-SYNTHETIC',
      passwordCipher: 'A'.repeat(32),
    });
    await expect(
      client.quote({
        paymentType: 1,
        expressType: 'SC',
        weight: '5.0',
        totalQuantity: 1,
        sendProv: 'BULACAN',
        sendCity: 'BALAGTAS',
        sendArea: 'BOROL1ST',
        receiveProv: 'METRO-MANILA',
        receiveCity: 'QUEZON-CITY',
        receiveArea: 'CPO+TEST',
        deliveryType: '101',
        goodsType: 'bm000005',
      }),
    ).resolves.toMatchObject({ estimateCustomerCost: '85' });
  });

  it('does not call the cost endpoint without cost credentials', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const client = new JtCargoClient(config);
    await expect(client.quote({} as never)).rejects.toMatchObject({
      kind: 'BUSINESS_AUTH',
    });
  });
});
