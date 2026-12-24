import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Permissions } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCargoClient } from './jt-cargo.client.js';

const partySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    company: z.string().trim().max(100).optional(),
    postCode: z.string().trim().max(32).optional(),
    mailBox: z.string().trim().max(150).optional(),
    mobile: z.string().trim().min(1).max(30),
    phone: z.string().trim().min(1).max(30),
    countryCode: z.string().trim().min(2).max(20),
    prov: z.string().trim().min(1).max(32),
    city: z.string().trim().min(1).max(32),
    area: z.string().trim().min(1).max(32),
    town: z.string().trim().max(32).optional(),
    street: z.string().trim().max(32).optional(),
    address: z.string().trim().min(1).max(600),
    areaCode: z.string().trim().max(32).optional(),
  })
  .passthrough();

const orderBaseSchema = z
  .object({
    network: z.string().trim().max(30).optional(),
    txlogisticId: z.string().trim().min(1).max(50),
    billCode: z.string().trim().max(50).optional(),
    waybillNo: z.string().trim().max(50).optional(),
    expressType: z.string().trim().min(1).max(30),
    orderType: z.union([z.string(), z.number()]),
    serviceType: z.string().trim().min(1).max(30),
    deliveryType: z.string().trim().min(1).max(30),
    payType: z.string().trim().max(30).optional(),
    sender: partySchema,
    receiver: partySchema,
    goodsType: z.string().trim().min(1).max(30),
    length: z.number().int().optional(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
    weight: z.union([z.string(), z.number()]).optional(),
    totalQuantity: z.number().int().optional(),
    offerFee: z.union([z.string(), z.number()]).optional(),
    remark: z.string().max(200).optional(),
    items: z.array(z.record(z.string(), z.unknown())).optional(),
    operateType: z.number().int().optional(),
    signReceipt: z.number().int().optional(),
    priceCurrency: z.string().max(50).optional(),
    itemsValue: z.union([z.string(), z.number()]).optional(),
    sendStartTime: z.string().max(30).optional(),
    sendEndTime: z.string().max(30).optional(),
    createOrderTime: z.string().max(30).optional(),
    customsInfo: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const withWaybillOrderSchema = orderBaseSchema.extend({
  billCode: z.string().trim().min(1).max(30),
  weight: z.union([z.string(), z.number()]),
  operateType: z.number().int(),
});

const looseOrderSchema = z
  .object({
    salesmanCode: z.string().trim().max(30).optional(),
    digest: z.string().max(50).optional(),
    txlogisticId: z.string().trim().min(1).max(50),
    expressType: z.string().trim().min(1).max(30),
    orderType: z.union([z.string(), z.number()]),
    serviceType: z.string().trim().min(1).max(30),
    deliveryType: z.string().trim().min(1).max(30),
    sender: partySchema,
    receiver: partySchema,
    goodsType: z.string().trim().min(1).max(30),
  })
  .passthrough();

const querySchema = z
  .object({
    command: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    serialNumber: z.array(z.string().trim().min(1)).optional(),
    startDate: z.string().max(30).optional(),
    endDate: z.string().max(30).optional(),
    status: z.union([z.string(), z.number()]).optional(),
    current: z.number().int().positive().optional(),
    size: z.number().int().positive().optional(),
  })
  .passthrough();

const printOrderSchema = z.object({
  billCode: z.string().trim().min(1).max(50),
});

const batchBillCodeSchema = z.object({
  num: z.number().int().min(1).max(10),
  code: z.string().trim().max(30).optional(),
  codeType: z.enum(['01', '02']).optional(),
  digest: z.string().max(50).optional(),
});

const agingCostSchema = z.object({
  paymentType: z.number().int(),
  expressType: z.string().trim().min(1),
  weight: z.string(),
  totalQuantity: z.number().int(),
  sendProv: z.string().trim().min(1),
  sendCity: z.string().trim().min(1),
  sendArea: z.string().trim().min(1),
  receiveProv: z.string().trim().min(1),
  receiveCity: z.string().trim().min(1),
  receiveArea: z.string().trim().min(1),
  deliveryType: z.string().trim().min(1),
  goodsType: z.string().trim().min(1),
  offerFee: z.string().optional(),
});

const partiesSchema = z.object({
  sender: partySchema,
  receiver: partySchema,
});

const coverageSchema = z.object({
  province: z.string().trim().min(1),
  city: z.string().trim().min(1),
  area: z.string().trim().min(1),
});

const pcaSchema = z.object({
  type: z.enum(['2', '3', '4']).optional(),
});

const locationSchema = z.object({
  countryCode: z.string().trim().min(2).max(10).optional(),
});

const networkInfoSchema = z.object({
  province: z.string().trim().min(1).max(32),
  city: z.string().trim().min(1).max(32),
  area: z.string().trim().min(1).max(32),
  details: z.string().trim().min(1).max(500),
});

const freightCostSchema = z.object({
  sender: partySchema,
  receiver: partySchema,
  length: z.number().int().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  weight: z.union([z.string(), z.number()]),
});

const subscribeSchema = z.object({
  id: z.string().trim().max(30).optional(),
  list: z
    .array(
      z.object({
        traceNode: z.string().trim().min(1).max(64),
        waybillCode: z.string().trim().min(1).max(32),
      }),
    )
    .min(1),
});

const realNameSchema = z.object({
  name: z.string().trim().min(1).max(30),
  sex: z.string().max(2).optional(),
  typeOfId: z.string().trim().min(1).max(2),
  numberOfId: z.string().trim().min(1).max(30),
  mobileNumber: z.string().trim().max(30),
  phone: z.string().trim().max(30),
  province: z.string().trim().max(30).optional(),
  city: z.string().trim().max(30).optional(),
  county: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  codeOfWeixin: z.string().trim().max(100).optional(),
  typeOfUser: z.string().max(10).optional(),
  collectMethod: z.string().max(2).optional(),
  addressType: z.string().max(1).optional(),
});

@Controller('admin/jt-cargo/tools')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('SYSTEM_SETTINGS_EDIT')
export class JtCargoToolsController {
  constructor(private readonly client: JtCargoClient) {}

  @Post('orders/with-waybill')
  createOrderWithWaybill(
    @Body(new ZodValidationPipe(withWaybillOrderSchema)) body: z.infer<typeof withWaybillOrderSchema>,
  ) {
    return this.client.createOrderWithWaybill(body as never);
  }

  @Post('orders/loose')
  createLooseOrder(
    @Body(new ZodValidationPipe(looseOrderSchema)) body: z.infer<typeof looseOrderSchema>,
  ) {
    return this.client.createLooseOrder(body as never);
  }

  @Post('orders/query')
  queryOrders(@Body(new ZodValidationPipe(querySchema)) body: z.infer<typeof querySchema>) {
    return this.client.queryOrder(body as never);
  }

  @Post('orders/print')
  printOrder(@Body(new ZodValidationPipe(printOrderSchema)) body: z.infer<typeof printOrderSchema>) {
    return this.client.printOrder(body.billCode);
  }

  @Post('bill-codes')
  batchBillCodes(
    @Body(new ZodValidationPipe(batchBillCodeSchema)) body: z.infer<typeof batchBillCodeSchema>,
  ) {
    return this.client.getBatchBillCode(body);
  }

  @Post('aging-cost')
  agingCost(@Body(new ZodValidationPipe(agingCostSchema)) body: z.infer<typeof agingCostSchema>) {
    return this.client.freightTime(body);
  }

  @Post('dispatch-code')
  dispatchCode(@Body(new ZodValidationPipe(partiesSchema)) body: z.infer<typeof partiesSchema>) {
    return this.client.getDispatchCode(body);
  }

  @Post('address-dictionary')
  addressDictionary() {
    return this.client.getAddressDictionary();
  }

  @Post('vip/check')
  vipCheck() {
    return this.client.checkCustomerPassword();
  }

  @Post('vip/balance')
  vipBalance() {
    return this.client.getBalance();
  }

  @Post('location')
  location(@Body(new ZodValidationPipe(locationSchema)) body: z.infer<typeof locationSchema>) {
    return this.client.getLocation(body.countryCode ?? 'PH');
  }

  @Post('coverage')
  coverage(@Body(new ZodValidationPipe(coverageSchema)) body: z.infer<typeof coverageSchema>) {
    return this.client.checkCoverage(body);
  }

  @Post('pca')
  pca(@Body(new ZodValidationPipe(pcaSchema)) body: z.infer<typeof pcaSchema>) {
    return this.client.queryPca(body.type);
  }

  @Post('network-info')
  networkInfo(
    @Body(new ZodValidationPipe(networkInfoSchema)) body: z.infer<typeof networkInfoSchema>,
  ) {
    return this.client.getNetworkInfo(body);
  }

  @Post('three-segment-code')
  threeSegmentCode(
    @Body(new ZodValidationPipe(partiesSchema)) body: z.infer<typeof partiesSchema>,
  ) {
    return this.client.getThreeSegmentCode(body);
  }

  @Post('freight-cost')
  freightCost(@Body(new ZodValidationPipe(freightCostSchema)) body: z.infer<typeof freightCostSchema>) {
    return this.client.getFreightCost(body);
  }

  @Post('trace/subscribe')
  subscribeTrace(@Body(new ZodValidationPipe(subscribeSchema)) body: z.infer<typeof subscribeSchema>) {
    return this.client.subscribeTrace(body);
  }

  @Post('real-name')
  submitRealName(@Body(new ZodValidationPipe(realNameSchema)) body: z.infer<typeof realNameSchema>) {
    return this.client.submitRealName(body);
  }
}
