import { describe, expect, it, vi } from 'vitest';
import { JtCargoCallbackService } from './jt-cargo-callback.service.js';

const headers = {
  apiAccount: 'api-account-synthetic',
  digest: 'signed',
  timestamp: '1700000000000',
};

function fixture(options: { valid?: boolean; shipment?: unknown } = {}) {
  const client = {
    verifyCallback: vi.fn(() => options.valid ?? true),
  };
  const shipment = options.shipment === undefined
    ? {
        id: 'shipment-1',
        orderId: 'order-1',
        trackingNumber: '200000187863',
        carrierOrderNumber: 'PH100001-1',
      }
    : options.shipment;
  const prisma = {
    shipment: { findFirst: vi.fn(async () => shipment) },
    orderNote: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: 'note-1' })),
    },
  };
  const trace = { ingest: vi.fn(async () => ({ inserted: 1, skipped: 0 })) };
  const service = new JtCargoCallbackService(
    client as never,
    prisma as never,
    trace as never,
  );
  return { service, client, prisma, trace };
}

describe('JtCargoCallbackService', () => {
  it('rejects a callback with an invalid signature', async () => {
    const { service, trace } = fixture({ valid: false });
    await expect(
      service.logistics(headers, JSON.stringify({ billCode: '200000187863', details: [] })),
    ).rejects.toThrow(/signature/);
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('rejects an invalid JSON payload', async () => {
    const { service } = fixture();
    await expect(service.logistics(headers, 'not-json')).rejects.toThrow(
      /Invalid J&T Cargo callback payload/,
    );
  });

  it('records order status feedback as a trace event using the carrier order id', async () => {
    const { service, prisma, trace } = fixture();
    await expect(
      service.orderStatus(
        headers,
        JSON.stringify({
          txlogisticId: 'PH100001-1',
          billCode: '200000187863',
          jtOrderId: '437807433025323047',
          scanType: '已调派业务员',
          networkName: 'Bulacan Hub',
          pickStaffName: 'Courier',
          pickStaffPhone: '09000000000',
          time: '2026-12-23 10:00:00',
          Weight: '2.5',
        }),
      ),
    ).resolves.toEqual({ matched: true, recorded: true });
    expect(prisma.shipment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          trackingProvider: 'JT_CARGO',
          OR: [
            { carrierOrderNumber: 'PH100001-1' },
            { trackingNumber: '200000187863' },
          ],
        },
      }),
    );
    expect(trace.ingest).toHaveBeenCalledWith({
      billCode: '200000187863',
      details: [
        expect.objectContaining({
          scanTime: '2026-12-23 10:00:00',
          scanType: '已调派业务员',
          desc: expect.stringContaining('Courier'),
        }),
      ],
    });
  });

  it('acknowledges a feedback callback whose shipment is unknown', async () => {
    const { service, trace } = fixture({ shipment: null });
    await expect(
      service.orderStatus(headers, JSON.stringify({ txlogisticId: 'MISSING' })),
    ).resolves.toEqual({ matched: false, recorded: false });
    expect(trace.ingest).not.toHaveBeenCalled();
  });

  it('ingests logistics feedback details through the trace service', async () => {
    const { service, trace } = fixture();
    const details = [
      {
        scanTime: '2026-12-23 12:00:00',
        scanCode: 113,
        scanType: 'Delivered',
        desc: 'Delivered to recipient',
        scanNetworkProvince: 'METRO-MANILA',
      },
    ];
    await expect(
      service.logistics(
        headers,
        JSON.stringify({ billCode: '200000187863', details }),
      ),
    ).resolves.toEqual({ matched: true, recorded: true });
    expect(trace.ingest).toHaveBeenCalledWith({
      billCode: '200000187863',
      details,
    });
  });

  it('records a settlement callback once per waybill and amount', async () => {
    const { service, prisma } = fixture();
    const payload = JSON.stringify({
      customerCode: 'CUSTOMER-SYNTHETIC',
      waybillNo: '200000187863',
      totalFreight: 36,
      packageChargeWeight: 3,
      insuredFee: 36,
      freight: 0,
    });
    await expect(service.settlement(headers, payload)).resolves.toEqual({
      matched: true,
      recorded: true,
    });
    expect(prisma.orderNote.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        noteType: 'SYSTEM',
        content: expect.stringContaining('J&T Cargo settlement return'),
      }),
    });

    prisma.orderNote.findFirst.mockResolvedValueOnce({ id: 'note-existing' } as never);
    await expect(service.settlement(headers, payload)).resolves.toEqual({
      matched: true,
      recorded: false,
    });
    expect(prisma.orderNote.create).toHaveBeenCalledTimes(1);
  });

  it('does not write a settlement note for an unknown waybill', async () => {
    const { service, prisma } = fixture({ shipment: null });
    await expect(
      service.settlement(
        headers,
        JSON.stringify({ waybillNo: 'MISSING', totalFreight: 1, freight: 1, packageChargeWeight: 1 }),
      ),
    ).resolves.toEqual({ matched: false, recorded: false });
    expect(prisma.orderNote.create).not.toHaveBeenCalled();
  });
});
