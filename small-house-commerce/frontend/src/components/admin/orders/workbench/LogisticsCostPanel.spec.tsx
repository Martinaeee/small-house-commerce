import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AdminCostEstimate, AdminCostSummary } from "@/lib/admin-api";
import { LogisticsCostPanel } from "./LogisticsCostPanel";

const estimate: AdminCostEstimate = {
  id: "e1", phase: "INITIAL", status: "SUCCESS", currency: "PHP",
  estimatedTotal: "100.00", baseFreightPreVat: "85.00", freightVat: "10.20",
  codCollectible: "1200.00", codFeePreVat: "4.00", codFeeVat: "0.80",
  insuranceKnowledge: "UNKNOWN", insuranceFee: null,
  originSnapshot: { warehouseId: "wh-1", province: "BULACAN", city: "Guiguinto", area: "Tabang" },
  destinationSnapshot: { province: "METRO-MANILA", city: "Quezon City", barangay: "Kamuning" },
  packageSnapshot: { submittedWeightKg: "5.000", actualWeightKg: "3.000", volumetricWeightKg: "5.000", totalQuantity: 1 },
  jtCode: null, jtMessage: null, attempts: 1, completedAt: "2026-05-01T00:01:00Z", createdAt: "2026-05-01T00:00:00Z",
};
const summary: AdminCostSummary = {
  status: "SUCCESS", phase: "FULFILLMENT", currency: "PHP", estimatedTotal: "120.00",
  insuranceKnowledge: "UNKNOWN", baseFreightPreVat: "100.00", freightVat: "12.00",
  codFeePreVat: "7.00", codFeeVat: "1.00", insuranceFee: null, warehouse: "Bulacan",
  failureMessage: null, initial: { status: "SUCCESS", estimatedTotal: "100.00" },
  fulfillment: { status: "SUCCESS", estimatedTotal: "120.00" },
};
const t = (key: string) => key;

