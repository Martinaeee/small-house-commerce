import React from "react";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProductLandingPagesDialog } from "@/components/admin/landing/ProductLandingPagesDialog";
import { AdminI18nProvider } from "@/lib/admin-i18n";
import { marketingApi, type MarketingPageDetail } from "@/lib/marketing-api";

const auth = vi.hoisted(() => {
  const state: {
    admin: { id: string; name: string; permissions: string[] } | null;
    hasPermission: (code: string) => boolean;
  } = {
    admin: { id: "u1", name: "Operator", permissions: ["MARKETING_VIEW_OWN", "MARKETING_MANAGE_OWN"] },
    hasPermission: (code) => state.admin?.permissions.includes(code) ?? false,
  };
  return state;
});

vi.mock("@/components/admin/AdminAuthProvider", () => ({ useOptionalAdminAuth: () => auth }));
vi.mock("@/lib/marketing-api", async (load) => ({
  ...(await load()),
  marketingApi: { listProductPages: vi.fn() },
}));

function page(overrides: Partial<MarketingPageDetail>): MarketingPageDetail {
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
    name: "Master page",
    slug: "master",
    status: "ACTIVE",
    effectiveStatus: "LIVE",
    hasUnpublishedChanges: false,
    version: 1,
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

const mount = (open = true) =>
  render(
    <AdminI18nProvider>
      <ProductLandingPagesDialog open={open} productId="p1" onClose={() => {}} />
    </AdminI18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.admin = { id: "u1", name: "Operator", permissions: ["MARKETING_VIEW_OWN", "MARKETING_MANAGE_OWN"] };
});

describe("product landing pages dialog", () => {
  it("groups children under their master and wires view/edit actions", async () => {
    vi.mocked(marketingApi.listProductPages).mockResolvedValue([
      page({ id: "m1", name: "Master page", slug: "master" }),
      page({ id: "c1", parentId: "m1", name: "Child page", slug: "child", effectiveStatus: "DRAFT", status: "DRAFT" }),
    ]);
    mount();
    expect(await screen.findByText("Master page")).toBeInTheDocument();
    const masterSection = screen.getByText("Master page").closest("section");
    expect(masterSection).not.toBeNull();
    const child = within(masterSection as HTMLElement).getByText("Child page");
    expect(child).toBeInTheDocument();
    expect(within(masterSection as HTMLElement).getByText("母版")).toBeInTheDocument();
    expect(within(masterSection as HTMLElement).getByText("子版")).toBeInTheDocument();
    expect(within(masterSection as HTMLElement).getByText("1 个子版")).toBeInTheDocument();
    expect(within(masterSection as HTMLElement).getAllByRole("link", { name: "查看" })[0]).toHaveAttribute(
      "href",
      "/admin/products/p1/landing-pages/m1/preview",
    );
    expect(within(masterSection as HTMLElement).getAllByRole("link", { name: "编辑" })).toHaveLength(2);
    const linkCreate = within(masterSection as HTMLElement).getAllByRole("link", { name: "创建投放链接" });
    expect(linkCreate).toHaveLength(1);
    expect(linkCreate[0]).toHaveAttribute(
      "href",
      "/admin/marketing/links?productId=p1&landingPageId=m1",
    );
  });

  it("hides manage actions for accounts without marketing permission", async () => {
    auth.admin = { id: "u2", name: "Viewer", permissions: ["PRODUCT_MANAGE"] };
    vi.mocked(marketingApi.listProductPages).mockResolvedValue([page({})]);
    mount();
    expect(await screen.findByText("Master page")).toBeInTheDocument();
    expect(screen.getByText("只读")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "新建落地页" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "编辑" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看" })).toBeInTheDocument();
  });

  it("offers the campaign-link shortcut only for pages already serving traffic", async () => {
    vi.mocked(marketingApi.listProductPages).mockResolvedValue([
      page({ id: "d1", name: "Draft page", slug: "draft", effectiveStatus: "DRAFT", status: "DRAFT" }),
      page({ id: "l1", name: "Live page", slug: "live" }),
    ]);
    mount();
    await screen.findByText("Draft page");
    const draftSection = screen.getByText("Draft page").closest("section") as HTMLElement;
    const liveSection = screen.getByText("Live page").closest("section") as HTMLElement;
    expect(within(draftSection).queryByRole("link", { name: "创建投放链接" })).not.toBeInTheDocument();
    expect(within(liveSection).getByRole("link", { name: "创建投放链接" })).toHaveAttribute(
      "href",
      "/admin/marketing/links?productId=p1&landingPageId=l1",
    );
  });

  it("flags children whose master is missing", async () => {
    vi.mocked(marketingApi.listProductPages).mockResolvedValue([
      page({ id: "c9", parentId: "missing", name: "Orphan page", slug: "orphan" }),
    ]);
    mount();
    expect(await screen.findByText("Orphan page")).toBeInTheDocument();
    expect(screen.getByText("母版不可见")).toBeInTheDocument();
  });

  it("only fetches while open", async () => {
    vi.mocked(marketingApi.listProductPages).mockResolvedValue([]);
    mount(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(marketingApi.listProductPages).not.toHaveBeenCalled();
  });
});
