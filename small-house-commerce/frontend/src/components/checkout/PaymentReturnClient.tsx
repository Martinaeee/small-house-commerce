"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, ButtonLink } from "@/components/ui/Button";
import { PurchaseTracking } from "@/components/tracking/PurchaseTracking";
import { useCart } from "@/components/cart/CartContext";
import { api, type PaymentStatusResponse } from "@/lib/api";
import { purchaseEvent, storePurchasePayload } from "@/lib/commerce-events";
import { clearPaymentSession, readPaymentSession } from "@/lib/paymentSession";
import { SunrateMount } from "./SunrateMount";

/** The first retry waits a second; the backoff grows to five seconds. */
const FIRST_POLL_MS = 1_000;
const MAX_POLL_MS = 5_000;
/** After a minute the page stops asking and points at self-service. */
const POLL_DEADLINE_MS = 60_000;
/**
 * A QR payment is scanned in the GCash app while the shopper switches apps;
 * the gateway keeps the order open for about ten minutes, so the page keeps
 * checking for that long instead of stopping at one minute.
 *
 * The gateway's "order is closed" failure notification arrives 10m35s-10m58s
 * after the order is created (production 2026-12-30: PH100098-PH100101), so
 * the deadline leaves room for it and the page can show the retry state.
 */
const QR_POLL_DEADLINE_MS = 12 * 60_000;

/**
 * In-app browsers (Facebook, Instagram, TikTok, etc.) do not follow GCash's
 * Universal Link / App Link, so the intermediate page would land in the App
 * Store / Play Store there. They keep the gcash:// deep link and the QR.
 */
const IN_APP_BROWSER_PATTERN =
  /FBAN|FBAV|FB_IAB|Instagram|Messenger|TikTok|Line\/|WhatsApp|MicroMessenger|; wv\)|WebView/i;

const isInAppBrowser = (userAgent: string | undefined): boolean =>
  IN_APP_BROWSER_PATTERN.test(userAgent ?? "");

/** The GCash host that owns the intermediate page (Universal Link / App Link). */
const GCASH_APP_URL_PREFIX =
  "https://payments.gcash.com/gcash-ac-cashier-intermediate-web/";

type ViewState = "LOADING" | "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "MISSING";

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { status?: number }).status === 404;

/**
 * The page the shopper comes back to after paying — or the page that waits
 * while the payment is still on its way.
 *
 * It asks the server what happened to the order (the capability cookie names
 * it) and never decides anything on its own: only a verified PAID counts as
 * paid, and only a verified PAID fires the Purchase event.
 */
