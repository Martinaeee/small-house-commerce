import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrderDrawer } from "./OrderDrawer";
import type { AdminOrderDetail, AdminOrderListRow } from "@/lib/admin-api";

/**
 * The drawer's payment block: how the order is paid, the gateway trail for
 * an online order, and the operator's on-demand query.
 */

const apiMock = vi.hoisted(() => ({
  handoverSummary: vi.fn(),
  getOrder: vi.fn(),
  queryOrderPayment: vi.fn(),
  refreshJtTrace: vi.fn(),
}));
vi.mock("@/lib/admin-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-api")>(
    "@/lib/admin-api",
  );
  return { ...actual, adminApi: { ...actual.adminApi, ...apiMock } };
});

vi.mock("@/lib/admin-i18n", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-i18n")>(
    "@/lib/admin-i18n",
  );
  return {
    ...actual,
    useAdminI18n: () => ({ t: (key: string) => key, lang: "en" }),
  };
});

vi.mock("../HistoryPanels", () => ({ CustomerHistoryBlock: () => null }));
vi.mock("./useCustomerHistory", () => ({
  useCustomerHistory: () => ({ data: null, loading: false, error: null, reload: vi.fn() }),
}));

function row(overrides: Partial<AdminOrderListRow> = {}): AdminOrderListRow {
  return {
    id: "order-1",
    orderNumber: "PH100030",
    customerId: "cust-1",
    orderStatus: "NEW",
    confirmationStatus: "UNCONFIRMED",
    paymentStatus: "ONLINE_PENDING",
    currency: "PHP",
    subtotal: "199.00",
    discountTotal: "0.00",
    shippingTotal: "0.00",
    grandTotal: "199.00",
    optimizerId: null,
    optimizerAidSnapshot: null,
    optimizerNameSnapshot: null,
    customerClassification: "NEW",
    confirmedBy: null,
    confirmedAt: null,
    confirmationNote: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    preferredDeliveryDate: null,
    customerNote: null,
    handoverCompletedAt: null,
    customer: { id: "cust-1", name: "Jane", normalizedPhone: "639171234567" } as never,
    adid: null,
    placement: null,
    deviceType: null,
    adId: null,
    campaignId: null,
    attributionDetail: null,
    items: [],
    assignedTo: null,
    riskFlags: [],
    shippingAddress: null,
    paymentMethod: "SUNRATE",
    paymentChannel: "gcash",
    paymentAttemptStatus: "PENDING",
    verification: { total: 0, done: 0, pending: 0, problem: 0, priority: null, nextFollowUpAt: null, assigneeId: null } as never,
    ...overrides,
  };
}

function detail(overrides: Partial<AdminOrderDetail> = {}): AdminOrderDetail {
  return {
    ...(row() as unknown as AdminOrderDetail),
    items: [],
    shippingAddress: null,
    payments: [],
    sunrateAttempts: [
      {
        id: "attempt-1",
        channel: "gcash",
        env: "production",
        merchantOrderNum: "AT20261120100000001234",
        amount: "199.00",
        currency: "PHP",
        transId: "trans-42",
        cardBrand: "visa",
        cardLast4: "4242",
        status: "PENDING",
        lastQueryAt: null,
        createdAt: new Date().toISOString(),
      },
    ],
    ...overrides,
  } as unknown as AdminOrderDetail;
}

function renderDrawer(
  orderRow = row(),
  onChanged = vi.fn(),
  canShip = false,
) {
  return render(
    <OrderDrawer
      row={orderRow}
      onClose={vi.fn()}
      staff={[]}
      onOpenHistory={vi.fn()}
      onOpenCustomer={vi.fn()}
      onAssign={vi.fn()}
      onConfirm={vi.fn()}
      canConfirm={false}
      confirmBlockedReason={null}
      canHandover={false}
      canShip={canShip}
      onOpenHandover={vi.fn()}
      onOpenShip={vi.fn()}
      onOpenSign={vi.fn()}
      onChanged={onChanged}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.handoverSummary.mockResolvedValue({
    handedOver: [],
    outstanding: [],
    rejected: 0,
    withdrawn: 0,
    complete: false,
    events: [],
  });
  apiMock.getOrder.mockResolvedValue(detail());
  apiMock.refreshJtTrace.mockResolvedValue({
    shipmentId: "ship-1",
    refreshedAt: new Date().toISOString(),
    trackingNumber: "JT-1",
  });
});

