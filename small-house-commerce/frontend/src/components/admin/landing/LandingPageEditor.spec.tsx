import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LandingPageEditor } from "@/components/admin/landing/LandingPageEditor";
import { AdminI18nProvider } from "@/lib/admin-i18n";
import { marketingApi, type MarketingPageListRow } from "@/lib/marketing-api";
import type { LandingContent } from "@/lib/marketing-content";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/marketing-api", async (load) => ({
  ...(await load()),
  marketingApi: {
    newDraftSnapshot: vi.fn(),
    getPage: vi.fn(),
    listPages: vi.fn(),
    createPageDraft: vi.fn(),
    saveDraft: vi.fn(),
    publish: vi.fn(),
    uploadMedia: vi.fn(),
    syncChildren: vi.fn(),
  },
}));

const content: LandingContent = {
  schemaVersion: 1,
  seoTitle: null,
  seoDescription: null,
  startAt: null,
  endAt: null,
  blocks: [
    { id: "hero", type: "hero", sourceKey: "hero:p1", props: { title: "Snapshot hero", tagline: null, promoHeadline: null, promoSubtext: null } },
    { id: "buy", type: "buy", sourceKey: null, props: {} },
  ],
};

function masterRow(overrides: Partial<MarketingPageListRow> = {}): MarketingPageListRow {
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
    linkCount: 0,
    periodViews: 0,
    periodOrders: 0,
    ...overrides,
  };
}

const mount = () =>
  render(
    <AdminI18nProvider>
      <LandingPageEditor productId="p1" />
    </AdminI18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(marketingApi.newDraftSnapshot).mockResolvedValue({ content });
  vi.mocked(marketingApi.listPages).mockResolvedValue({
    items: [masterRow()],
    total: 1,
    page: 1,
    pageSize: 100,
  });
  vi.mocked(marketingApi.createPageDraft).mockResolvedValue({
    ...masterRow({ id: "new1", effectiveStatus: "DRAFT", status: "DRAFT", parentId: null }),
    draftContent: content,
    publishedContent: null,
    sourceContentHash: null,
  } as never);
});

describe("new landing page editor", () => {
  it("saves a new page as a master with the current content", async () => {
    mount();
    fireEvent.change(await screen.findByRole("textbox", { name: "内部名称" }), {
      target: { value: "New master" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await waitFor(() =>
      expect(marketingApi.createPageDraft).toHaveBeenCalledWith(
        expect.objectContaining({ productId: "p1", name: "New master", content: expect.any(Object) }),
      ),
    );
    expect(vi.mocked(marketingApi.createPageDraft).mock.calls[0][0]).not.toHaveProperty("parentId");
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/admin/products/p1/landing-pages/new1/edit"),
    );
  });

  it("saves a new page as a child of the chosen master without sending content", async () => {
    mount();
    fireEvent.change(await screen.findByRole("combobox", { name: "类型" }), {
      target: { value: "child" },
    });
    const parentSelect = await screen.findByRole("combobox", { name: "母版" });
    fireEvent.change(parentSelect, { target: { value: "m1" } });
    fireEvent.change(screen.getByRole("textbox", { name: "内部名称" }), {
      target: { value: "New child" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await waitFor(() =>
      expect(marketingApi.createPageDraft).toHaveBeenCalledWith(
        expect.objectContaining({ productId: "p1", name: "New child", parentId: "m1" }),
      ),
    );
    expect(vi.mocked(marketingApi.createPageDraft).mock.calls[0][0]).not.toHaveProperty("content");
  });

  it("blocks saving a child until a master is selected", async () => {
    mount();
    fireEvent.change(await screen.findByRole("combobox", { name: "类型" }), {
      target: { value: "child" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "内部名称" }), {
      target: { value: "No parent" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("选择同商品的母版");
    expect(marketingApi.createPageDraft).not.toHaveBeenCalled();
  });
});
