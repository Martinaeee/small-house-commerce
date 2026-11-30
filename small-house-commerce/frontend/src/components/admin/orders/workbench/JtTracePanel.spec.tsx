import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { JtTracePanel } from "./JtTracePanel";

describe("JtTracePanel", () => {
  it("shows scan detail and calls refresh", async () => {
    const onRefresh = vi.fn(async () => undefined);
    render(
      <JtTracePanel
        canRefresh
        loading={false}
        events={[
          {
            id: "e1",
            carrier: "SHIPDOC",
            source: "JT_CARGO",
            normalizedStatus: "UNKNOWN",
            externalStatus: "Scan",
            description: "Arrived at hub",
            province: "METRO-MANILA",
            city: "QUEZON-CITY",
            eventTime: "2026-05-09T01:57:32Z",
            receivedAt: "2026-05-09T02:00:00Z",
          },
        ]}
        lastCheckedAt="2026-05-09T02:00:00Z"
        error={null}
        onRefresh={onRefresh}
        t={(key) => key}
      />,
    );
    expect(screen.getByText("Arrived at hub")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "orders_jt_refresh" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("shows an explicit error and never invents a status", () => {
    render(
      <JtTracePanel
        canRefresh
        loading={false}
        events={[]}
        lastCheckedAt={null}
        error="VALIDATION: illegal waybill"
        onRefresh={vi.fn()}
        t={(key) => key}
      />,
    );
    expect(screen.getByText(/VALIDATION/)).toBeTruthy();
    expect(screen.queryByText("SIGNED")).toBeNull();
  });
});
