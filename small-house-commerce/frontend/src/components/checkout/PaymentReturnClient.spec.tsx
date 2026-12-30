import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaymentReturnClient } from "./PaymentReturnClient";
import { clearPaymentSession, storePaymentSession } from "@/lib/paymentSession";

/**
 * The payment return page: it asks the server what happened to the order
 * and shows nothing but the server's answer. Only a verified PAID counts as
 * paid, and only that fires the Purchase event.
 */

const apiMock = vi.hoisted(() => ({
  getPaymentStatus: vi.fn(),
  retryPayment: vi.fn(),
}));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, api: { ...actual.api, ...apiMock } };
});

const useCartMock = vi.hoisted(() => vi.fn());
vi.mock("@/components/cart/CartContext", () => ({ useCart: useCartMock }));

vi.mock("next/script", async () => {
  const React = await import("react");
  function MockScript({ onLoad }: { onLoad?: () => void }) {
    React.useEffect(() => {
      onLoad?.();
    }, [onLoad]);
    return null;
  }
  return { default: MockScript };
});

const purchaseTrackingMock = vi.hoisted(() => ({ fired: [] as string[] }));
vi.mock("@/components/tracking/PurchaseTracking", () => ({
  PurchaseTracking: ({ orderNumber }: { orderNumber: string }) => {
    purchaseTrackingMock.fired.push(orderNumber);
    return <div data-testid="purchase-tracking" />;
  },
}));

const purchasePayloadMock = vi.hoisted(() => ({ stored: [] as unknown[] }));
vi.mock("@/lib/commerce-events", async () => {
  const actual = await vi.importActual<typeof import("@/lib/commerce-events")>(
    "@/lib/commerce-events",
  );
  return {
    ...actual,
    storePurchasePayload: (event: unknown, consent: boolean) => {
      purchasePayloadMock.stored.push({ event, consent });
      return true;
    },
  };
});

const STATUS = {
  orderNumber: "PH100030",
  paymentStatus: "ONLINE_PENDING",
  attemptStatus: "PENDING",
  env: "production",
  amount: 199,
  currency: "PHP",
};

beforeEach(() => {
  vi.clearAllMocks();
  clearPaymentSession();
  purchaseTrackingMock.fired = [];
  purchasePayloadMock.stored = [];
  useCartMock.mockReturnValue({
    cart: { items: [{ itemId: "item-1", skuId: "sku-1" }] },
    removeItems: vi.fn().mockResolvedValue(undefined),
  });
  apiMock.getPaymentStatus.mockResolvedValue(STATUS);
});

