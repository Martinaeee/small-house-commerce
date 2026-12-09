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
    productMediaScopes: vi.fn(),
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

const mount = (pageId?: string) =>
  render(
    <AdminI18nProvider>
      <LandingPageEditor productId="p1" pageId={pageId} />
    </AdminI18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(marketingApi.newDraftSnapshot).mockResolvedValue({ content });
  vi.mocked(marketingApi.productMediaScopes).mockResolvedValue({ options: [], variants: [] });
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

function gallerySources(container: HTMLElement): string[] {
  return [...container.querySelectorAll<HTMLImageElement>("[data-media-gallery] ul img")].map(
    (image) => image.getAttribute("src") ?? "",
  );
}

const scopedContent: LandingContent = {
  ...content,
  blocks: [
    {
      id: "gallery",
      type: "gallery",
      sourceKey: "gallery:p1",
      props: {
        media: [
          { url: "/uploads/shared.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null },
          { url: "/uploads/black-1.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: "var-black" },
          { url: "/uploads/white.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: "var-white" },
          { url: "/uploads/black-2.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: "var-black" },
        ],
      },
    },
  ],
};

function savedPage(content: LandingContent) {
  return {
    ...masterRow({ id: "pg1" }),
    draftContent: content,
    publishedContent: null,
    sourceContentHash: null,
  } as never;
}

describe("landing media scope view", () => {
  beforeEach(() => {
    vi.mocked(marketingApi.getPage).mockResolvedValue(savedPage(scopedContent));
    vi.mocked(marketingApi.saveDraft).mockResolvedValue(savedPage(scopedContent));
    vi.mocked(marketingApi.productMediaScopes).mockResolvedValue({
      options: [{ id: "opt-color", name: "颜色", values: [{ id: "val-black", label: "黑色" }] }],
      variants: [
        { id: "var-black", name: "黑色 / 小号" },
        { id: "var-white", name: "白色 / 小号" },
      ],
    });
  });

  async function openMediaTab() {
    const view = mount("pg1");
    fireEvent.click(await screen.findByRole("tab", { name: "页面内容" }));
    const select = await screen.findByRole("combobox", { name: "按款式查看" });
    await waitFor(() => expect(select.querySelectorAll("option")).toHaveLength(4));
    return { ...view, select };
  }

  it("shows shared media first and switches between option-value and variant scopes", async () => {
    const { container, select } = await openMediaTab();
    expect(gallerySources(container)).toEqual(["/uploads/shared.jpg"]);

    fireEvent.change(select, { target: { value: "variant:var-black" } });
    expect(gallerySources(container)).toEqual(["/uploads/black-1.jpg", "/uploads/black-2.jpg"]);

    fireEvent.change(select, { target: { value: "option:val-black" } });
    expect(gallerySources(container)).toEqual([]);
    expect(screen.getByText("当前范围暂无媒体")).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "" } });
    expect(gallerySources(container)).toEqual(["/uploads/shared.jpg"]);
  });

  it("binds a newly added media URL to the active variant scope", async () => {
    const { container, select } = await openMediaTab();
    fireEvent.change(select, { target: { value: "variant:var-black" } });
    fireEvent.change(screen.getByRole("textbox", { name: "要添加的媒体 URL" }), {
      target: { value: "/uploads/new-black.jpg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(gallerySources(container)).toEqual([
      "/uploads/black-1.jpg",
      "/uploads/black-2.jpg",
      "/uploads/new-black.jpg",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await waitFor(() => expect(marketingApi.saveDraft).toHaveBeenCalled());
    const sent = vi.mocked(marketingApi.saveDraft).mock.calls[0][1];
    const gallery = sent.blocks.find((block) => block.type === "gallery");
    if (!gallery || gallery.type !== "gallery") throw new Error("gallery block missing");
    expect(gallery.props.media.at(-1)).toEqual({
      url: "/uploads/new-black.jpg",
      type: "IMAGE",
      altText: null,
      optionValueId: null,
      variantId: "var-black",
    });
  });

  it("keeps every file from a batch upload instead of only the last", async () => {
    const { container } = await openMediaTab();
    vi.mocked(marketingApi.uploadMedia).mockImplementation(async (_id, file) => ({
      url: `/uploads/${(file as File).name}`,
      key: (file as File).name,
    }));
    const files = ["one.webp", "two.webp", "three.webp"].map(
      (name) => new File(["x"], name, { type: "image/webp" }),
    );
    fireEvent.change(screen.getByLabelText("选择要批量上传的图片或视频"), {
      target: { files },
    });
    await waitFor(() =>
      expect(gallerySources(container)).toEqual([
        "/uploads/shared.jpg",
        "/uploads/one.webp",
        "/uploads/two.webp",
        "/uploads/three.webp",
      ]),
    );
  });

  it("reorders media within the active scope without disturbing other scopes", async () => {
    const { container, select } = await openMediaTab();
    fireEvent.change(select, { target: { value: "variant:var-black" } });
    expect(gallerySources(container)).toEqual(["/uploads/black-1.jpg", "/uploads/black-2.jpg"]);

    fireEvent.click(screen.getByRole("button", { name: "上移 2" }));
    expect(gallerySources(container)).toEqual(["/uploads/black-2.jpg", "/uploads/black-1.jpg"]);

    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await waitFor(() => expect(marketingApi.saveDraft).toHaveBeenCalled());
    const sent = vi.mocked(marketingApi.saveDraft).mock.calls[0][1];
    const gallery = sent.blocks.find((block) => block.type === "gallery");
    if (!gallery || gallery.type !== "gallery") throw new Error("gallery block missing");
    expect(gallery.props.media.map((item) => item.url)).toEqual([
      "/uploads/shared.jpg",
      "/uploads/black-2.jpg",
      "/uploads/white.jpg",
      "/uploads/black-1.jpg",
    ]);
  });

  it("groups consecutive detail images into one carousel and saves the group key", async () => {
    const detailContent: LandingContent = {
      ...content,
      blocks: [
        { id: "buy", type: "buy", sourceKey: null, props: {} },
        {
          id: "detail",
          type: "detail",
          sourceKey: null,
          props: {
            media: [
              { url: "/uploads/detail-1.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null },
              { url: "/uploads/detail-2.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null },
              { url: "/uploads/detail-3.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null },
            ],
          },
        },
      ],
    };
    vi.mocked(marketingApi.getPage).mockResolvedValue(savedPage(detailContent));
    vi.mocked(marketingApi.saveDraft).mockResolvedValue(savedPage(detailContent));

    mount("pg1");
    fireEvent.click(await screen.findByRole("tab", { name: "页面内容" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "选择第 1 张" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择第 2 张" }));
    fireEvent.click(screen.getByRole("button", { name: "设为轮播组" }));
    expect(screen.getAllByText("轮播 1")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    await waitFor(() => expect(marketingApi.saveDraft).toHaveBeenCalled());
    const sent = vi.mocked(marketingApi.saveDraft).mock.calls[0][1];
    const detail = sent.blocks.find((block) => block.type === "detail");
    if (!detail || detail.type !== "detail") throw new Error("detail block missing");
    const [first, second, third] = detail.props.media;
    expect(first.groupKey).toBeTruthy();
    expect(second.groupKey).toBe(first.groupKey);
    expect(third.groupKey).toBeFalsy();
  });
});
