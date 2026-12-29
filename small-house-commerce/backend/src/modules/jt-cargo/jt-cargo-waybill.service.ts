import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { carrierAddress } from './jt-address-mapper.js';
import { JtCargoClient, type JtCargoParty } from './jt-cargo.client.js';
import { requireQianyiSkuCodes } from './jt-waybill-item.js';
import { assertOnlinePaymentReceived } from './jt-waybill-payment.js';

const money = (value: unknown) => Number(String(value ?? 0)).toFixed(2);
const TRACE_SUBSCRIPTION_NODES = '1&3&4&5&6&12';

function isCodOrder(order: {
  paymentStatus: string;
  payments?: Array<{ method: string; amount?: unknown }>;
}): boolean {
  const payments = order.payments ?? [];
  if (payments.length > 0) {
    return payments.some((payment) => payment.method === 'COD');
  }
  return order.paymentStatus === 'COD_PENDING';
}

function assertCodAmount(
  order: {
    paymentStatus: string;
    grandTotal: unknown;
    payments?: Array<{ method: string; amount?: unknown }>;
  },
  carrierLabel: string,
): void {
  if (!isCodOrder(order)) return;
  const amount = Number(order.grandTotal);
  if (!(Number.isFinite(amount) && amount > 0)) {
    throw new BadRequestException(
      `COD order amount must be greater than zero for ${carrierLabel} waybill`,
    );
  }
  const codPayments = (order.payments ?? []).filter(
    (payment) => payment.method === 'COD',
  );
  if (codPayments.length === 0) return;
  const paymentTotal = codPayments.reduce(
    (sum, payment) => sum + Number(payment.amount ?? 0),
    0,
  );
  if (
    !Number.isFinite(paymentTotal) ||
    Math.abs(paymentTotal - amount) > 0.01
  ) {
    throw new BadRequestException(
      `COD payment amount does not match order total for ${carrierLabel} waybill`,
    );
  }
}

function jtsAddress(
  province: string | null | undefined,
  city: string | null | undefined,
  area: string | null | undefined,
) {
  return carrierAddress(province ?? '', city ?? '', area ?? '');
}

function party(
  name: string,
  phone: string,
  address: string,
  jt: { province: string; city: string; area: string },
  postalCode?: string | null,
): JtCargoParty {
  return {
    name: name.trim().slice(0, 100),
    ...(postalCode?.trim() ? { postCode: postalCode.trim().slice(0, 32) } : {}),
    mobile: phone.trim().slice(0, 30),
    phone: phone.trim().slice(0, 30),
    countryCode: 'PH',
    prov: jt.province,
    city: jt.city,
    area: jt.area,
    address: address.trim().slice(0, 300),
  };
}

function payTypeFor(profile: { paymentType: number | null }): string {
  // J&T Cargo agingCost settlement codes: 1 cash prepaid, 2 monthly, 3 collect.
  if (profile.paymentType === 1) return 'PP_CASH';
  if (profile.paymentType === 3) return 'CC_CASH';
  return 'PP_PM';
}

function isOnlinePaidOrder(order: {
  paymentStatus: string;
  payments?: Array<{ method: string; status: string }>;
}): boolean {
  const payments = order.payments ?? [];
  if (payments.length > 0) {
    return payments.some(
      (payment) =>
        payment.method !== 'COD' &&
        (payment.status === 'PAID' || payment.status === 'SETTLED'),
    );
  }
  return order.paymentStatus === 'PAID';
}

function waybillRemark(
  orderNumber: string,
  cod: boolean,
  onlinePaid: boolean,
): string {
  if (cod) return `LUWAG COD Order ${orderNumber}`.slice(0, 200);
  return `LUWAG Order ${orderNumber}${onlinePaid ? ' | PAID ONLINE' : ''}`.slice(0, 200);
}

@Injectable()
export class JtCargoWaybillService {
  private readonly logger = new Logger(JtCargoWaybillService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtCargoClient,
  ) {}

