import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import type { AdminNotificationsResponse } from "@/lib/admin-notifications";
import type { UseAdminNotificationsResult } from "@/components/admin/useAdminNotifications";
import type { UseAdminActivitiesResult } from "@/components/admin/useAdminActivities";
import type { AdminActivitiesResponse } from "@/lib/admin-notifications";
import AdminNotificationsPage from "./page";

const hook = vi.hoisted(() => ({
  current: null as UseAdminNotificationsResult | null,
  retry: vi.fn(),
  refresh: vi.fn(),
}));

const activitiesHook = vi.hoisted(() => ({
  current: null as UseAdminActivitiesResult | null,
  retry: vi.fn(),
  refresh: vi.fn(),
  markAllRead: vi.fn(),
}));

vi.mock("@/components/admin/useAdminNotifications", () => ({
  useAdminNotifications: () => hook.current,
}));

vi.mock("@/components/admin/useAdminActivities", () => ({
  useAdminActivities: () => activitiesHook.current,
}));

const populated: AdminNotificationsResponse = {
  totalCount: 21,
  items: [
    {
      kind: "ORDER_NEEDS_REVIEW",
      count: 1,
      href: "/admin/orders?confirmation=NEEDS_REVIEW",
    },
    {
      kind: "ORDER_UNCONFIRMED",
      count: 2,
      href: "/admin/orders?confirmation=UNCONFIRMED",
    },
    {
      kind: "PRODUCT_MISSING_MEDIA",
      count: 3,
      href: "/admin/products?attention=missing_media",
    },
    {
      kind: "PRODUCT_NO_PRICED_SKU",
      count: 4,
      href: "/admin/products?attention=no_priced_sku",
    },
    {
      kind: "PRODUCT_INCOMPLETE_SHIPPING",
      count: 5,
      href: "/admin/products?attention=incomplete_shipping",
    },
    {
      kind: "PRODUCT_STALE_DRAFT",
      count: 6,
      href: "/admin/products?attention=stale_draft",
    },
  ],
};

function setHookState(
  status: UseAdminNotificationsResult["status"],
  response: AdminNotificationsResponse | null,
): void {
  hook.current = {
    status,
    response,
    retry: hook.retry,
    refresh: hook.refresh,
  };
}

function setActivitiesState(
  status: UseAdminActivitiesResult["status"],
  response: AdminActivitiesResponse | null,
): void {
  activitiesHook.current = {
    status,
    response,
    retry: activitiesHook.retry,
    refresh: activitiesHook.refresh,
    markAllRead: activitiesHook.markAllRead,
  };
}

const emptyActivities: AdminActivitiesResponse = { unreadCount: 0, items: [] };

function pageTree() {
  return (
    <AdminI18nProvider>
      <AdminNotificationsPage />
    </AdminI18nProvider>
  );
}

describe("AdminNotificationsPage", () => {
  beforeEach(() => {
    setAdminLang("en");
    hook.retry.mockReset();
    hook.refresh.mockReset();
    activitiesHook.retry.mockReset();
    activitiesHook.refresh.mockReset();
    activitiesHook.markAllRead.mockReset().mockResolvedValue(true);
    setActivitiesState("empty", emptyActivities);
    setHookState("loading", null);
  });

  it("explains that the workspace reflects current operational state and renders loading", () => {
    render(pageTree());

    expect(
      screen.getByRole("heading", { name: "Notifications", level: 1 }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Counts reflect current business state and may change after refresh.",
      ),
    ).toBeVisible();
    expect(
      screen.getAllByRole("status").some((node) =>
        node.textContent?.includes("Loading notifications"),
      ),
    ).toBe(true);
  });

  it("reuses the shared list for every exact allowlisted deep link", () => {
    setHookState("ready", populated);
    render(pageTree());

    expect(
      screen.getByText("21 active issues require attention"),
    ).toBeVisible();
    const workspace = screen.getByRole("region", {
      name: "Current notifications",
    });
    expect(
      within(workspace)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/admin/orders?confirmation=NEEDS_REVIEW",
      "/admin/orders?confirmation=UNCONFIRMED",
      "/admin/products?attention=missing_media",
      "/admin/products?attention=no_priced_sku",
      "/admin/products?attention=incomplete_shipping",
      "/admin/products?attention=stale_draft",
    ]);
    expect(workspace).toHaveTextContent("Orders need review");
    expect(workspace).toHaveTextContent("Stale draft products");
    expect(workspace).not.toHaveTextContent(/unread|read|new since|ago/i);
    expect(workspace).not.toHaveTextContent(/low inventory|campaign|schedule/i);
  });

  it("lists unread customer activity with product links and marks all read", async () => {
    const user = userEvent.setup();
    setHookState("ready", populated);
    setActivitiesState("ready", {
      unreadCount: 2,
      items: [
        {
          id: "a1",
          kind: "REVIEW_HELPFUL",
          productId: "p1",
          productName: "Chair",
          productSlug: "chair",
          summary: "Maria: Great",
          createdAt: "2026-12-31T01:00:00.000Z",
          href: "/admin/products/p1/reviews",
        },
        {
          id: "a2",
          kind: "PRODUCT_QUESTION",
          productId: "p1",
          productName: "Chair",
          productSlug: "chair",
          summary: "Is it solid wood?",
          createdAt: "2026-12-31T00:00:00.000Z",
          href: "/admin/faq?view=product&product=p1",
        },
      ],
    });
    render(pageTree());

    expect(screen.getByText("2 unread interactions")).toBeVisible();
    const region = screen.getByRole("region", { name: "Customer activity" });
    expect(region).toHaveTextContent("Review helpful votes");
    expect(region).toHaveTextContent("Maria: Great");
    expect(region).toHaveTextContent("Unanswered product questions");
    expect(
      within(region)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/admin/products/p1/reviews",
      "/admin/faq?view=product&product=p1",
    ]);

    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(activitiesHook.markAllRead).toHaveBeenCalledTimes(1);
  });

  it("renders the permission-filtered empty response honestly", () => {
    setHookState("empty", { totalCount: 0, items: [] });
    render(pageTree());

    expect(
      screen
        .getAllByRole("status")
        .some((node) =>
          node.textContent?.includes(
            "There are no notifications requiring attention.",
          ),
        ),
    ).toBe(true);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders a retryable error without a second page-only request path", async () => {
    const user = userEvent.setup();
    setHookState("error", null);
    render(pageTree());

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Notifications could not be loaded",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(hook.retry).toHaveBeenCalledTimes(1);
    expect(hook.refresh).not.toHaveBeenCalled();
  });

  it("switches page copy and rows through the shared admin language store", () => {
    setHookState("ready", populated);
    render(pageTree());

    act(() => setAdminLang("zh"));
    expect(
      screen.getByRole("heading", { name: "通知中心", level: 1 }),
    ).toBeVisible();
    expect(screen.getByText("当前有 21 个待处理问题")).toBeVisible();
    expect(screen.getByText("订单需要复核")).toBeVisible();
  });
});