it("shows known components, route and package evidence with the insurance unknown caveat", () => {
  render(<LogisticsCostPanel estimates={[estimate]} summary={null} onRecheck={vi.fn()} t={t} />);
  expect(screen.getAllByText("₱100.00").length).toBeGreaterThan(0);
  for (const money of ["₱85.00", "₱10.20", "₱1,200.00", "₱4.00", "₱0.80"]) {
    expect(screen.getByText(money)).toBeInTheDocument();
  }
  expect(screen.getByText("orders_cost_insurance_unknown")).toBeInTheDocument();
  expect(screen.getByText(/BULACAN.*Guiguinto.*Tabang/)).toBeInTheDocument();
  expect(screen.getByText(/METRO-MANILA.*Quezon City.*Kamuning/)).toBeInTheDocument();
  expect(screen.getByText(/5\.000 kg/)).toBeInTheDocument();
  expect(screen.getByText("orders_cost_phase_initial")).toBeInTheDocument();
  expect(screen.queryByText("INITIAL")).not.toBeInTheDocument();
  expect(document.querySelector('time[datetime="2026-05-01T00:00:00Z"]')).not.toBeNull();
  expect(screen.queryByText(/\{"/)).not.toBeInTheDocument();
});

it("shows an explicit not-insured row instead of hiding the insurance evidence", () => {
  render(<LogisticsCostPanel estimates={[{
    ...estimate, insuranceKnowledge: "NOT_INSURED", insuranceFee: null,
  }]} summary={null} onRecheck={vi.fn()} t={t} />);
  expect(screen.getByText("orders_cost_insurance_not_insured")).toBeInTheDocument();
  expect(screen.queryByText("orders_cost_insurance_unknown")).not.toBeInTheDocument();
});

it("labels an Express table estimate as awaiting real billing", () => {
  const view = render(<LogisticsCostPanel estimates={[estimate]} summary={null} onRecheck={vi.fn()} t={t} />);
  expect(screen.queryByText("orders_cost_express_estimate_note")).not.toBeInTheDocument();
  view.rerender(
    <LogisticsCostPanel
      estimates={[{
        ...estimate,
        costBasis: "EXPRESS_TABLE_ESTIMATE",
        routing: { chosen: "EXPRESS", reason: "EXPRESS_LOWER" },
      }]}
      summary={null}
      onRecheck={vi.fn()}
      t={t}
    />,
  );
  expect(screen.getByText("orders_cost_express_estimate_note")).toBeInTheDocument();
});

it.each([
  ["PROFILE_UNCONFIGURED", "orders_cost_profile_unconfigured"],
  ["ADDRESS_UNMAPPED", "orders_cost_address_unmapped"],
  ["RATE_UNAVAILABLE", "orders_cost_rate_unavailable"],
  ["API_ERROR", "orders_cost_quote_failed"],
] as const)(
  "localizes %s and shows the carrier failure, never a fabricated zero", (status, labelKey) => {
    render(<LogisticsCostPanel estimates={[{
      ...estimate, status, estimatedTotal: null, baseFreightPreVat: null, freightVat: null,
      codCollectible: null, codFeePreVat: null, codFeeVat: null, insuranceFee: null,
      jtCode: "ERR-7", jtMessage: "No carrier quote",
    }]} summary={null} onRecheck={vi.fn()} t={t} />);
    expect(screen.getByText(labelKey)).toBeInTheDocument();
    expect(screen.queryByText(status)).not.toBeInTheDocument();
    expect(screen.getByText(/ERR-7.*No carrier quote/)).toBeInTheDocument();
    expect(screen.queryByText(/₱0\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText("₱100.00")).not.toBeInTheDocument();
  },
);

it("shows all phases and the initial versus fulfillment delta only when both totals are known", () => {
  const view = render(<LogisticsCostPanel estimates={[
    estimate,
    { ...estimate, id: "e2", phase: "FULFILLMENT", estimatedTotal: "120.00" },
    { ...estimate, id: "e3", phase: "MANUAL_RECHECK", status: "PENDING", estimatedTotal: null },
  ]} summary={summary} onRecheck={vi.fn()} t={t} />);
  expect(screen.getByText("orders_cost_phase_fulfillment")).toBeInTheDocument();
  expect(screen.getByText("orders_cost_phase_manual_recheck")).toBeInTheDocument();
  expect(screen.queryByText("FULFILLMENT")).not.toBeInTheDocument();
  expect(screen.getByText(/orders_cost_delta/)).toHaveTextContent("₱20.00");
  view.rerender(<LogisticsCostPanel estimates={[]} summary={{ ...summary, fulfillment: { status: "API_ERROR", estimatedTotal: null } }} onRecheck={vi.fn()} t={t} />);
  expect(screen.queryByText(/orders_cost_delta/)).not.toBeInTheDocument();
});

it("does not treat a zero carrier total as success", () => {
  render(<LogisticsCostPanel estimates={[{ ...estimate, estimatedTotal: "0.00" }]} summary={null} onRecheck={vi.fn()} t={t} />);
  expect(screen.getByText("orders_cost_rate_unavailable")).toBeInTheDocument();
  expect(screen.queryByText("₱0.00")).not.toBeInTheDocument();
});

it("shows the recorded actual shipping cost total beside the estimate", () => {
  render(
    <LogisticsCostPanel
      estimates={[estimate]}
      summary={null}
      actualShippingCost="130.50"
      onRecheck={vi.fn()}
      t={t}
    />,
  );
  expect(screen.getByText(/orders_cost_actual_total/)).toHaveTextContent("₱130.50");
});

describe("manual recheck", () => {
  it("is absent without ORDER_CONFIRM", () => {
    render(<LogisticsCostPanel estimates={[]} summary={null} canRecheck={false} onRecheck={vi.fn()} t={t} />);
    expect(screen.queryByRole("button", { name: "orders_cost_recheck" })).not.toBeInTheDocument();
  });

  it("waits for the request and reports failures without replacing evidence", async () => {
    const onRecheck = vi.fn().mockRejectedValue(new Error("offline"));
    render(<LogisticsCostPanel estimates={[estimate]} summary={null} canRecheck onRecheck={onRecheck} t={t} />);
    await userEvent.click(screen.getByRole("button", { name: "orders_cost_recheck" }));
    expect(onRecheck).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent("orders_cost_recheck_failed");
    expect(screen.getAllByText("₱100.00").length).toBeGreaterThan(0);
  });
});
