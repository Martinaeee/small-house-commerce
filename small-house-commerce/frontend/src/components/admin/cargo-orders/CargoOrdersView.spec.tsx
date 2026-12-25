import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminJtCargoOrderList } from "@/lib/admin-api";
import { CargoOrdersView } from "./CargoOrdersView";

const apiMock = vi.hoisted(() => ({
  queryJtCargoOrders: vi.fn(),
  getJtCargoTrace: vi.fn(),
}));

vi.mock("@/lib/admin-api", () => ({ adminApi: apiMock }));
const tMock = vi.hoisted(
  () => (key: string, vars?: Record<string, string | number>) =>
    vars ? `${key}:${Object.values(vars).join(",")}` : key,
);

vi.mock("@/lib/admin-i18n", () => ({
  useAdminI18n: () => ({ t: tMock }),
}));

const rangeResult: AdminJtCargoOrderList = {
  mode: "range",
  query: null,
  startDate: "2026-12-19",
  endDate: "2026-12-25",
  page: 1,
  pageSize: 20,
  hasMore: false,
  rows: [
    {
      txlogisticId: "PH100025-1",
      billCode: "200005071099",
      orderStatus: "101",
      sortingCode: "248-SRO001A",
      expressType: "SC",
      serviceType: "01",
      deliveryType: "101",
      payType: "CC_CASH",
      createOrderTime: "2026-12-25T14:03:39",
      updateOrderTime: "2026-12-25T14:03:39",
      weight: "5",
      totalQuantity: 1,
      itemsValue: "2999",
      currency: "PHP",
      remark: "Order PH100025",
      reason: null,
      localOrderId: "order-uuid",
      localOrderNumber: "PH100025",
      localOrderStatus: "SHIPPING",
    },
    {
      txlogisticId: "PH100030-1",
      billCode: "200005137575",
      orderStatus: "104",
      sortingCode: "326-QUD001A",
      expressType: "SC",
      serviceType: "01",
      deliveryType: "101",
      payType: "CC_CASH",
      createOrderTime: "2026-12-24T16:57:27",
      updateOrderTime: "2026-12-24T16:58:13",
      weight: "5",
      totalQuantity: 1,
      itemsValue: "2999",
      currency: "PHP",
      remark: "Order PH100030",
      reason: "test cancel",
      localOrderId: null,
      localOrderNumber: null,
      localOrderStatus: null,
    },
  ],
};

beforeEach(() => {
  apiMock.queryJtCargoOrders.mockReset().mockResolvedValue(rangeResult);
  apiMock.getJtCargoTrace.mockReset().mockResolvedValue({
    billCode: "200005071099",
    events: [],
  });
});

