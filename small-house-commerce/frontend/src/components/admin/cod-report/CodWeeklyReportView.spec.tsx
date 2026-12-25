import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CodWeeklyReport, CodWeeklyReportLog } from "@/lib/admin-api";
import { CodWeeklyReportView } from "./CodWeeklyReportView";

const apiMock = vi.hoisted(() => ({
  getCodWeeklyReportPreview: vi.fn(),
  getCodWeeklyReportHistory: vi.fn(),
}));

vi.mock("@/lib/admin-api", () => ({ adminApi: apiMock }));
const tMock = vi.hoisted(
  () => (key: string, vars?: Record<string, string | number>) =>
    vars ? `${key}:${Object.values(vars).join(",")}` : key,
);

vi.mock("@/lib/admin-i18n", () => ({
  useAdminI18n: () => ({ t: tMock }),
}));

const preview: CodWeeklyReport = {
  weekStart: "2026-12-13T16:00:00.000Z",
  weekEnd: "2026-12-20T16:00:00.000Z",
  weekStartDate: "2026-12-14",
  weekEndDate: "2026-12-20",
  orderCount: 2,
  totalAmount: 1300.49,
  codOrderCount: 1,
  codAmount: 1099.99,
  onlineOrderCount: 1,
  onlineAmount: 200.5,
  statusBreakdown: [
    { status: "COD_PENDING", orderCount: 1, amount: 1099.99 },
    { status: "COLLECTED", orderCount: 0, amount: 0 },
    { status: "PAID", orderCount: 1, amount: 200.5 },
  ],
  daily: [
    { date: "2026-12-14", orderCount: 0, amount: 0 },
    { date: "2026-12-15", orderCount: 1, amount: 1099.99 },
    { date: "2026-12-16", orderCount: 0, amount: 0 },
    { date: "2026-12-17", orderCount: 0, amount: 0 },
    { date: "2026-12-18", orderCount: 0, amount: 0 },
    { date: "2026-12-19", orderCount: 1, amount: 200.5 },
    { date: "2026-12-20", orderCount: 0, amount: 0 },
  ],
  orders: [
    {
      id: "order-1",
      orderNumber: "PH100001",
      signedAt: "2026-12-15T02:00:00.000Z",
      signedDate: "2026-12-15",
      amount: 1099.99,
      orderStatus: "SIGNED",
      paymentStatus: "COD_PENDING",
      paymentMethod: "COD",
    },
    {
      id: "order-2",
      orderNumber: "PH100002",
      signedAt: "2026-12-19T02:00:00.000Z",
      signedDate: "2026-12-19",
      amount: 200.5,
      orderStatus: "AFTER_SALES",
      paymentStatus: "PAID",
      paymentMethod: "ONLINE",
    },
  ],
};

const history: CodWeeklyReportLog[] = [
  {
    id: "log-1",
    weekStart: "2026-12-13T16:00:00.000Z",
    weekEnd: "2026-12-20T16:00:00.000Z",
    weekStartDate: "2026-12-14",
    weekEndDate: "2026-12-20",
    recipient: "hello@luwag.shop",
    status: "SENT",
    orderCount: 2,
    totalAmount: 1300.49,
    codAmount: 1099.99,
    error: null,
    sentAt: "2026-12-21T01:00:00.000Z",
    createdAt: "2026-12-21T01:00:00.000Z",
  },
  {
    id: "log-2",
    weekStart: "2026-12-06T16:00:00.000Z",
    weekEnd: "2026-12-13T16:00:00.000Z",
    weekStartDate: "2026-12-07",
    weekEndDate: "2026-12-13",
    recipient: "hello@luwag.shop",
    status: "FAILED",
    orderCount: 0,
    totalAmount: 0,
    codAmount: 0,
    error: "Resend email failed (503)",
    sentAt: null,
    createdAt: "2026-12-14T01:00:00.000Z",
  },
];

beforeEach(() => {
  apiMock.getCodWeeklyReportPreview.mockReset().mockResolvedValue(preview);
  apiMock.getCodWeeklyReportHistory.mockReset().mockResolvedValue(history);
});

describe("CodWeeklyReportView", () => {
  it("renders last week's preview and the send history", async () => {
    render(<CodWeeklyReportView />);

    expect(await screen.findByText("PH100001")).toBeInTheDocument();
    expect(screen.getByText("PH100002")).toBeInTheDocument();
    expect(screen.getByText("cod_report_period:2026-12-14,2026-12-20")).toBeInTheDocument();
    expect(screen.getByText("cod_report_metric_total")).toBeInTheDocument();
    expect(screen.getAllByText("₱1,300.49").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₱1,099.99").length).toBeGreaterThan(0);
    expect(screen.getByText("cod_report_daily_title")).toBeInTheDocument();
    expect(screen.getAllByText("2026-12-15").length).toBeGreaterThan(0);

    const orderRow = screen.getByText("PH100001").closest("tr")!;
    expect(within(orderRow).getByText("cod_report_payment_COD")).toBeInTheDocument();
    expect(within(orderRow).getByText("cod_report_payment_COD_PENDING")).toBeInTheDocument();
    expect(within(orderRow).getByRole("link")).toHaveAttribute(
      "href",
      "/admin/orders/order-1",
    );

    expect(screen.getByText("cod_report_history_title")).toBeInTheDocument();
    const sentRow = screen.getByText("cod_report_week_range:2026-12-14,2026-12-20").closest("tr")!;
    expect(within(sentRow).getByText("hello@luwag.shop")).toBeInTheDocument();
    expect(within(sentRow).getByText("cod_report_send_status_SENT")).toBeInTheDocument();
    expect(
      within(screen.getByText("Resend email failed (503)").closest("tr")!).getByText(
        "cod_report_send_status_FAILED",
      ),
    ).toBeInTheDocument();
  });

  it("shows empty states when there are no signed orders or sends", async () => {
    apiMock.getCodWeeklyReportPreview.mockResolvedValue({
      ...preview,
      orderCount: 0,
      totalAmount: 0,
      codOrderCount: 0,
      codAmount: 0,
      onlineOrderCount: 0,
      onlineAmount: 0,
      statusBreakdown: [],
      orders: [],
    });
    apiMock.getCodWeeklyReportHistory.mockResolvedValue([]);

    render(<CodWeeklyReportView />);

    expect(await screen.findByText("cod_report_empty_orders")).toBeInTheDocument();
    expect(screen.getByText("cod_report_history_empty")).toBeInTheDocument();
  });

  it("retries loading when refresh is clicked", async () => {
    render(<CodWeeklyReportView />);
    await screen.findByText("PH100001");

    await userEvent.click(screen.getByRole("button", { name: "cod_report_refresh" }));

    await waitFor(() => {
      expect(apiMock.getCodWeeklyReportPreview).toHaveBeenCalledTimes(2);
      expect(apiMock.getCodWeeklyReportHistory).toHaveBeenCalledTimes(2);
    });
  });

  it("shows a load error", async () => {
    apiMock.getCodWeeklyReportPreview.mockRejectedValue(new Error("network down"));

    render(<CodWeeklyReportView />);

    expect(await screen.findByRole("alert")).toHaveTextContent("cod_report_load_failed");
  });
});
