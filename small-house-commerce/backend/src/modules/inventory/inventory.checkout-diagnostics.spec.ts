import { describe,it,expect,vi } from 'vitest';
import { InventoryService } from './inventory.service.js';
describe('checkout stock race diagnostics',()=>{
  it('keeps a stock error code when stock changed after the initial checkout check',async()=>{
    const tx = {
      $queryRaw: vi.fn(async () => []),
      sku: {
        findMany: vi.fn(async () => [{
          id: 'sku',
          isBundle: false,
          salesStage: 'ON_SALE',
          trialOrderLimit: null,
          expectedArrivalDate: null,
        }]),
      },
      inventory: {
        findUnique: vi.fn(async () => ({ id: 'inv', onHand: 1, reserved: 1 })),
        groupBy: vi.fn(async () => [{ skuId: 'sku', _sum: { onHand: 1, reserved: 1 } }]),
      },
      stockPlan: { findMany: vi.fn(async () => []) },
      skuQuotaReservation: { groupBy: vi.fn(async () => []) },
    };
    const e = await new InventoryService({} as never, {} as never)
      .reserveConditionalWithin(tx as never, 'sku', 'warehouse', 2, 'order')
      .catch((error) => error);
    expect(e.getResponse()).toMatchObject({code:'INSUFFICIENT_STOCK',statusCode:400});
  });
});