describe("CargoOrdersView", () => {
  it("loads the default date range and renders waybill statuses with local order links", async () => {
    render(<CargoOrdersView />);

    expect(await screen.findByText("200005071099")).toBeInTheDocument();
    expect(apiMock.queryJtCargoOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        page: 1,
      }),
    );

    const activeRow = screen.getByText("PH100025-1").closest("tr")!;
    expect(within(activeRow).getByText("200005071099")).toBeInTheDocument();
    expect(within(activeRow).getByText("cargo_orders_status_101")).toBeInTheDocument();
    expect(within(activeRow).getByText("248-SRO001A")).toBeInTheDocument();
    expect(within(activeRow).getAllByText("2026-12-25T14:03:39")).toHaveLength(2);
    expect(within(activeRow).getByRole("link")).toHaveAttribute(
      "href",
      "/admin/orders/order-uuid",
    );
    expect(within(activeRow).getByText("PH100025")).toBeInTheDocument();

    const cancelledRow = screen.getByText("PH100030-1").closest("tr")!;
    expect(within(cancelledRow).getByText("cargo_orders_status_104")).toBeInTheDocument();
    expect(within(cancelledRow).getByText("test cancel")).toBeInTheDocument();
    expect(within(cancelledRow).queryByRole("link")).not.toBeInTheDocument();
  });

  it("searches by customer order number and shows the search result", async () => {
    apiMock.queryJtCargoOrders.mockResolvedValueOnce({
      mode: "search",
      query: "PH100025-1",
      startDate: null,
      endDate: null,
      page: 1,
      pageSize: 20,
      hasMore: false,
      rows: [rangeResult.rows[0]],
    });
    render(<CargoOrdersView />);
    await screen.findByText("200005071099");

    await userEvent.type(screen.getByLabelText("cargo_orders_keyword"), "PH100025-1");
    await userEvent.click(screen.getByRole("button", { name: "cargo_orders_query" }));

    await waitFor(() => {
      expect(apiMock.queryJtCargoOrders).toHaveBeenLastCalledWith({
        query: "PH100025-1",
        page: 1,
      });
    });
    expect(await screen.findByText("PH100025-1")).toBeInTheDocument();
  });

  it("queries an explicit date range when the keyword is empty", async () => {
    render(<CargoOrdersView />);
    await screen.findByText("200005071099");

    await userEvent.clear(screen.getByLabelText("cargo_orders_start_date"));
    await userEvent.type(screen.getByLabelText("cargo_orders_start_date"), "2026-12-24");
    await userEvent.clear(screen.getByLabelText("cargo_orders_end_date"));
    await userEvent.type(screen.getByLabelText("cargo_orders_end_date"), "2026-12-25");
    await userEvent.click(screen.getByRole("button", { name: "cargo_orders_query" }));

    await waitFor(() => {
      expect(apiMock.queryJtCargoOrders).toHaveBeenLastCalledWith({
        startDate: "2026-12-24",
        endDate: "2026-12-25",
        page: 1,
      });
    });
  });

  it("loads the next page when more Cargo orders are available", async () => {
    apiMock.queryJtCargoOrders
      .mockResolvedValueOnce({ ...rangeResult, hasMore: true })
      .mockResolvedValueOnce({ ...rangeResult, page: 2, hasMore: false });
    render(<CargoOrdersView />);
    await screen.findByText("200005071099");

    await userEvent.click(screen.getByRole("button", { name: "cargo_orders_next" }));

    await waitFor(() => {
      expect(apiMock.queryJtCargoOrders).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
      );
    });
  });

  it("maps documented Cargo order statuses and falls back to the raw code", async () => {
    const statuses = ["100", "101", "102", "103", "104", "105", "999"];
    apiMock.queryJtCargoOrders.mockResolvedValueOnce({
      ...rangeResult,
      rows: statuses.map((code, index) => ({
        ...rangeResult.rows[0],
        txlogisticId: `PH10001${index}-1`,
        billCode: `20000000000${index}`,
        orderStatus: code,
        localOrderId: null,
        localOrderNumber: null,
        localOrderStatus: null,
      })),
    });
    render(<CargoOrdersView />);

    for (const code of ["100", "101", "102", "103", "104", "105"]) {
      expect(
        await screen.findByText(`cargo_orders_status_${code}`),
      ).toBeInTheDocument();
    }
    expect(screen.getByText("cargo_orders_status_other:999")).toBeInTheDocument();
  });

  it("expands a waybill trace on demand", async () => {
    apiMock.getJtCargoTrace.mockResolvedValueOnce({
      billCode: "200005071099",
      events: [
        {
          scanTime: "2026-12-25 14:00:00",
          scanCode: "113",
          scanType: "Delivered",
          description: "Signed by receiver",
          location: "Hub C",
          nextStop: null,
          problemType: null,
        },
      ],
    });
    render(<CargoOrdersView />);
    await screen.findByText("200005071099");

    const row = screen.getByText("PH100025-1").closest("tr")!;
    await userEvent.click(
      within(row).getByRole("button", { name: "cargo_orders_trace_toggle" }),
    );

    await waitFor(() =>
      expect(apiMock.getJtCargoTrace).toHaveBeenCalledWith("200005071099"),
    );
    expect(await screen.findByText("Signed by receiver")).toBeInTheDocument();
    expect(screen.getByText("Hub C")).toBeInTheDocument();
    expect(screen.getByText("2026-12-25 14:00:00")).toBeInTheDocument();
  });

  it("shows an empty trace and a trace error for a waybill", async () => {
    apiMock.getJtCargoTrace
      .mockResolvedValueOnce({ billCode: "200005071099", events: [] })
      .mockRejectedValueOnce(new Error("trace unavailable"));
    render(<CargoOrdersView />);
    await screen.findByText("200005071099");

    const row = screen.getByText("PH100025-1").closest("tr")!;
    await userEvent.click(
      within(row).getByRole("button", { name: "cargo_orders_trace_toggle" }),
    );
    expect(await screen.findByText("cargo_orders_trace_empty")).toBeInTheDocument();

    const cancelledRow = screen.getByText("PH100030-1").closest("tr")!;
    await userEvent.click(
      within(cancelledRow).getByRole("button", { name: "cargo_orders_trace_toggle" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "cargo_orders_trace_failed",
    );
  });

  it("shows an empty state and retries on refresh", async () => {
    apiMock.queryJtCargoOrders
      .mockResolvedValueOnce({ ...rangeResult, rows: [] })
      .mockResolvedValueOnce({ ...rangeResult, rows: [] });
    render(<CargoOrdersView />);

    expect(await screen.findByText("cargo_orders_empty")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "cargo_orders_refresh" }));

    await waitFor(() => expect(apiMock.queryJtCargoOrders).toHaveBeenCalledTimes(2));
  });

  it("shows a load error", async () => {
    apiMock.queryJtCargoOrders.mockRejectedValueOnce(new Error("upstream unavailable"));
    render(<CargoOrdersView />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "cargo_orders_load_failed",
    );
    expect(screen.getByText(/upstream unavailable/)).toBeInTheDocument();
  });
});
