import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SyncLandingChildrenDialog } from "@/components/admin/landing/SyncLandingChildrenDialog";
import { AdminI18nProvider } from "@/lib/admin-i18n";
import {
  marketingApi,
  type MarketingPageDetail,
  type MarketingPageListRow,
} from "@/lib/marketing-api";

vi.mock("@/lib/marketing-api", async (load) => ({
  ...(await load()),
  marketingApi: { listPages: vi.fn(), syncChildren: vi.fn() },
}));

function detail(overrides: Partial<MarketingPageDetail> = {}): MarketingPageDetail {
  return {
    id: "m1",
    productId: "p1",
    parentId: null,
    productName: "Chair",
    productCode: null,
    productSlug: "chair",
    productStatus: "ACTIVE",
    ownerUserId: "u1",
    ownerName: "Operator",
    aid: null,
    name: "Master",
    slug: "master",
    status: "ACTIVE",
    effectiveStatus: "LIVE",
    hasUnpublishedChanges: false,
    version: 4,
    publishedRevision: 1,
    publishedAt: null,
    startAt: null,
    endAt: null,
    updatedAt: "2026-12-01T02:00:00Z",
    draftContent: null,
    publishedContent: null,
    sourceContentHash: null,
    ...overrides,
  };
}

function childRow(id: string, name: string): MarketingPageListRow {
  return {
    ...detail({ id, parentId: "m1", name, slug: id }),
    linkCount: 0,
    periodViews: 0,
    periodOrders: 0,
  };
}

const onClose = vi.fn();
const onSynced = vi.fn();

const mount = (initialChildren: MarketingPageListRow[] = []) =>
  render(
    <AdminI18nProvider>
      <SyncLandingChildrenDialog
        open
        page={detail()}
        initialChildren={initialChildren}
        onClose={onClose}
        onSynced={onSynced}
      />
    </AdminI18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(marketingApi.listPages).mockResolvedValue({
    items: [childRow("c1", "Child One"), childRow("c2", "Child Two")],
    total: 2,
    page: 1,
    pageSize: 100,
  });
  vi.mocked(marketingApi.syncChildren).mockResolvedValue([childRow("c1", "Child One")] as never);
});

describe("sync landing children dialog", () => {
  it("loads the master's children and keeps confirm disabled until a module is chosen", async () => {
    mount();
    expect(await screen.findByText("Child One")).toBeInTheDocument();
    expect(screen.getByText("Child Two")).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "开始同步" });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "主标题/副标题" }));
    expect(confirm).toBeEnabled();
  });

  it("sends the selected modules, children and publish flag", async () => {
    mount();
    await screen.findByText("Child One");
    fireEvent.click(screen.getByRole("checkbox", { name: "主标题/副标题" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Child Two/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /同步后立即发布子版/ }));
    fireEvent.click(screen.getByRole("button", { name: "开始同步" }));
    await waitFor(() =>
      expect(marketingApi.syncChildren).toHaveBeenCalledWith("m1", {
        modules: ["hero"],
        childIds: ["c1"],
        publish: true,
        expectedVersion: 4,
      }),
    );
    await waitFor(() => expect(onSynced).toHaveBeenCalledWith(1));
    expect(onClose).toHaveBeenCalled();
  });

  it("surfaces a sync failure without closing", async () => {
    vi.mocked(marketingApi.syncChildren).mockRejectedValue(new Error("version conflict"));
    mount();
    await screen.findByText("Child One");
    fireEvent.click(screen.getByRole("checkbox", { name: "SEO" }));
    fireEvent.click(screen.getByRole("button", { name: "开始同步" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("version conflict");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows an empty state when the master has no children", async () => {
    vi.mocked(marketingApi.listPages).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 });
    mount();
    expect(await screen.findByText("还没有子版可同步")).toBeInTheDocument();
  });
});