  async createWithWaybillForOrder(
    orderId: string,
    requestedItems: Array<{ orderItemId: string; quantity: number }>,
    billCode: string,
  ) {
    if (!billCode?.trim()) {
      throw new BadRequestException('J&T Cargo billCode is required');
    }
    return this.createForOrder(orderId, requestedItems, { billCode });
  }

  async createForOrder(
    orderId: string,
    requestedItems: Array<{ orderItemId: string; quantity: number }>,
    options?: { billCode?: string },
  ) {
    if (!this.client.createEnabled) {
      throw new BadRequestException('J&T Cargo integration is not enabled');
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { sku: true } },
        shipments: { include: { items: true } },
        riskFlags: true,
        shippingAddress: true,
        payments: { select: { method: true, status: true, amount: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');

    if (!['CONFIRMED', 'SHIPPING'].includes(order.orderStatus)) {
      throw new BadRequestException(
        `Only confirmed orders can be shipped (current: ${order.orderStatus})`,
      );
    }
    if (order.confirmationStatus !== 'CONFIRMED') {
      throw new BadRequestException(
        'Order must be confirmation-confirmed before shipping',
      );
    }
    assertOnlinePaymentReceived(order);
    if (order.orderStatus === 'CONFIRMED' && !order.handoverCompletedAt) {
      const events = await this.prisma.orderHandoverEvent.findMany({
        where: { orderId },
      });
      const totals = new Map<string, number>();
      for (const event of events) {
        if (event.type !== 'HANDED_OVER') continue;
        for (const item of
          (event.items as { orderItemId: string; quantity: number }[] | null) ??
          []) {
          totals.set(
            item.orderItemId,
            (totals.get(item.orderItemId) ?? 0) + item.quantity,
          );
        }
      }
      const covered =
        order.items.length > 0 &&
        order.items.every(
          (line) => (totals.get(line.id) ?? 0) >= line.quantity,
        );
      if (!covered) {
        throw new BadRequestException(
          'Handover is not complete: every order line must be handed over to the warehouse before shipping',
        );
      }
    }
    const blocking = order.riskFlags.filter(
      (flag) =>
        !flag.resolved &&
        (flag.flagType === 'CUSTOMER_RECHECK' ||
          flag.flagType === 'POSSIBLE_DUPLICATE'),
    );
    if (blocking.length > 0) {
      throw new BadRequestException(
        `Unresolved risk flag${blocking.length > 1 ? 's' : ''} block shipping: ${blocking
          .map((flag) => flag.flagType)
          .join(', ')}`,
      );
    }
    if (order.shipments.length > 0) {
      throw new BadRequestException(
        'J&T Cargo automatic waybill requires an order with no shipments yet',
      );
    }

    const lineById = new Map(order.items.map((line) => [line.id, line]));
    const requested = new Map<string, number>();
    for (const item of requestedItems) {
      if (requested.has(item.orderItemId)) {
        throw new BadRequestException('Duplicate order item IDs are not allowed');
      }
      if (!lineById.has(item.orderItemId)) {
        throw new BadRequestException(
          `Order line ${item.orderItemId} does not belong to this order`,
        );
      }
      requested.set(item.orderItemId, item.quantity);
    }
    const fullOrder =
      requested.size === order.items.length &&
      order.items.every((line) => requested.get(line.id) === line.quantity);
    if (!fullOrder) {
      throw new BadRequestException(
        'J&T Cargo automatic waybill requires shipping the full order; register partial shipments manually',
      );
    }

    const address = order.shippingAddress;
    if (
      !address ||
      !address.fullName.trim() ||
      !address.phone.trim() ||
      !address.province.trim() ||
      !address.city.trim() ||
      !address.barangay?.trim() ||
      !address.streetAddress.trim()
    ) {
      throw new BadRequestException(
        'J&T Cargo requires a complete shipping address (name, phone, province, city, barangay, street)',
      );
    }
    const receiver = party(
      address.fullName,
      address.phone,
      [address.streetAddress, address.landmark].filter(Boolean).join(', '),
      jtsAddress(address.province, address.city, address.barangay),
      address.postalCode,
    );

    const warehouse = await this.prisma.warehouse.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
      include: { jtWarehouseProfile: true },
    });
    if (!warehouse) {
      throw new BadRequestException(
        'No active warehouse configured (run prisma db seed)',
      );
    }
    const profile = warehouse.jtWarehouseProfile;
    if (
      !profile ||
      profile.status === 'DISABLED' ||
      !profile.senderName?.trim() ||
      !profile.senderPhone?.trim() ||
      !profile.senderAddress?.trim() ||
      !profile.sendProvince?.trim() ||
      !profile.sendCity?.trim() ||
      !profile.sendArea?.trim() ||
      !profile.expressType?.trim() ||
      !profile.deliveryType?.trim() ||
      !profile.goodsType?.trim()
    ) {
      throw new BadRequestException(
        `J&T Cargo sender profile is incomplete for warehouse ${warehouse.name}`,
      );
    }
    const sender = party(
      profile.senderName,
      profile.senderPhone,
      profile.senderAddress,
      jtsAddress(profile.sendProvince, profile.sendCity, profile.sendArea),
      profile.senderPostalCode,
    );

    const missingWeight: string[] = [];
    let weight = 0;
    for (const item of order.items) {
      const unitWeight = item.sku.packageWeight ?? item.sku.productWeight;
      if (!(unitWeight && unitWeight > 0)) {
        missingWeight.push(item.skuCodeSnapshot ?? item.productNameSnapshot);
      } else {
        weight += unitWeight * item.quantity;
      }
    }
    if (missingWeight.length > 0) {
      throw new BadRequestException(
        `Missing package weight for J&T Cargo waybill: ${missingWeight.join(', ')}`,
      );
    }
    const itemNames = requireQianyiSkuCodes(order.items, 'J&T Cargo');

    const base = order.orderNumber.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40);
    const txlogisticId = `${base || order.id.replace(/-/g, '').slice(0, 8)}-1`.slice(
      0,
      50,
    );
    const cod = isCodOrder(order);
    assertCodAmount(order, 'J&T Cargo');
    const onlinePaid = isOnlinePaidOrder(order);
    const payload = {
      txlogisticId,
      ...(options?.billCode?.trim()
        ? { billCode: options.billCode.trim() }
        : {}),
      orderType: '2',
      expressType: profile.expressType.trim(),
      serviceType: '01',
      deliveryType: profile.deliveryType.trim(),
      payType: cod ? 'CC_CASH' : payTypeFor(profile),
      sender,
      receiver,
      goodsType: profile.goodsType.trim(),
      weight: weight.toFixed(3),
      totalQuantity: 1,
      ...(cod ? { itemsValue: money(order.grandTotal) } : {}),
      priceCurrency: 'PHP',
      operateType: 1,
      signReceipt: 0,
      remark: waybillRemark(order.orderNumber, cod, onlinePaid),
      items: order.items.map((item, index) => ({
        itemName: itemNames[index].slice(0, 30),
        englishName: itemNames[index].slice(0, 60),
        number: item.quantity,
        itemValue: money(item.lineTotal),
        priceCurrency: 'PHP',
        ...(item.variantSnapshot?.trim()
          ? { desc: item.variantSnapshot.trim().slice(0, 100) }
          : {}),
      })),
    };