describe("PaymentReturnClient", () => {
  it("waits while the payment is still pending and fires no Purchase event", async () => {
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByText(/Checking your payment/i)).toBeInTheDocument();
    expect(screen.queryByTestId("purchase-tracking")).toBeNull();
    expect(purchasePayloadMock.stored).toHaveLength(0);
  });

  it("shows the GCash-style QR page while a QR payment is pending", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(
      await screen.findByText(/Securely complete the payment with your GCash app/i),
    ).toBeInTheDocument();
    const open = screen.getByTestId("payment-open-gcash");
    expect(open).toHaveTextContent("Open in GCash");
    expect(open).toHaveAttribute("href", "gcash://");
    expect(screen.getByTestId("payment-qr")).toHaveAttribute(
      "src",
      "/api/v1/payments/qr-image?orderNumber=PH100030",
    );
    expect(
      screen.getByText(/or Log in to GCash and scan this QR with the QR Scanner/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/upload the screenshot from your gallery/i)).toBeInTheDocument();
    expect(screen.queryByTestId("purchase-tracking")).toBeNull();
  });

  it("paints the QR page on the first frame from the payment handle returned with the order", async () => {
    const gcashAppUrl =
      "https://payments.gcash.com/gcash-ac-cashier-intermediate-web/h5.html?acCodeValue=28166604009zT19C7O9UkzUJav1jApJv3kSN&acFlag=true";
    storePaymentSession({
      orderNumber: "PH100030",
      env: "production",
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      gcashAppUrl,
      amount: 199,
    });
    // The status check the page starts on mount is still in flight: the
    // shopper must not see a "Checking your payment…" page in between.
    apiMock.getPaymentStatus.mockReturnValue(new Promise(() => {}));
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(screen.getByTestId("gcash-qr-page")).toBeInTheDocument();
    expect(screen.getByTestId("payment-qr")).toHaveAttribute(
      "src",
      "/api/v1/payments/qr-image?orderNumber=PH100030",
    );
    expect(screen.getByTestId("payment-open-gcash")).toHaveAttribute("href", gcashAppUrl);
    expect(screen.getByText(/Order PH100030 · ₱199\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/Checking your payment/i)).toBeNull();
  });

  it("still replaces the seeded QR page once the server answers PAID", async () => {
    storePaymentSession({
      orderNumber: "PH100030",
      env: "production",
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      amount: 199,
    });
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      paymentStatus: "PAID",
      attemptStatus: "SUCCEEDED",
      value: 199,
      items: [],
      metaConsent: false,
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByText(/Payment received/i)).toBeInTheDocument();
    expect(screen.queryByTestId("payment-qr")).toBeNull();
  });

  it("opens the order's GCash payment page from the Open in GCash button", async () => {
    const gcashAppUrl =
      "https://payments.gcash.com/gcash-ac-cashier-intermediate-web/h5.html?acCodeValue=28166604009zT19C7O9UkzUJav1jApJv3kSN&acFlag=true";
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      gcashAppUrl,
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    const open = await screen.findByTestId("payment-open-gcash");
    expect(open).toHaveAttribute("href", gcashAppUrl);
    expect(open).toHaveTextContent("Open in GCash");
    expect(
      screen.getByTestId("gcash-qr-page"),
    ).toHaveTextContent(/Tap Open in GCash to pay for this order directly in the GCash app/i);
  });

  it("keeps the gcash:// deep link inside an in-app browser", async () => {
    const userAgent = vi
      .spyOn(window.navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0.0.0",
      );
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      gcashAppUrl:
        "https://payments.gcash.com/gcash-ac-cashier-intermediate-web/h5.html?acCodeValue=28166604009zT19C7O9UkzUJav1jApJv3kSN&acFlag=true",
    });
    try {
      render(<PaymentReturnClient orderNumber="PH100030" />);

      const open = await screen.findByTestId("payment-open-gcash");
      expect(open).toHaveAttribute("href", "gcash://");
      expect(screen.getByText(/upload the screenshot from your gallery/i)).toBeInTheDocument();
    } finally {
      userAgent.mockRestore();
    }
  });

  it("ignores a GCash app link outside the GCash host", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      gcashAppUrl: "https://evil.example.com/gcash?acCodeValue=x",
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    const open = await screen.findByTestId("payment-open-gcash");
    expect(open).toHaveAttribute("href", "gcash://");
  });

  it("leaves the QR page for the retry page when the gateway closes an unpaid QR order", async () => {
    apiMock.getPaymentStatus
      .mockResolvedValueOnce({
        ...STATUS,
        qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      })
      .mockResolvedValue({ ...STATUS, paymentStatus: "FAILED" });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByTestId("payment-qr")).toBeInTheDocument();
    expect(
      await screen.findByTestId("payment-retry", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("payment-qr")).toBeNull();
  });

  it("keeps checking the QR payment past ten minutes for the gateway's close notice", async () => {
    // Production evidence 2026-12-30: Sunrate's "order is closed" failure
    // notification arrives 10m35s-10m58s after the order is created, so a
    // ten-minute poll deadline would stop just before the order turns FAILED.
    vi.useFakeTimers();
    try {
      apiMock.getPaymentStatus.mockResolvedValue({
        ...STATUS,
        qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
      });
      render(<PaymentReturnClient orderNumber="PH100030" />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60_000 + 30_000);
      });
      const callsAfterTenMinutes = apiMock.getPaymentStatus.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(apiMock.getPaymentStatus.mock.calls.length).toBeGreaterThan(callsAfterTenMinutes);
      expect(screen.getByTestId("payment-qr")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2 * 60_000);
      });
      expect(screen.getByTestId("payment-qr-expired")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides the QR code once the payment is verified", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      paymentStatus: "PAID",
      attemptStatus: "SUCCEEDED",
      value: 199,
      items: [],
      metaConsent: false,
      qrImageUrl: "https://qr.alipayplus.com/showQrImage?code=x",
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByText(/Payment received/i)).toBeInTheDocument();
    expect(screen.queryByTestId("payment-qr")).toBeNull();
  });

  it("shows the paid state and clears the cart once the server says paid", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      paymentStatus: "PAID",
      attemptStatus: "SUCCEEDED",
      paidAt: "2026-11-20T08:00:00.000Z",
      value: 199,
      items: [{ skuId: "sku-1", quantity: 1 }],
      metaConsent: true,
    });
    const { cart, removeItems } = useCartMock();
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByText(/Payment received/i)).toBeInTheDocument();
    expect(screen.getByTestId("purchase-tracking")).toBeInTheDocument();
    await waitFor(() => expect(removeItems).toHaveBeenCalledTimes(1));
    expect(removeItems).toHaveBeenCalledWith(["item-1"]);
    expect(cart.items).toHaveLength(1);
    // The Purchase payload carries the server's facts and the consent.
    expect(purchasePayloadMock.stored).toHaveLength(1);
    expect(purchasePayloadMock.stored[0]).toMatchObject({ consent: true });
  });

  it("answers a neutral page when the cookie names nothing", async () => {
    apiMock.getPaymentStatus.mockRejectedValue(
      Object.assign(new Error("Not Found"), { status: 404 }),
    );
    render(<PaymentReturnClient orderNumber="PH100030" />);

    expect(await screen.findByText(/couldn't find that payment/i)).toBeInTheDocument();
    expect(screen.queryByTestId("purchase-tracking")).toBeNull();
  });

  it("offers a retry for a failed payment and refuses while it is still pending", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      paymentStatus: "FAILED",
    });
    apiMock.retryPayment.mockRejectedValue(
      Object.assign(new Error("PAYMENT_STILL_PENDING"), { status: 409 }),
    );
    render(<PaymentReturnClient orderNumber="PH100030" />);

    const retry = await screen.findByTestId("payment-retry");
    await userEvent.setup().click(retry);

    await waitFor(() =>
      expect(screen.getByTestId("payment-retry-error")).toHaveTextContent(
        /still being processed/i,
      ),
    );
  });

  it("keeps checking after a failed payment is retried with a card session", async () => {
    apiMock.getPaymentStatus.mockResolvedValue({
      ...STATUS,
      paymentStatus: "FAILED",
    });
    apiMock.retryPayment.mockResolvedValue({
      orderNumber: "PH100030",
      payment: {
        attemptId: "attempt-2",
        channel: "card",
        env: "production",
        paySession: "ps_new",
      },
    });
    render(<PaymentReturnClient orderNumber="PH100030" />);

    const retry = await screen.findByTestId("payment-retry");
    const before = apiMock.getPaymentStatus.mock.calls.length;
    await userEvent.setup().click(retry);

    // The retry opened a new attempt: the page must ask the server again
    // instead of waiting on a poll loop that already stopped.
    await waitFor(() =>
      expect(apiMock.getPaymentStatus.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it("mounts the card form with the session and the environment the server named", async () => {
    storePaymentSession({
      paySession: "ps_secret",
      env: "production",
      orderNumber: "PH100030",
    });
    const init = vi.fn(() => ({ mount: vi.fn() }));
    (window as unknown as { SunrateCheckout?: unknown }).SunrateCheckout = { init };
    render(<PaymentReturnClient orderNumber="PH100030" />);

    await waitFor(() => expect(init).toHaveBeenCalled());
    expect(init).toHaveBeenCalledWith({
      paySession: "ps_secret",
      env: "production",
      paymentMethods: ["card"],
    });
  });

  it("never mounts the card form without an environment", async () => {
    storePaymentSession({
      paySession: "ps_secret",
      env: "production",
      orderNumber: "PH100030",
    });
    apiMock.getPaymentStatus.mockResolvedValue({ ...STATUS, env: null });
    const init = vi.fn(() => ({ mount: vi.fn() }));
    (window as unknown as { SunrateCheckout?: unknown }).SunrateCheckout = { init };
    render(<PaymentReturnClient orderNumber="PH100030" />);

    await waitFor(() => expect(apiMock.getPaymentStatus).toHaveBeenCalled());
    expect(init).not.toHaveBeenCalled();
    expect(await screen.findByTestId("sunrate-mount-error")).toBeInTheDocument();
  });
});
