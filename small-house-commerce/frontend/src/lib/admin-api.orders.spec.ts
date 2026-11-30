import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "./admin-api";

const authMock = vi.hoisted(() => ({
  fetch: vi.fn(),
  text: vi.fn(),
}));

vi.mock("./admin-auth", () => ({
  adminAuthedFetch: authMock.fetch,
  adminAuthedText: authMock.text,
}));

beforeEach(() => {
  vi.clearAllMocks();
  authMock.fetch.mockResolvedValue({ page: 1, pageSize: 20, total: 0, items: [] });
});

describe("adminApi.confirmOrder", () => {
  it("sends an explicit CONFIRM decision instead of an empty JSON body", async () => {
    await adminApi.confirmOrder("order-1");

    expect(authMock.fetch).toHaveBeenCalledWith(
      "/api/v1/admin/orders/order-1/confirm",
      { method: "POST", body: JSON.stringify({ decision: "CONFIRM" }) },
    );
  });
});

describe("adminApi.listOrders", () => {
  it("sends the payment status the dashboard's failed-payment card links with", async () => {
    await adminApi.listOrders({ paymentStatus: "FAILED", page: 1 });

    expect(authMock.fetch.mock.calls[0][0]).toBe(
      "/api/v1/admin/orders?paymentStatus=FAILED&page=1",
    );
  });

  it("keeps the period and the status set on the same request", async () => {
    await adminApi.listOrders({
      paymentStatus: "FAILED",
      status: "NEW,PENDING",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
    });

    const url = authMock.fetch.mock.calls[0][0] as string;
    expect(url).toContain("paymentStatus=FAILED");
    expect(url).toContain("status=NEW%2CPENDING");
    expect(url).toContain("dateFrom=2026-09-01");
    expect(url).toContain("dateTo=2026-09-30");
  });

  it("omits the filter when it was not asked for", async () => {
    await adminApi.listOrders({});

    expect(authMock.fetch.mock.calls[0][0]).toBe("/api/v1/admin/orders");
  });
});

describe("adminApi J&T trace", () => {
  it("refreshes a J&T trace through the admin endpoint", async () => {
    authMock.fetch.mockResolvedValueOnce({
      shipmentId: "shipment-1",
      refreshedAt: "2026-01-01T00:00:00Z",
      trackingNumber: "JT-TEST-1",
    });

    const result = await adminApi.refreshJtTrace("shipment-1");

    expect(authMock.fetch.mock.calls[0][0]).toContain(
      "/api/v1/admin/jt-cargo/shipments/shipment-1/refresh",
    );
    expect(authMock.fetch.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(result.trackingNumber).toBe("JT-TEST-1");
  });

  it("reads the J&T cargo health through the admin endpoint", async () => {
    authMock.fetch.mockResolvedValueOnce({
      enabled: true,
      pausedUntil: null,
      lastSuccessAt: null,
      lastError: null,
    });

    await adminApi.getJtCargoHealth();

    expect(authMock.fetch.mock.calls[0][0]).toBe("/api/v1/admin/jt-cargo/health");
  });

  it("sends the tracking provider when creating a shipment", async () => {
    authMock.fetch.mockResolvedValueOnce({
      shipmentId: "shipment-1",
      orderStatus: "SHIPPING",
      confirmationStatus: "CONFIRMED",
    });

    await adminApi.shipOrder("order-1", {
      carrier: "J&T Cargo",
      trackingNumber: "JT-TEST-1",
      trackingProvider: "JT_CARGO",
      items: [{ orderItemId: "line-1", quantity: 1 }],
    });

    const body = JSON.parse(
      (authMock.fetch.mock.calls[0][1] as { body: string }).body,
    );
    expect(body.trackingProvider).toBe("JT_CARGO");
  });
});
