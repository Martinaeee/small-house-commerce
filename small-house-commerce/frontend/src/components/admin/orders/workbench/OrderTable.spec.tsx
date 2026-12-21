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
      columns={[statusColumn]}
      widths={{ status: 168 }}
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

describe("OrderTable status row border", () => {
  it.each([
    ["NEW", "border-b-admin-warning"],
    ["CONFIRMED", "border-b-admin-success"],
    ["CANCELLED", "border-b-admin-error"],
  ])("colors every cell bottom border for %s", (status, borderClass) => {
    const { container } = renderTable([
      row({ orderStatus: status as AdminOrderListRow["orderStatus"] }),
    ]);
    const tr = container.querySelector("tbody tr") as HTMLTableRowElement;
    expect(tr.className).not.toMatch(/(^|\s)border-b(\s|$)/);
    const cells = Array.from(tr.querySelectorAll("td"));
    expect(cells.length).toBeGreaterThan(1);
    for (const cell of cells) {
      expect(cell.className).toContain("border-b");
      expect(cell.className).toContain(borderClass);
    }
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