    try {
      const created = await this.client.createOrder(payload);
      if (!created.billCode) {
        throw new BadRequestException(
          'J&T Cargo returned no waybill number',
        );
      }
      const waybill = {
        txlogisticid: created.txlogisticId ?? txlogisticId,
        mailno: created.billCode,
        sortingcode: created.sortingCode,
        sortingNo: null,
      };
      await this.subscribeTraceBestEffort(waybill.mailno);
      return waybill;
    } catch (error) {
      if ((error as { kind?: string }).kind === 'BUSINESS') {
        try {
          const rows = await this.client.queryOrder({
            command: 1,
            serialNumber: [txlogisticId],
          });
          const match = rows.find((row) => {
            const code = row.txlogisticId ?? row.txlogisticid;
            const billCode = row.billCode ?? row.billcode;
            return code === txlogisticId && Boolean(billCode);
          });
          if (match) {
            const billCode = match.billCode ?? match.billcode;
            const sortingCode = match.sortingCode ?? match.sortingcode;
            const waybill = {
              txlogisticid: txlogisticId,
              mailno: String(billCode),
              sortingcode:
                sortingCode == null ? null : String(sortingCode),
              sortingNo: null,
            };
            await this.subscribeTraceBestEffort(waybill.mailno);
            return waybill;
          }
        } catch {
          // Fall through to the original gateway error.
        }
      }
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `J&T Cargo waybill creation failed: ${(error as Error).message}`,
      );
    }
  }

  async labelForShipment(shipmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        status: true,
        trackingProvider: true,
        trackingNumber: true,
      },
    });
    if (
      !shipment ||
      shipment.trackingProvider !== 'JT_CARGO' ||
      !shipment.trackingNumber
    ) {
      throw new BadRequestException(
        'Only a J&T Cargo shipment with a waybill number can print a label',
      );
    }
    if (shipment.status === 'CANCELLED') {
      throw new BadRequestException(
        'Cancelled J&T Cargo waybill cannot print a label',
      );
    }
    try {
      const result = await this.client.printOrder(shipment.trackingNumber);
      if (!result.pdfBase64 && !result.label) {
        throw new BadRequestException('J&T Cargo returned no label');
      }
      return {
        billCode: result.billCode ?? shipment.trackingNumber,
        label: result.label ?? null,
        pdfBase64: result.pdfBase64 ?? null,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `J&T Cargo label printing failed: ${(error as Error).message}`,
      );
    }
  }

  private async subscribeTraceBestEffort(billCode: string): Promise<void> {
    try {
      await this.client.subscribeTrace({
        list: [
          { traceNode: TRACE_SUBSCRIPTION_NODES, waybillCode: billCode },
        ],
      });
    } catch (error) {
      this.logger.warn(
        `J&T Cargo trace subscription failed for ${billCode}: ${(error as Error).message}`,
      );
    }
  }

  async cancelForShipment(orderId: string, shipmentId: string, reason: string) {
    if (!this.client.createEnabled) {
      throw new BadRequestException('J&T Cargo integration is not enabled');
    }
    const shipment = await this.prisma.shipment.findFirst({
      where: { id: shipmentId, orderId },
      select: {
        id: true,
        status: true,
        trackingProvider: true,
        carrierOrderNumber: true,
        trackingNumber: true,
      },
    });
    if (!shipment) throw new NotFoundException('Shipment not found');
    if (
      shipment.trackingProvider !== 'JT_CARGO' ||
      !shipment.carrierOrderNumber ||
      !shipment.trackingNumber
    ) {
      throw new BadRequestException(
        'Only a LUWAG-created J&T Cargo waybill can be cancelled',
      );
    }
    if (shipment.status !== 'SHIPPING') {
      throw new BadRequestException(
        `Only a shipping J&T Cargo waybill can be cancelled (current: ${shipment.status})`,
      );
    }
    const trimmedReason =
      reason.trim().slice(0, 50) || 'Order cancelled';
    try {
      const result = await this.client.cancelOrder({
        billCode: shipment.trackingNumber,
        txlogisticId: shipment.carrierOrderNumber,
        reason: trimmedReason,
        orderType: '2',
      });
      return {
        txlogisticid: result.txlogisticId ?? shipment.carrierOrderNumber,
        mailno: result.billCode ?? shipment.trackingNumber,
      };
    } catch (error) {
      throw new BadRequestException(
        `J&T Cargo waybill cancellation failed: ${(error as Error).message}`,
      );
    }
  }
}