export function PaymentReturnClient({ orderNumber }: { orderNumber: string }) {
  // The checkout hands over the QR handle with the order, so the QR page is
  // the very first thing drawn here. The poll below still asks the server on
  // mount and takes over as soon as its answer arrives (PAID, FAILED, …).
  const [seed] = useState(() => {
    const session = readPaymentSession();
    return session &&
      session.orderNumber === orderNumber &&
      session.qrImageUrl
      ? session
      : null;
  });
  const [view, setView] = useState<ViewState>(seed ? "PENDING" : "LOADING");
  const [status, setStatus] = useState<PaymentStatusResponse | null>(() =>
    seed?.qrImageUrl
      ? {
          orderNumber,
          paymentStatus: "ONLINE_PENDING",
          attemptStatus: "PENDING",
          env: seed.env ?? null,
          qrImageUrl: seed.qrImageUrl,
          ...(seed.gcashAppUrl ? { gcashAppUrl: seed.gcashAppUrl } : {}),
          amount: seed.amount ?? 0,
          currency: "PHP",
        }
      : null,
  );
  const [timedOut, setTimedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [paySession, setPaySession] = useState<string | null>(null);
  // Bumped when a retry opens a new attempt: the poll loop that stopped at
  // FAILED has to start asking again.
  const [pollEpoch, setPollEpoch] = useState(0);
  const firedRef = useRef(false);
  const { cart, removeItems } = useCart();

  useEffect(() => {
    let alive = true;
    let timer: number | null = null;
    let delay = FIRST_POLL_MS;
    const startedAt = Date.now();

    const poll = async () => {
      try {
        const answer = await api.getPaymentStatus(orderNumber);
        if (!alive) return;
        setStatus(answer);
        setError(null);
        if (answer.paymentStatus === "PAID") {
          setView("PAID");
          return;
        }
        if (answer.paymentStatus === "FAILED") {
          setView("FAILED");
          return;
        }
        if (answer.paymentStatus === "CANCELLED") {
          setView("CANCELLED");
          return;
        }
        setView("PENDING");
        const deadline = answer.qrImageUrl ? QR_POLL_DEADLINE_MS : POLL_DEADLINE_MS;
        if (Date.now() - startedAt >= deadline) {
          setTimedOut(true);
          return;
        }
        timer = window.setTimeout(poll, delay);
        delay = Math.min(delay * 2, MAX_POLL_MS);
      } catch (thrown) {
        if (!alive) return;
        if (isNotFound(thrown)) {
          // No capability, no order, no answer — the same for all three.
          setView("MISSING");
          return;
        }
        setError("We could not check your payment yet. Please try again in a moment.");
        if (Date.now() - startedAt >= POLL_DEADLINE_MS) {
          setTimedOut(true);
          return;
        }
        timer = window.setTimeout(poll, delay);
        delay = Math.min(delay * 2, MAX_POLL_MS);
      }
    };

    void poll();
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [orderNumber, pollEpoch]);

  // The card session travels from the checkout in memory only. A reload
  // loses it, and the page then waits for the status instead of mounting a
  // form the shopper cannot complete.
  useEffect(() => {
    let alive = true;
    void (async () => {
      // The await keeps the setState out of the effect's synchronous body
      // (react-hooks/set-state-in-effect; the codebase's convention).
      await Promise.resolve();
      if (!alive) return;
      const session = readPaymentSession();
      if (!session || session.orderNumber !== orderNumber) return;
      if (session.paySession) setPaySession(session.paySession);
    })();
    return () => {
      alive = false;
    };
  }, [orderNumber]);

  // Only the first PAID answer fires the Purchase event and clears the cart.
  useEffect(() => {
    if (view !== "PAID" || !status || firedRef.current) return;
    firedRef.current = true;
    if (status.value !== undefined && status.items !== undefined) {
      storePurchasePayload(
        purchaseEvent({
          orderId: orderNumber,
          items: status.items,
          value: status.value,
        }),
        status.metaConsent === true,
      );
    }
    const ordered = new Set((status.items ?? []).map((item) => item.skuId));
    const lines = (cart?.items ?? []).filter((item) => ordered.has(item.skuId));
    if (lines.length > 0) {
      void removeItems(lines.map((item) => item.itemId));
    }
  }, [view, status, orderNumber, cart, removeItems]);

  const retry = useCallback(async () => {
    setRetrying(true);
    setError(null);
    try {
      const result = await api.retryPayment();
      if (result.payment.payUrl) {
        window.location.assign(result.payment.payUrl);
        return;
      }
      if (result.payment.paySession) {
        clearPaymentSession();
        setPaySession(result.payment.paySession);
        setView("PENDING");
      }
      // A new attempt is open: restart the status poll so this page notices
      // the payment without a manual reload.
      setPollEpoch((value) => value + 1);
    } catch (thrown) {
      const status_ = (thrown as { status?: number }).status;
      if (status_ === 409) {
        setError("This payment is still being processed. Please wait a moment.");
      } else if (status_ === 404) {
        setView("MISSING");
      } else {
        setError("We could not start the payment again. Please try again.");
      }
    } finally {
      setRetrying(false);
    }
  }, []);

  if (view === "MISSING") {
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-ink">
          We couldn&apos;t find that payment
        </h1>
        <p className="text-ink-secondary">
          Open your order with the number and mobile you used at checkout.
        </p>
        <ButtonLink href="/track-order" variant="secondary" className="w-full">
          Track your order
        </ButtonLink>
        <Link href="/" className="text-sm text-cta hover:underline">
          Back to home
        </Link>
      </div>
    );
  }

  if (view === "PAID") {
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <PurchaseTracking orderNumber={orderNumber} />
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-light/50 text-3xl text-cta">
          ✓
        </span>
        <h1 className="text-2xl font-semibold text-ink">Payment received</h1>
        <p className="text-ink-secondary">
          We&apos;ve received your payment. Your order is on its way.
        </p>
        <div className="w-full rounded-lg border border-border bg-card p-6 text-left">
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-secondary">Order Number</dt>
              <dd className="font-semibold text-ink">{orderNumber}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-secondary">Amount</dt>
              <dd className="font-semibold text-ink">
                {status?.currency === "PHP" ? "₱" : ""}
                {status?.amount?.toFixed(2) ?? ""}
              </dd>
            </div>
          </dl>
        </div>
        <ButtonLink href="/track-order" variant="secondary" className="w-full">
          Track your order
        </ButtonLink>
      </div>
    );
  }

  if (view === "FAILED") {
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-ink">Payment didn&apos;t go through</h1>
        <p className="text-ink-secondary">
          Your order {orderNumber} is still here. You can try the payment again.
        </p>
        {error !== null && (
          <p role="alert" data-testid="payment-retry-error" className="text-sm text-sale">
            {error}
          </p>
        )}
        <Button
          onClick={() => void retry()}
          disabled={retrying}
          className="w-full"
          data-testid="payment-retry"
        >
          {retrying ? "Starting…" : "Retry payment"}
        </Button>
        <ButtonLink href="/track-order" variant="secondary" className="w-full">
          Track your order
        </ButtonLink>
      </div>
    );
  }

  if (view === "CANCELLED") {
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-ink">This order was cancelled</h1>
        <p className="text-ink-secondary">
          The order {orderNumber} was cancelled, so no payment is due.
        </p>
        <ButtonLink href="/track-order" variant="secondary" className="w-full">
          Track your order
        </ButtonLink>
      </div>
    );
  }

  // QR payment: the GCash-style page replaces the GCash H5 redirect (whose
  // intermediate page sends normal mobile browsers to the App Store / Play
  // Store). The shopper can open GCash directly or screenshot the QR and
  // upload it from the gallery in GCash.
  if (status?.qrImageUrl) {
    // The gateway's image_url is an HTML page, so the backend serves the
    // actual image bytes through the capability-protected proxy.
    const qrImageSrc = `/api/v1/payments/qr-image?orderNumber=${encodeURIComponent(orderNumber)}`;
    const inAppBrowser =
      typeof navigator !== "undefined" && isInAppBrowser(navigator.userAgent);
    const openGcashHref =
      !inAppBrowser &&
      typeof status.gcashAppUrl === "string" &&
      status.gcashAppUrl.startsWith(GCASH_APP_URL_PREFIX)
        ? status.gcashAppUrl
        : "gcash://";
    const opensGcashPayment = openGcashHref !== "gcash://";
    return (
      <div className="-mt-6 bg-[#f1f3f6] pb-12" data-testid="gcash-qr-page">
        <div className="bg-[#0b6ff2] px-4 py-5 text-center">
          <span className="inline-flex items-center gap-2 text-[26px] font-bold tracking-[-0.02em] text-white">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border-[3px] border-white text-[13px] font-extrabold"
            >
              G
            </span>
            GCash
          </span>
        </div>
        <div className="mx-auto mt-4 w-full max-w-[420px] px-4">
          <div
            data-testid="payment-qr-card"
            className="rounded-2xl bg-white px-5 py-7 text-center shadow-[0_8px_28px_rgba(15,23,42,0.10)]"
          >
            <h1 className="text-[19px] font-semibold leading-7 text-[#14213d]">
              Securely complete the payment with your GCash app
            </h1>
            <a
              href={openGcashHref}
              data-testid="payment-open-gcash"
              className="mt-5 inline-flex h-[52px] w-full items-center justify-center rounded-full bg-[#0b6ff2] text-[18px] font-semibold text-white transition hover:bg-[#095fd4]"
            >
              Open in GCash
            </a>
            <p className="mt-5 text-[15px] leading-6 text-[#3c4658]">
              or Log in to GCash and scan this QR with the QR Scanner.
            </p>
            {/* The QR image is hosted by the gateway's official QR host. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrImageSrc}
              alt="GCash payment QR code"
              data-testid="payment-qr"
              width={220}
              height={220}
              className="mx-auto mt-4 h-[220px] w-[220px]"
            />
            {opensGcashPayment ? (
              <p className="mt-4 text-sm leading-6 text-[#3c4658]">
                <span className="font-semibold text-[#14213d]">Tap Open in GCash</span> to pay
                for this order directly in the GCash app. If the app doesn&apos;t open, scan
                the QR below or screenshot it and upload it in GCash&apos;s QR Scanner.
              </p>
            ) : (
              <p className="mt-4 text-sm leading-6 text-[#3c4658]">
                <span className="font-semibold text-[#14213d]">On this phone:</span> screenshot
                this QR first, tap{" "}
                <span className="font-semibold text-[#14213d]">Open in GCash</span>, then in
                GCash tap <span className="font-semibold text-[#14213d]">Scan QR</span> → upload
                the screenshot from your gallery.
              </p>
            )}
            <p className="mt-2 text-xs leading-5 text-ink-muted">
              On another phone: scan the QR with GCash&apos;s QR Scanner. Keep this page
              open — we&apos;ll confirm your payment automatically.
            </p>
            {timedOut && (
              <p
                role="status"
                data-testid="payment-qr-expired"
                className="mt-3 text-sm leading-6 text-sale"
              >
                This QR code has expired. Please check your order status or contact us before
                paying again.
              </p>
            )}
          </div>
          <p className="mt-4 text-center text-xs text-ink-secondary">
            Order {orderNumber}
            {status.amount !== undefined ? ` · ₱${status.amount.toFixed(2)}` : ""}
          </p>
          {error !== null && (
            <p
              role="status"
              data-testid="payment-status-error"
              className="mt-2 text-center text-sm text-sale"
            >
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  // Pending: the card form (when there is one) and the waiting copy.
  return (
    <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold text-ink">
        {timedOut ? "We&apos;re still waiting for your payment" : "Checking your payment…"}
      </h1>
      <p className="text-ink-secondary">
        {timedOut
          ? "This can take a few minutes. Your order is saved — you can also track it below."
          : "Please keep this page open. Do not pay twice for the same order."}
      </p>
      {error !== null && (
        <p role="status" data-testid="payment-status-error" className="text-sm text-sale">
          {error}
        </p>
      )}
      {paySession !== null && status !== null ? (
        // The environment comes from the server. Without it the card form is
        // never mounted — a production payment must not run against the test
        // gateway, and the form reports that it is unavailable.
        <SunrateMount
          paySession={paySession}
          env={status.env ?? ""}
          onError={(message) => setError(message)}
        />
      ) : null}
      <ButtonLink href="/track-order" variant="secondary" className="w-full">
        Track your order
      </ButtonLink>
    </div>
  );
}