describe("OrderDrawer payment block", () => {
  it("shows the online channel and the gateway trail, never a full card number", async () => {
    renderDrawer();

    expect(await screen.findByText("GCash")).toBeInTheDocument();
    expect(screen.getByText(/AT20261120100000001234/)).toBeInTheDocument();
    expect(screen.getByText(/trans-42/)).toBeInTheDocument();
    expect(screen.getByText(/visa ···· 4242/)).toBeInTheDocument();
  });

  it("flags an online payment that has been waiting over 30 minutes", async () => {
    renderDrawer(
      row({ createdAt: new Date(Date.now() - 31 * 60 * 1000).toISOString() }),
    );

    expect(await screen.findByTestId("payment-awaiting-badge")).toBeInTheDocument();
  });

  it("queries the gateway on demand and shows the refreshed state", async () => {
    apiMock.queryOrderPayment.mockResolvedValue({
      orderNumber: "PH100030",
      paymentStatus: "PAID",
      attemptStatus: "SUCCEEDED",
      lastQueryAt: new Date().toISOString(),
    });
    const onChanged = vi.fn();
    renderDrawer(row(), onChanged);

    await userEvent.setup().click(await screen.findByTestId("payment-query"));

    await waitFor(() =>
      expect(apiMock.queryOrderPayment).toHaveBeenCalledWith("PH100030"),
    );
    expect(await screen.findByTestId("payment-query-result")).toHaveTextContent(
      /PAID/,
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the refusal when the gateway query is rejected", async () => {
    apiMock.queryOrderPayment.mockRejectedValue(new Error("PAYMENT_QUERY_FAILED"));
    renderDrawer();

    await userEvent.setup().click(await screen.findByTestId("payment-query"));

    expect(await screen.findByTestId("payment-query-result")).toHaveTextContent(
      "PAYMENT_QUERY_FAILED",
    );
  });

  it("reads a cash order as COD", async () => {
    renderDrawer(row({ paymentStatus: "COD_PENDING", paymentMethod: "COD", paymentChannel: null }));

    expect(await screen.findByText("COD")).toBeInTheDocument();
  });
});

describe("OrderDrawer overview", () => {
  it("shows the customer's order note inside the overview facts", async () => {
    apiMock.getOrder.mockResolvedValue(
      detail({ customerNote: "Leave at the blue gate" }),
    );
    renderDrawer(row({ customerNote: "Leave at the blue gate" }));

    const note = await screen.findByTestId("order-overview-note");
    expect(note).toHaveTextContent("Leave at the blue gate");
    expect(note.previousElementSibling).toHaveTextContent("orders_col_note");
    expect(screen.getAllByTestId("order-overview-note")).toHaveLength(1);
  });

  it("renders a dash in the overview when the order has no note", async () => {
    renderDrawer(row({ customerNote: null }));

    expect(await screen.findByTestId("order-overview-note")).toHaveTextContent("—");
  });
});

describe("OrderDrawer J&T trace", () => {
  const jtShipment = {
    id: "ship-1",
    carrier: "J&T Cargo",
    trackingNumber: "JT-1",
    status: "SHIPPING",
    shippingCost: null,
    shippedAt: new Date().toISOString(),
    signedAt: null,
    createdAt: new Date().toISOString(),
    items: [],
    trackingProvider: "JT_CARGO",
    trackingCheckedAt: null,
    events: [
      {
        id: "ev-1",
        shipmentId: "ship-1",
        carrier: "SHIPDOC",
        source: "JT_CARGO",
        externalEventId: null,
        externalStatus: "Scan",
        normalizedStatus: "UNKNOWN",
        description: "Arrived at hub",
        eventTime: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        province: null,
        city: null,
        rawPayloadReference: null,
        createdAt: new Date().toISOString(),
      },
    ],
  };

  beforeEach(() => {
    apiMock.getOrder.mockResolvedValue(detail({ shipments: [jtShipment] } as never));
  });

  it("hides the refresh button without the shipment-create permission", async () => {
    renderDrawer(row({ orderStatus: "CONFIRMED" }), vi.fn(), false);

    expect(await screen.findByText("Arrived at hub")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /orders_jt_refresh/ })).toBeNull();
  });

  it("refreshes the trace when the operator may create shipments", async () => {
    const onChanged = vi.fn();
    renderDrawer(row({ orderStatus: "CONFIRMED" }), onChanged, true);

    const button = await screen.findByRole("button", { name: /orders_jt_refresh/ });
    await userEvent.setup().click(button);

    await waitFor(() => expect(apiMock.refreshJtTrace).toHaveBeenCalledWith("ship-1"));
    expect(onChanged).toHaveBeenCalled();
  });
});
