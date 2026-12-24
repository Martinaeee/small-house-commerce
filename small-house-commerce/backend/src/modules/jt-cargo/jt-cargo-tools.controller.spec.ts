import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCargoToolsController } from './jt-cargo-tools.controller.js';

const party = {
  name: 'Buyer',
  mobile: '09170000000',
  phone: '09170000000',
  countryCode: 'PH',
  prov: 'METRO-MANILA',
  city: 'QUEZON-CITY',
  area: 'BAGONG LIPUNAN',
  address: '#12 Test St',
};

function harness() {
  const client = {
    createOrderWithWaybill: vi.fn(async () => ({ billCode: 'UT1' })),
    createLooseOrder: vi.fn(async () => ({ txlogisticId: 'LOOSE-1' })),
    queryOrder: vi.fn(async () => []),
    printOrder: vi.fn(async () => ({ billCode: '200000187863', label: 'L' })),
    getBatchBillCode: vi.fn(async () => ['UT1', 'UT2']),
    freightTime: vi.fn(async () => ({ estimateTime: '1-3' })),
    getDispatchCode: vi.fn(async () => ({ code: 'TST-TST001A' })),
    getAddressDictionary: vi.fn(async () => []),
    checkCustomerPassword: vi.fn(async () => true),
    getBalance: vi.fn(async () => 100),
    getLocation: vi.fn(async () => []),
    checkCoverage: vi.fn(async () => true),
    queryPca: vi.fn(async () => []),
    getNetworkInfo: vi.fn(async () => ({ networkName: 'Hub' })),
    getThreeSegmentCode: vi.fn(async () => ({ sortingCode: '320' })),
    getFreightCost: vi.fn(async () => ({ totalPrice: 4.5 })),
    subscribeTrace: vi.fn(async () => []),
    submitRealName: vi.fn(async () => true),
  };
  return {
    client,
    controller: new JtCargoToolsController(client as never),
  };
}

describe('JtCargoToolsController', () => {
  it('registers admin routes behind JWT and permissions guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JtCargoToolsController)).toBe(
      'admin/jt-cargo/tools',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, JtCargoToolsController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
    expect(
      Reflect.getMetadata(PATH_METADATA, JtCargoToolsController.prototype.printOrder),
    ).toBe('orders/print');
    expect(
      Reflect.getMetadata(METHOD_METADATA, JtCargoToolsController.prototype.printOrder),
    ).toBe(RequestMethod.POST);
  });

  it('delegates every documented Cargo tool to the client', async () => {
    const { controller, client } = harness();
    const order = {
      txlogisticId: 'PH100001-1',
      billCode: 'UT1',
      expressType: 'SC',
      orderType: '2',
      serviceType: '01',
      deliveryType: '101',
      sender: party,
      receiver: party,
      goodsType: 'bm000007',
      weight: '1',
      operateType: 1,
    };
    await controller.createOrderWithWaybill(order as never);
    await controller.createLooseOrder(order as never);
    await controller.queryOrders({ command: 1, serialNumber: ['PH100001-1'] } as never);
    await controller.printOrder({ billCode: '200000187863' });
    await controller.batchBillCodes({ num: 2 });
    await controller.agingCost({
      paymentType: 1,
      expressType: 'SC',
      weight: '1',
      totalQuantity: 1,
      sendProv: 'A',
      sendCity: 'B',
      sendArea: 'C',
      receiveProv: 'D',
      receiveCity: 'E',
      receiveArea: 'F',
      deliveryType: '101',
      goodsType: 'bm000007',
    });
    await controller.dispatchCode({ sender: party, receiver: party });
    await controller.addressDictionary();
    await controller.vipCheck();
    await controller.vipBalance();
    await controller.location({ countryCode: 'PH' });
    await controller.coverage({ province: 'A', city: 'B', area: 'C' });
    await controller.pca({ type: '4' });
    await controller.networkInfo({
      province: 'A',
      city: 'B',
      area: 'C',
      details: 'Unit 6',
    });
    await controller.threeSegmentCode({ sender: party, receiver: party });
    await controller.freightCost({ sender: party, receiver: party, weight: '1' });
    await controller.subscribeTrace({
      list: [{ traceNode: '1&3', waybillCode: '200000187863' }],
    });
    await controller.submitRealName({
      name: 'Test User',
      typeOfId: '01',
      numberOfId: 'TEST-ID',
      mobileNumber: '09000000000',
      phone: '09000000000',
    });

    expect(client.createOrderWithWaybill).toHaveBeenCalledWith(order);
    expect(client.createLooseOrder).toHaveBeenCalledWith(order);
    expect(client.queryOrder).toHaveBeenCalledWith({
      command: 1,
      serialNumber: ['PH100001-1'],
    });
    expect(client.printOrder).toHaveBeenCalledWith('200000187863');
    expect(client.getBatchBillCode).toHaveBeenCalledWith({ num: 2 });
    expect(client.freightTime).toHaveBeenCalledOnce();
    expect(client.getDispatchCode).toHaveBeenCalledWith({ sender: party, receiver: party });
    expect(client.getAddressDictionary).toHaveBeenCalledOnce();
    expect(client.checkCustomerPassword).toHaveBeenCalledOnce();
    expect(client.getBalance).toHaveBeenCalledOnce();
    expect(client.getLocation).toHaveBeenCalledWith('PH');
    expect(client.checkCoverage).toHaveBeenCalledWith({
      province: 'A',
      city: 'B',
      area: 'C',
    });
    expect(client.queryPca).toHaveBeenCalledWith('4');
    expect(client.getNetworkInfo).toHaveBeenCalledWith({
      province: 'A',
      city: 'B',
      area: 'C',
      details: 'Unit 6',
    });
    expect(client.getThreeSegmentCode).toHaveBeenCalledWith({ sender: party, receiver: party });
    expect(client.getFreightCost).toHaveBeenCalledWith({
      sender: party,
      receiver: party,
      weight: '1',
    });
    expect(client.subscribeTrace).toHaveBeenCalledWith({
      list: [{ traceNode: '1&3', waybillCode: '200000187863' }],
    });
    expect(client.submitRealName).toHaveBeenCalledWith({
      name: 'Test User',
      typeOfId: '01',
      numberOfId: 'TEST-ID',
      mobileNumber: '09000000000',
      phone: '09000000000',
    });
  });
});
