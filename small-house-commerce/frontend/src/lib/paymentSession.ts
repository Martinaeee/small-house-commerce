/**
 * The payment handle the checkout hands to the payment return page, held in
 * memory only.
 *
 * It is a short-lived capability for one checkout: it must never reach
 * sessionStorage, localStorage, a cookie or the URL, and it dies with the
 * tab. The checkout page hands it to the payment return page, which is a
 * separate client navigation in the same JS context — the same pattern the
 * checkout draft uses for the fields that survive that step.
 */
export interface PaymentSession {
  /** The card SDK session; only present for card payments. */
  paySession?: string;
  /** The gateway environment the session belongs to; never guessed. */
  env: "test" | "production";
  orderNumber: string;
  /**
   * A QR payment's handle returned with the order. The payment page paints
   * the QR from these on its first frame instead of showing a checking screen
   * while it asks the status endpoint the same facts.
   */
  qrImageUrl?: string;
  gcashAppUrl?: string;
  /** The order total to show under the QR until the status answer confirms it. */
  amount?: number;
}

let session: PaymentSession | null = null;

export function storePaymentSession(value: PaymentSession): void {
  session = value;
}

export function readPaymentSession(): PaymentSession | null {
  return session;
}

export function clearPaymentSession(): void {
  session = null;
}
