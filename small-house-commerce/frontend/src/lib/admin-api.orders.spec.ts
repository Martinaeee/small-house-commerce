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

describe("adminApi J&T cost", () => {
  it("queues an order-level recheck and returns only the minimal receipt", async () => {
    const receipt = { estimateId: "e1", phase: "MANUAL_RECHECK", status: "PENDING", queuedAt: "2026-12-01T00:00:00Z" };
    authMock.fetch.mockResolvedValueOnce(receipt);
    expect(await adminApi.recheckShippingCost("order/1")).toEqual(receipt);
    expect(authMock.fetch).toHaveBeenCalledWith("/api/v1/admin/orders/order%2F1/shipping-cost/recheck", { method: "POST" });
  });

  it("accepts a completed or cooldown recheck receipt without assuming a pending phase", async () => {
    const receipt = { estimateId: null, phase: null, status: null, queuedAt: null };
    authMock.fetch.mockResolvedValueOnce(receipt);
    expect(await adminApi.recheckShippingCost("order/1")).toEqual(receipt);
  });

  it("preserves trace health alongside the nested cost health", async () => {
    const health = {
      enabled: true, pausedUntil: null, lastSuccessAt: null, lastError: null,
      counts: { due: 3, unknownScans: 1 },
      cost: { enabled: false, pausedUntil: null, lastSuccessAt: null, lastError: "unconfigured", counts: { pending: 2, unconfigured: 1, unmapped: 4, unavailable: 5 } },
    };
    authMock.fetch.mockResolvedValueOnce(health);
    expect(await adminApi.getJtCargoHealth()).toEqual(health);
  });

  it("lists profiles and updates by warehouse id with a strict non-secret allowlist", async () => {
    await adminApi.getJtWarehouseProfiles();
    expect(authMock.fetch).toHaveBeenLastCalledWith("/api/v1/admin/jt-cargo/warehouse-profiles");
    const body = { status: "ACTIVE" as const, currency: "PHP" as const, paymentType: 1, expressType: "GMA", deliveryType: "DOOR", goodsType: "HOME", sendProvince: "BULACAN", sendCity: "Guiguinto", sendArea: "Tabang" };
    await adminApi.updateJtWarehouseProfile("wh/1", {
      ...body, id: "profile-1", warehouseId: "wrong", warehouseName: "Bulacan", createdAt: "now", updatedAt: "now",
      credentialKey: "secret", apiAccount: "secret", privateKey: "secret", customerCode: "secret", passwordCipher: "secret", unknown: "reject",
    } as typeof body);
    expect(authMock.fetch).toHaveBeenLastCalledWith("/api/v1/admin/jt-cargo/warehouse-profiles/wh%2F1", { method: "PUT", body: JSON.stringify(body) });
  });

  it("creates and edits mappings without sending derived keys or metadata", async () => {
    await adminApi.getJtAddressMappings();
    expect(authMock.fetch).toHaveBeenLastCalledWith("/api/v1/admin/jt-cargo/address-mappings");
    const body = { psgcProvince: "Metro Manila", psgcCity: "Quezon City", psgcBarangay: "Kamuning", jtProvince: "METRO-MANILA", jtCity: "QUEZON", jtArea: "KAMUNING", status: "MANUAL_VERIFIED" as const };
    await adminApi.saveJtAddressMapping({ ...body, psgcKey: "derived", id: "m1", verifiedAt: "now", unknown: "reject" } as typeof body);
    expect(authMock.fetch).toHaveBeenLastCalledWith("/api/v1/admin/jt-cargo/address-mappings", { method: "POST", body: JSON.stringify(body) });
    await adminApi.saveJtAddressMapping(body, "mapping/1");
    expect(authMock.fetch).toHaveBeenLastCalledWith("/api/v1/admin/jt-cargo/address-mappings/mapping%2F1", { method: "PUT", body: JSON.stringify(body) });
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

  it("fetches a Cargo shipment label through the shipment label endpoint", async () => {
    authMock.fetch.mockResolvedValueOnce({
      billCode: "200005137575",
      label: null,
      pdfBase64: "JVBERi0=",
    });

    const label = await adminApi.getJtShipmentLabel("ship/1");

    expect(authMock.fetch).toHaveBeenCalledWith(
      "/api/v1/admin/jt-cargo/shipments/ship%2F1/label",
      { method: "POST" },
    );
    expect(label.billCode).toBe("200005137575");
  });

  it("queries J&T Cargo orders by keyword or date range", async () => {
    authMock.fetch.mockResolvedValueOnce({ mode: "search", rows: [] });
    await adminApi.queryJtCargoOrders({ query: "PH100025-1", page: 1 });
    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/jt-cargo/orders?query=PH100025-1&page=1",
    );

    authMock.fetch.mockResolvedValueOnce({ mode: "range", rows: [] });
    await adminApi.queryJtCargoOrders({
      startDate: "2026-12-24",
      endDate: "2026-12-25",
      page: 2,
      pageSize: 20,
    });
    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/jt-cargo/orders?startDate=2026-12-24&endDate=2026-12-25&page=2&pageSize=20",
    );
  });

  it("loads a Cargo waybill trace", async () => {
    authMock.fetch.mockResolvedValueOnce({
      billCode: "200005071099",
      events: [],
    });
    await adminApi.getJtCargoTrace("200005071099");

    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/jt-cargo/orders/trace?billCode=200005071099",
    );
  });

  it("loads the COD weekly report preview and history and can send the report", async () => {
    authMock.fetch.mockResolvedValueOnce({ orderCount: 0 });
    await adminApi.getCodWeeklyReportPreview();
    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/cod-weekly-report/preview",
    );

    authMock.fetch.mockResolvedValueOnce({ sent: true });
    await adminApi.sendCodWeeklyReport();
    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/cod-weekly-report/send",
      { method: "POST" },
    );

    authMock.fetch.mockResolvedValueOnce([]);
    await adminApi.getCodWeeklyReportHistory();
    expect(authMock.fetch).toHaveBeenLastCalledWith(
      "/api/v1/admin/cod-weekly-report/history",
    );
  });

  it("records COD status with a PATCH body", async () => {
    authMock.fetch.mockResolvedValueOnce({ id: "order-1", paymentStatus: "COLLECTED" });

    await adminApi.updateCodStatus("order/1", {
      status: "COLLECTED",
      reference: "REF-1",
      note: "Rider remitted",
    });

    expect(authMock.fetch).toHaveBeenCalledWith(
      "/api/v1/admin/orders/order%2F1/cod-status",
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "COLLECTED",
          reference: "REF-1",
          note: "Rider remitted",
        }),
      },
    );
  });
});
