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
  customerCode: 'CUSTOMER-SYNTHETIC',
  passwordCipher: 'A'.repeat(32),
  freightVatRate: '0.12',
  codFeeRate: '0.03',
  codFeeVatRate: '0.12',
  contractRates: null,
  contractRatesError: null,
  expressRates: null,
  expressRatesError: null,
};

function response(data: unknown, code: string | number = '1') {
  return new Response(JSON.stringify({ code, msg: 'success', data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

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

function expectPost(
  path: string,
  data: unknown,
  check?: (payload: Record<string, unknown>, body: string) => void,
) {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(`https://openapi.jtcargo.com.ph/webopenplatformapi/api/${path}`);
    const body = String(init.body);
    const bizContent = new URLSearchParams(body).get('bizContent') ?? '';
    const payload = JSON.parse(bizContent) as Record<string, unknown>;
    const headers = init.headers as Record<string, string>;
    expect(headers.apiAccount).toBe(config.apiAccount);
    expect(headers.digest).toBe(jtHeaderDigest(bizContent, KEY));
    expect(typeof headers.timestamp).toBe('string');
    check?.(payload, body);
    return response(data);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('JtCargoClient tools', () => {
  it('creates an order with a preallocated bill code', async () => {
    const fetchMock = expectPost(
      'order/addOrder',
      {
        billCode: 'UT0000346840348',
        txlogisticId: 'PH100001-1',
        createOrderTime: '2026-12-23 10:00:00',
      },
      (payload) => {
        expect(payload).toMatchObject({
          billCode: 'UT0000346840348',
          txlogisticId: 'PH100001-1',
        });
      },
    );
    const client = new JtCargoClient(config);
    await expect(
      client.createOrderWithWaybill({
        ...(baseOrderInput() as never),
        billCode: 'UT0000346840348',
      }),
    ).resolves.toEqual({
      billCode: 'UT0000346840348',
      txlogisticId: 'PH100001-1',
      createOrderTime: '2026-12-23 10:00:00',
      sortingCode: null,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('creates a loose order without adding customer credentials', async () => {
    expectPost(
      'order/addLooseOrder',
      { txlogisticId: 'LOOSE-1', orderId: 'YL1', createOrderTime: '2026-12-23 10:00:00' },
      (payload) => {
        expect(payload).toMatchObject({ txlogisticId: 'LOOSE-1', orderType: 1 });
        expect(payload).not.toHaveProperty('customerCode');
      },
    );
    const client = new JtCargoClient(config);
    await expect(
      client.createLooseOrder({
        txlogisticId: 'LOOSE-1',
        expressType: 'EZ',
        orderType: 1,
        serviceType: '01',
        deliveryType: '03',
        sender: party,
        receiver: party,
        goodsType: 'bm000001',
      }),
    ).resolves.toEqual({
      txlogisticId: 'LOOSE-1',
      orderId: 'YL1',
      createOrderTime: '2026-12-23 10:00:00',
    });
  });

  it('prints an order label', async () => {
    expectPost(
      'order/printOrder',
      { billCode: '200000187863', label: 'BASE64-LABEL' },
      (payload) => {
        expect(payload).toMatchObject({
          billCode: '200000187863',
          customerCode: config.customerCode,
        });
      },
    );
    const client = new JtCargoClient(config);
    await expect(client.printOrder('200000187863')).resolves.toEqual({
      billCode: '200000187863',
      label: 'BASE64-LABEL',
    });
  });

  it('returns a base64 PDF when printOrder responds with a PDF label', async () => {
    const pdf = Buffer.from('%PDF-1.4 synthetic label');
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(
        'https://openapi.jtcargo.com.ph/webopenplatformapi/api/order/printOrder',
      );
      const bizContent = new URLSearchParams(String(init.body)).get('bizContent') ?? '';
      expect(JSON.parse(bizContent)).toMatchObject({
        billCode: '200000187863',
        customerCode: config.customerCode,
      });
      return new Response(pdf, {
        status: 200,
        headers: { 'content-type': 'application/pdf;charset=utf-8' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(config);
    await expect(client.printOrder('200000187863')).resolves.toEqual({
      billCode: '200000187863',
      label: null,
      pdfBase64: pdf.toString('base64'),
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('returns the freight estime time and cost from agingCost/get', async () => {
    expectPost('agingCost/get', {
      estimateTime: '1-3',
      estimateSumFreight: '100',
      estimateCustomerCost: '90',
      estimateInsuranceCost: '10',
    });
    const client = new JtCargoClient(config);
    const result = await client.freightTime({
      paymentType: 1,
      expressType: 'SC',
      weight: '1',
      totalQuantity: 1,
      sendProv: 'BULACAN',
      sendCity: 'BALAGTAS',
      sendArea: 'BOROL 1ST',
      receiveProv: 'METRO-MANILA',
      receiveCity: 'QUEZON-CITY',
      receiveArea: 'CPO',
      deliveryType: '101',
      goodsType: 'bm000007',
    });
    expect(result).toMatchObject({ estimateTime: '1-3', estimateSumFreight: '100' });
  });

  it('queries dispatch code, address dictionary and batch bill codes', async () => {
    expectPost('order/getDispatchCode', { code: 'TST-TST001A' });
    const client = new JtCargoClient(config);
    await expect(
      client.getDispatchCode({ sender: party, receiver: party }),
    ).resolves.toEqual({ code: 'TST-TST001A' });

    expectPost('order/getAddress', [
      { provinceName: 'BULACAN', cityName: 'BALAGTAS', areaName: 'BOROL 1ST' },
    ]);
    await expect(client.getAddressDictionary()).resolves.toEqual([
      { provinceName: 'BULACAN', cityName: 'BALAGTAS', areaName: 'BOROL 1ST' },
    ]);

    expectPost('billCode/getBatchBillCode', {
      billCodes: ['UT0000346840348', 'UT0000347056956'],
    }, (payload) => {
      expect(payload).toMatchObject({
        code: config.customerCode,
        codeType: '01',
        num: 2,
      });
      expect(typeof payload.digest).toBe('string');
    });
    await expect(client.getBatchBillCode({ num: 2 })).resolves.toEqual([
      'UT0000346840348',
      'UT0000347056956',
    ]);
  });

  it('rejects an invalid batch bill-code quantity before calling J&T', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const client = new JtCargoClient(config);
    await expect(client.getBatchBillCode({ num: 0 })).rejects.toMatchObject({
      kind: 'VALIDATION',
    });
    await expect(client.getBatchBillCode({ num: 11 })).rejects.toMatchObject({
      kind: 'VALIDATION',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the customer password and reads the electronic-waybill balance', async () => {
    expectPost('vip/checkCusPwd', undefined);
    const client = new JtCargoClient(config);
    await expect(client.checkCustomerPassword()).resolves.toBe(true);

    expectPost('ess/balance', { balance: 100 });
    await expect(client.getBalance()).resolves.toBe(100);
  });

  it('subscribes trace nodes for waybills', async () => {
    expectPost(
      'trace/subscribe',
      { list: [{ id: 'api-account-synthetic', waybillCode: '200000187863', isSuccess: true, traceNode: '1&3' }] },
      (payload) => {
        expect(payload).toEqual({
          id: 'api-account-synthetic',
          list: [{ traceNode: '1&3', waybillCode: '200000187863' }],
        });
      },
    );
    const client = new JtCargoClient(config);
    await expect(
      client.subscribeTrace({
        list: [{ traceNode: '1&3', waybillCode: '200000187863' }],
      }),
    ).resolves.toEqual([
      {
        id: 'api-account-synthetic',
        waybillCode: '200000187863',
        isSuccess: true,
        traceNode: '1&3',
      },
    ]);
  });

  it('queries location, coverage, PCA, network info and three-segment code', async () => {
    expectPost('location/getLocation', [
      { prov: 'Metro Manila', provCode: 'NCR', city: 'Quezon City', cityCode: 'QC', area: 'CPO', areaCode: '1', postCode: '1100' },
    ], (payload) => {
      expect(payload).toEqual({ countryCode: 'PH' });
    });
    const client = new JtCargoClient(config);
    await expect(client.getLocation('PH')).resolves.toHaveLength(1);

    expectPost('online/cover', [{ success: 'true' }], (payload) => {
      expect(payload).toEqual({ prov: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST' });
    });
    await expect(
      client.checkCoverage({ province: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST' }),
    ).resolves.toBe(true);

    expectPost('online/pca', [{ prov: 'BULACAN', city: 'BALAGTAS', area: 'BOROL 1ST' }], (payload) => {
      expect(payload).toEqual({ type: '4' });
    });
    await expect(client.queryPca('4')).resolves.toHaveLength(1);

    expectPost('network/getInfo', {
      networkName: 'Bulacan Hub',
      mobile: '09000000000',
      networkAddress: 'Hub address',
      full: '101 100-82 000',
    }, (payload) => {
      expect(payload).toEqual({
        province: 'BULACAN',
        city: 'BALAGTAS',
        area: 'BOROL 1ST',
        details: 'Unit 6',
      });
    });
    await expect(
      client.getNetworkInfo({
        province: 'BULACAN',
        city: 'BALAGTAS',
        area: 'BOROL 1ST',
        details: 'Unit 6',
      }),
    ).resolves.toMatchObject({ networkName: 'Bulacan Hub' });

    expectPost('threeCode/getThreeSegmentCode', {
      lastCenterName: 'Bulacan Hub',
      sortingCode: '320 800-05 000',
    }, (payload) => {
      expect(payload).toMatchObject({ sender: party, receiver: party });
      expect(payload).not.toHaveProperty('customerCode');
    });
    await expect(
      client.getThreeSegmentCode({ sender: party, receiver: party }),
    ).resolves.toEqual({
      lastCenterName: 'Bulacan Hub',
      sortingCode: '320 800-05 000',
    });
  });

  it('calculates freight and uploads real-name information', async () => {
    expectPost('spmComCost/getComCost', { totalPrice: 4.5 }, (payload) => {
      expect(payload).toMatchObject({
        customerCode: config.customerCode,
        weight: '3.2',
        length: 10,
        width: 10,
        height: 10,
      });
    });
    const client = new JtCargoClient(config);
    await expect(
      client.getFreightCost({
        sender: party,
        receiver: party,
        length: 10,
        width: 10,
        height: 10,
        weight: '3.2',
      }),
    ).resolves.toEqual({ totalPrice: 4.5 });

    expectPost('realName/saveOrUpdate', true, (payload) => {
      expect(payload).toMatchObject({ name: 'Test User', typeOfId: '01' });
      expect(payload).not.toHaveProperty('customerCode');
    });
    await expect(
      client.submitRealName({
        name: 'Test User',
        typeOfId: '01',
        numberOfId: 'TEST-ID',
        mobileNumber: '09000000000',
        phone: '09000000000',
      }),
    ).resolves.toBe(true);
  });

  it('verifies callback headers against the configured account and body digest', () => {
    const client = new JtCargoClient(config);
    const bizContent = JSON.stringify({ billCode: '200000187863' });
    const valid = {
      apiAccount: config.apiAccount,
      digest: jtHeaderDigest(bizContent, KEY),
      timestamp: '1700000000000',
    };
    expect(client.verifyCallback(valid, bizContent)).toBe(true);
    expect(client.verifyCallback({ ...valid, digest: 'wrong' }, bizContent)).toBe(false);
    expect(client.verifyCallback({ ...valid, apiAccount: 'other' }, bizContent)).toBe(false);
    expect(client.verifyCallback({ ...valid, digest: '' }, bizContent)).toBe(false);
    expect(client.verifyCallback(valid, `${bizContent} `)).toBe(false);
  });

  it('requires the create switch for loose orders and customer credentials for signed tools', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new JtCargoClient({ ...config, createEnabled: false }).createLooseOrder({
        txlogisticId: 'LOOSE-1',
      } as never),
    ).rejects.toMatchObject({ kind: 'BUSINESS_AUTH' });
    await expect(
      new JtCargoClient({ ...config, customerCode: '' }).printOrder('200000187863'),
    ).rejects.toMatchObject({ kind: 'BUSINESS_AUTH' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

function baseOrderInput() {
  return {
    txlogisticId: 'PH100001-1',
    orderType: '2',
    expressType: 'SC',
    serviceType: '01',
    deliveryType: '101',
    goodsType: 'bm000007',
    payType: 'CC_CASH',
    sender: party,
    receiver: party,
    weight: '1',
    totalQuantity: 1,
    operateType: 1,
    items: [],
  };
}
