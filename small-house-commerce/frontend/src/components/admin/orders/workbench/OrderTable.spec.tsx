import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { OrderTable } from "./OrderTable";
import type { WorkbenchColumn } from "./columns";
import type { AdminOrderListRow } from "@/lib/admin-api";

vi.mock("@/lib/admin-i18n", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-i18n")>(
    "@/lib/admin-i18n",
  );
  return {
    ...actual,
    useAdminI18n: () => ({ t: (key: string) => key, lang: "en" }),
  };
});

const noColumn: WorkbenchColumn = {
  key: "no",
  labelKey: "orders_col_no",
  width: 132,
};

const statusColumn: WorkbenchColumn = {
  key: "status",
  labelKey: "orders_col_status",
  width: 168,
};

function row(overrides: Partial<AdminOrderListRow> = {}): AdminOrderListRow {
  return {
    id: "order-1",
    orderNumber: "PH100030",
    customerId: "cust-1",
    orderStatus: "NEW",
    confirmationStatus: "UNCONFIRMED",
    paymentStatus: "COD_PENDING",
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
    paymentMethod: "COD",
    paymentChannel: null,
    paymentAttemptStatus: null,
    verification: {
      assigned: false,
      done: 0,
      total: 0,
      pending: 0,
      problem: 0,
      priority: null,
      nextFollowUpAt: null,
      assigneeId: null,
    } as never,
    ...overrides,
  } as AdminOrderListRow;
}

function renderTable(rows: AdminOrderListRow[]) {
  return render(
    <OrderTable
      rows={rows}
      columns={[noColumn, statusColumn]}
      widths={{ no: 132, status: 168 }}
      onWidthChange={vi.fn()}
      onResetWidth={vi.fn()}
      expanded={new Set()}
      onToggleExpand={vi.fn()}
      staffName={() => null}
      onOpenDrawer={vi.fn()}
      onOpenVerify={vi.fn()}
      onOpenHistory={vi.fn()}
      onOpenCustomer={vi.fn()}
      onOpenMenu={vi.fn()}
      primaryAction={() => ({ label: "open", tone: "primary" })}
      selection={{
        ids: new Set(),
        onToggle: vi.fn(),
        onSelectPage: vi.fn(),
      }}
    />,
  );
}

describe("OrderTable row borders", () => {
  it.each(["NEW", "CONFIRMED", "CANCELLED"])(
    "keeps the neutral row divider for %s instead of coloring cell borders",
    (status) => {
      const { container } = renderTable([
        row({ orderStatus: status as AdminOrderListRow["orderStatus"] }),
      ]);
      const tr = container.querySelector("tbody tr") as HTMLTableRowElement;
      expect(tr.className).toContain("border-b");
      expect(tr.className).toContain("border-border");
      const cells = Array.from(tr.querySelectorAll("td"));
      expect(cells.length).toBeGreaterThan(1);
      for (const cell of cells) {
        expect(cell.className).not.toMatch(
          /border-b-(admin-(success|warning|error)|border)/,
        );
      }
    },
  );
});

describe("OrderTable payment status marks", () => {
  it("marks an unpaid GCash order as unpaid in the order number cell", () => {
    renderTable([
      row({
        orderNumber: "PH100091",
        paymentMethod: "SUNRATE",
        paymentChannel: "gcash",
        paymentStatus: "ONLINE_PENDING",
      }),
    ]);
    const badge = screen.getByTestId("order-payment-status");
    expect(badge).toHaveAttribute("data-payment-status", "ONLINE_PENDING");
    expect(badge).toHaveTextContent("GCash · orders_payment_status_ONLINE_PENDING");
    expect(badge.className).toContain("admin-warning");
  });

  it("marks a paid GCash order as paid", () => {
    renderTable([
      row({
        paymentMethod: "SUNRATE",
        paymentChannel: "gcash",
        paymentStatus: "PAID",
      }),
    ]);
    const badge = screen.getByTestId("order-payment-status");
    expect(badge).toHaveTextContent("GCash · orders_payment_status_PAID");
    expect(badge.className).toContain("admin-success");
  });

  it("marks a failed GCash payment in red", () => {
    renderTable([
      row({
        paymentMethod: "SUNRATE",
        paymentChannel: "gcash",
        paymentStatus: "FAILED",
      }),
    ]);
    const badge = screen.getByTestId("order-payment-status");
    expect(badge).toHaveTextContent("GCash · orders_payment_status_FAILED");
    expect(badge.className).toContain("admin-error");
  });

  it("marks a COD order as COD, not as an online payment", () => {
    renderTable([
      row({
        paymentMethod: "COD",
        paymentChannel: null,
        paymentStatus: "COD_PENDING",
      }),
    ]);
    const badge = screen.getByTestId("order-payment-status");
    expect(badge).toHaveTextContent("COD · orders_payment_status_COD_PENDING");
    expect(badge.className).toContain("admin-neutral");
  });
});

describe("OrderTable J&T service-area annotation", () => {
  it("marks an out-of-area order in the status cell", () => {
    renderTable([row({ jtServiceArea: "OUT_OF_AREA" })]);
    expect(screen.getByTestId("order-out-of-service-area")).toHaveTextContent(
      "orders_jt_out_of_area",
    );
  });

  it("does not annotate orders inside the service area", () => {
    renderTable([row({ jtServiceArea: "IN_AREA" })]);
    expect(screen.queryByTestId("order-out-of-service-area")).toBeNull();
  });
});
