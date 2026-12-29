import { BadRequestException } from '@nestjs/common';

/**
 * Online payments only become spendable once the gateway has verified them.
 * A failed, pending or unknown attempt owns no money, so an online order in
 * any other state must never be confirmed, shipped or handed to a carrier.
 */
const ONLINE_PAYMENT_STATUSES = new Set([
  'ONLINE_PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
]);

export function isOnlinePaymentOrder(order: {
  paymentStatus?: string | null;
  payments?: Array<{ method: string }>;
}): boolean {
  return (
    (order.payments ?? []).some((payment) => payment.method !== 'COD') ||
    ONLINE_PAYMENT_STATUSES.has(order.paymentStatus ?? '')
  );
}

export function assertOnlinePaymentReceived(order: {
  paymentStatus?: string | null;
  payments?: Array<{ method: string }>;
}): void {
  if (isOnlinePaymentOrder(order) && order.paymentStatus !== 'PAID') {
    throw new BadRequestException(
      'ONLINE_PAYMENT_NOT_PAID: the online payment for this order has not been received',
    );
  }
}
