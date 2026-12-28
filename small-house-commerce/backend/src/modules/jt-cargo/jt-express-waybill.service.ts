import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { carrierAddress } from './jt-address-mapper.js';
import { JtExpressClient } from './jt-express.client.js';

const money = (value: unknown) => Number(String(value ?? 0)).toFixed(2);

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

/**
 * J&T Express prints items[].itemname as "Goods" on the label and
 * "Item Name" in the portal. Prefer the Qianyi SKU code, falling back to
 * the ordered SKU code when the Qianyi mapping is empty.
 */
function waybillItemName(item: {
  productNameSnapshot: string;
  skuCodeSnapshot?: string | null;
  sku?: { skuCode?: string | null; qianyiSkuCode?: string | null } | null;
}): string {
  return (
    item.sku?.qianyiSkuCode?.trim() ||
    item.skuCodeSnapshot?.trim() ||
    item.sku?.skuCode?.trim() ||
    item.productNameSnapshot.trim()
  ).slice(0, 500);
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

/** Legacy JTS expects a bare local mobile number (09XXXXXXXXX). */
function jtsPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('63')) {
    return `0${digits.slice(3)}`;
  }
  if (digits.length === 12 && digits.startsWith('63')) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function manilaDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '00';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')}`;
}

function jtsAddress(
  province: string | null | undefined,
  city: string | null | undefined,
  area: string | null | undefined,
) {
  return carrierAddress(province ?? '', city ?? '', area ?? '');
}

function receiverAddress(order: {
  shippingAddress: {
    fullName: string;
    phone: string;
    province: string;
    city: string;
    barangay: string | null;
    streetAddress: string;
    landmark: string | null;
    postalCode: string | null;
  } | null;
}) {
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
      'J&T Express requires a complete shipping address (name, phone, province, city, barangay, street)',
    );
  }
  const jts = jtsAddress(address.province, address.city, address.barangay);
  const phone = jtsPhone(address.phone).slice(0, 50);
  return {
    name: address.fullName.trim().slice(0, 100),
    postcode: address.postalCode?.trim() || undefined,
    phone,
    mobile: phone,
    prov: jts.province,
    city: jts.city,
    area: jts.area,
    address: [address.streetAddress.trim(), address.landmark?.trim()]
      .filter(Boolean)
      .join(', ')
      .slice(0, 300),
  };
}

@Injectable()
export class JtExpressWaybillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: JtExpressClient,
  ) {}

  async createForOrder(
    orderId: string,
    requestedItems: Array<{ orderItemId: string; quantity: number }>,
  ) {
    if (!this.client.enabled) {
      throw new BadRequestException('J&T Express integration is not enabled');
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
        'J&T Express automatic waybill requires an order with no shipments yet',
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
        'J&T Express automatic waybill requires shipping the full order; register partial shipments manually',
      );
    }

    const receiver = receiverAddress(order);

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
      !profile.sendArea?.trim()
    ) {
      throw new BadRequestException(
        `J&T Express sender profile is incomplete for warehouse ${warehouse.name}`,
      );
    }
    const senderJts = jtsAddress(
      profile.sendProvince,
      profile.sendCity,
      profile.sendArea,
    );
    const senderPhone = jtsPhone(profile.senderPhone).slice(0, 50);
    const sender = {
      name: profile.senderName.trim().slice(0, 100),
      postcode: profile.senderPostalCode?.trim() || undefined,
      phone: senderPhone,
      mobile: senderPhone,
      prov: senderJts.province,
      city: senderJts.city,
      area: senderJts.area,
      address: profile.senderAddress.trim().slice(0, 300),
    };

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
        `Missing package weight for J&T Express waybill: ${missingWeight.join(', ')}`,
      );
    }

    const base = order.orderNumber.replace(/[^A-Za-z0-9-]/g, '').slice(0, 28);
    const txlogisticid = `${base || order.id.replace(/-/g, '').slice(0, 8)}-1`.slice(
      0,
      30,
    );
    const totalQuantity = order.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    const cod = isCodOrder(order);
    assertCodAmount(order, 'J&T Express');
    const onlinePaid = isOnlinePaidOrder(order);
    const payload = {
      txlogisticid,
      ordertype: '1',
      servicetype: '6',
      deliverytype: '1',
      sender,
      receiver,
      createordertime: manilaDateTime(order.createdAt),
      paytype: '1',
      weight: weight.toFixed(3),
      itemsvalue: cod ? money(order.grandTotal) : '0.00',
      totalquantity: String(totalQuantity),
      remark: waybillRemark(order.orderNumber, cod, onlinePaid),
      items: order.items.map((item) => ({
        itemname: waybillItemName(item),
        number: String(item.quantity),
        itemvalue: money(item.lineTotal),
        ...(item.variantSnapshot?.trim()
          ? { desc: item.variantSnapshot.trim().slice(0, 1000) }
          : {}),
      })),
    };

    try {
      const created = await this.client.createOrder(payload);
      if (!created.mailno) {
        throw new BadRequestException(
          'J&T Express returned no waybill number',
        );
      }
      return {
        txlogisticid: created.txlogisticid ?? txlogisticid,
        mailno: created.mailno,
        sortingcode: created.sortingcode,
        sortingNo: created.sortingNo,
      };
    } catch (error) {
      if ((error as { kind?: string }).kind === 'BUSINESS') {
        try {
          const rows = await this.client.queryOrder({
            command: '1',
            serialnumber: txlogisticid,
          });
          const match = rows.find((row) => {
            const code = row.txlogisticid;
            const mailno = row.mailno;
            return code === txlogisticid && Boolean(mailno);
          });
          if (match) {
            return {
              txlogisticid,
              mailno: String(match.mailno),
              sortingcode:
                match.sortingcode == null ? null : String(match.sortingcode),
              sortingNo:
                match.sortingNo == null ? null : String(match.sortingNo),
            };
          }
        } catch {
          // Fall through to the original gateway error.
        }
      }
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `J&T Express waybill creation failed: ${(error as Error).message}`,
      );
    }
  }

  async cancelForShipment(orderId: string, shipmentId: string, reason: string) {
    if (!this.client.enabled) {
      throw new BadRequestException('J&T Express integration is not enabled');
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
      shipment.trackingProvider !== 'JT_EXPRESS' ||
      !shipment.carrierOrderNumber
    ) {
      throw new BadRequestException(
        'Only a LUWAG-created J&T Express waybill can be cancelled',
      );
    }
    if (shipment.status !== 'SHIPPING') {
      throw new BadRequestException(
        `Only a shipping J&T Express waybill can be cancelled (current: ${shipment.status})`,
      );
    }
    const trimmedReason = reason.trim().slice(0, 200) || 'Order cancelled';
    try {
      const result = await this.client.cancelOrder({
        txlogisticid: shipment.carrierOrderNumber,
        reason: trimmedReason,
      });
      return {
        txlogisticid: result.txlogisticid ?? shipment.carrierOrderNumber,
        mailno: shipment.trackingNumber,
      };
    } catch (error) {
      throw new BadRequestException(
        `J&T Express waybill cancellation failed: ${(error as Error).message}`,
      );
    }
  }
}
