import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import { AdminApiError } from "@/lib/admin-auth";

/**
 * Task 3 — the products list joins the admin i18n: status badges and filter
 * options translate the raw DRAFT/ACTIVE/DISABLED enums (option values and
 * row data stay wire values), and core actions/labels are localized.
 */

const navState = vi.hoisted(() => ({ searchParams: "" }));
const permState = vi.hoisted(() => ({ canManage: true }));
const routerState = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
// Real useSearchParams returns a stable object until the URL changes; a fresh
// URLSearchParams per render would retrigger the list effect forever and make
// the async row assertions race the next fetch.
let cachedSearchParams = new URLSearchParams(navState.searchParams);

vi.mock("next/navigation", () => {
  // Stable instances: the page lists these in effect deps, so a fresh object
  // per render would refetch in a loop and race the row assertions.
  const router = routerState;
  return {
    useRouter: () => router,
    usePathname: () => "/admin/products",
    useSearchParams: () => {
      if (cachedSearchParams.toString() !== navState.searchParams) {
        cachedSearchParams = new URLSearchParams(navState.searchParams);
      }
      return cachedSearchParams;
    },
  };
});

const listProducts = vi.fn();
const listCategories = vi.fn();
const productCounts = vi.fn();
const deleteProduct = vi.fn();
const bulkSetProductStatus = vi.fn();
const bulkSetPdpBanner = vi.fn();
const setProductTestData = vi.fn();

vi.mock("@/lib/admin-api", () => ({
  ADMIN_PRODUCT_ATTENTION: [
    "missing_media",
    "no_priced_sku",
    "incomplete_shipping",
    "stale_draft",
    "low_stock",
  ],
  adminApi: {
    listProducts: (...args: unknown[]) => listProducts(...args),
    listCategories: (...args: unknown[]) => listCategories(...args),
    productCounts: (...args: unknown[]) => productCounts(...args),
    getProduct: vi.fn(),
    listProductLandingPages: vi.fn(),
    listPdpBannerHistory: vi.fn(async () => []),
    deleteProduct: (...args: unknown[]) => deleteProduct(...args),
    bulkSetProductStatus: (...args: unknown[]) => bulkSetProductStatus(...args),
    bulkSetPdpBanner: (...args: unknown[]) => bulkSetPdpBanner(...args),
    setProductTestData: (...args: unknown[]) => setProductTestData(...args),
  },
  formatAmount: (value: unknown) => (value === null || value === undefined ? "—" : `₱${value}`),
}));

vi.mock("@/components/admin/AdminAuthProvider", () => ({
  useAdminAuth: () => ({ hasPermission: () => permState.canManage }),
}));

import type { AdminProduct, Paged } from "@/lib/admin-api";
import AdminProductsPage from "./page";

const ROW: AdminProduct = {
  id: "p1",
  name: "Chair",
  slug: "chair",
  productCode: "P-000001",
  description: null,
  tagline: null,
  categoryId: "c1",
  status: "DRAFT",
  room: null,
  internalRole: null,
  solutions: [],
  width: null,
  height: null,
  depth: null,
  foldedWidth: null,
  foldedHeight: null,
  foldedDepth: null,
  materials: null,
  features: null,
  images: [],
  detailBlocks: [],
  variants: [
    {
      id: "v1",
      name: "Default",
      position: 0,
      sku: {
        id: "sku-1",
        skuCode: "SH-1",
        status: "ACTIVE",
        supplierId: null,
        supplierSku: null,
        supplierCost: null,
        costCurrency: null,
        landedCost: null,
        price: "1299",
        compareAtPrice: null,
        productWeight: null,
        packageWidth: null,
        packageHeight: null,
        packageDepth: null,
        packageWeight: null,
        volumetricWeight: null,
        onHand: 0,
        reserved: 0,
        availableInventory: 0,
      },
    },
  ],
  updatedAt: "2026-09-23T00:00:00.000Z",
} as unknown as AdminProduct;

function renderListPage() {
  return render(
    <AdminI18nProvider>
      <AdminProductsPage />
    </AdminI18nProvider>,
  );
}

const ROW2: AdminProduct = {
  ...ROW,
  id: "p2",
  name: "Shelf",
  slug: "shelf",
  productCode: "P-000002",
} as unknown as AdminProduct;

describe("AdminProductsPage localization", () => {
  beforeEach(() => {
    setAdminLang("zh");
    navState.searchParams = "";
    permState.canManage = true;
    deleteProduct.mockReset().mockResolvedValue({ ok: true });
    listProducts.mockReset().mockResolvedValue({
      items: [ROW],
      total: 1,
      page: 1,
      pageSize: 20,
    } satisfies Paged<AdminProduct>);
    listCategories.mockReset().mockResolvedValue([]);
    productCounts.mockReset().mockResolvedValue({
      status: { all: 1, active: 0, draft: 1, disabled: 0 },
      attention: {
        missing_media: 0,
        no_priced_sku: 0,
        incomplete_shipping: 0,
        stale_draft: 0,
        low_stock: 0,
      },
    });
  });

  afterEach(cleanup);

  it("keeps SKUs collapsed by default and reveals them from the product SKU button", async () => {
    const user = userEvent.setup();
    renderListPage();

    expect(await screen.findAllByText("Chair")).not.toHaveLength(0);
    // Collapsed: the SKU cell shows the product SKU, and the sub-table is absent.
    const toggle = screen.getByRole("button", { name: "SH-1" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("product-skus-panel-p1")).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById("product-skus-panel-p1")!;
    expect(within(panel).getByText("SH-1")).toBeInTheDocument();

    await user.click(toggle);
    expect(document.getElementById("product-skus-panel-p1")).toBeNull();
  });

  it("shows the shared product SKU prefix (TB003) in the SKU column and expands on click", async () => {
    const user = userEvent.setup();
    const variant = ROW.variants[0]!;
    const sku = variant.sku!;
    listProducts.mockResolvedValueOnce({
      items: [
        {
          ...ROW,
          variants: [
            { ...variant, id: "v1", sku: { ...sku, id: "s1", skuCode: "TB003-White" } },
            { ...variant, id: "v2", sku: { ...sku, id: "s2", skuCode: "TB003-Beige" } },
            { ...variant, id: "v3", sku: { ...sku, id: "s3", skuCode: "TB003-Black" } },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    renderListPage();

    const toggle = await screen.findByRole("button", { name: "TB003" });
    expect(screen.queryByText(/查看 SKU/)).toBeNull();
    await user.click(toggle);
    const panel = document.getElementById("product-skus-panel-p1")!;
    expect(within(panel).getByText("TB003-White")).toBeInTheDocument();
    expect(within(panel).getByText("TB003-Beige")).toBeInTheDocument();
    expect(within(panel).getByText("TB003-Black")).toBeInTheDocument();
  });

  it("lists every SKU code in the expanded sub-table with the 千易SKU column only when bound", async () => {
    const user = userEvent.setup();
    const variant = ROW.variants[0]!;
    const sku = variant.sku!;
    listProducts.mockResolvedValueOnce({
      items: [
        {
          ...ROW,
          variants: [
            { ...variant, id: "v1", sku: { ...sku, id: "s1", skuCode: "TB003-White", qianyiSkuCode: "QY-001" } },
            { ...variant, id: "v2", sku: { ...sku, id: "s2", skuCode: "TB003-Beige", qianyiSkuCode: null } },
            { ...variant, id: "v3", sku: { ...sku, id: "s3", skuCode: "TB003-Black", qianyiSkuCode: null } },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    renderListPage();

    await user.click(await screen.findByRole("button", { name: "TB003" }));
    const panel = document.getElementById("product-skus-panel-p1")!;
    expect(within(panel).getByText("TB003-White")).toBeInTheDocument();
    expect(within(panel).getByText("TB003-Beige")).toBeInTheDocument();
    expect(within(panel).getByText("TB003-Black")).toBeInTheDocument();
    expect(screen.queryByText(/\+1/)).toBeNull();
    expect(screen.getByRole("columnheader", { name: "千易SKU" })).toBeInTheDocument();
    expect(screen.getByText("QY-001")).toBeInTheDocument();
  });

  it("uses the default variant's cover when the product has no shared image", async () => {
    const variant = ROW.variants[0]!;
    listProducts.mockResolvedValueOnce({
      items: [
        {
          ...ROW,
          defaultDisplayVariantId: "v1",
          images: [],
          variants: [
            {
              ...variant,
              id: "v1",
              cardMedia: {
                cover: {
                  type: "IMAGE",
                  url: "/uploads/default-cover.webp",
                  altText: null,
                },
                hover: null,
              },
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    renderListPage();

    await screen.findAllByText("Chair");
    expect(
      document.querySelector('img[src="/uploads/default-cover.webp"]'),
    ).not.toBeNull();
  });

  it("falls back to the first variant cover when no default variant is chosen", async () => {
    const variant = ROW.variants[0]!;
    const sku = variant.sku!;
    listProducts.mockResolvedValueOnce({
      items: [
        {
          ...ROW,
          defaultDisplayVariantId: null,
          images: [],
          variants: [
            { ...variant, id: "v1", sku: { ...sku, id: "s1", skuCode: "SH-1" }, cardMedia: null },
            {
              ...variant,
              id: "v2",
              sku: { ...sku, id: "s2", skuCode: "SH-2" },
              cardMedia: {
                cover: {
                  type: "IMAGE",
                  url: "/uploads/fallback-cover.webp",
                  altText: null,
                },
                hover: null,
              },
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    renderListPage();

    await screen.findAllByText("Chair");
    expect(
      document.querySelector('img[src="/uploads/fallback-cover.webp"]'),
    ).not.toBeNull();
  });

  it("tags low-stock products on the row and exposes the low_stock attention filter", async () => {
    listProducts.mockResolvedValueOnce({
      items: [{ ...ROW, lowStock: true }],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    productCounts.mockResolvedValueOnce({
      status: { all: 1, active: 1, draft: 0, disabled: 0 },
      attention: {
        missing_media: 0,
        no_priced_sku: 0,
        incomplete_shipping: 0,
        stale_draft: 0,
        low_stock: 1,
      },
    });
    renderListPage();

    const name = await screen.findByTitle("Chair");
    // The low-stock tag sits under the SKU column, not squeezed beside the name.
    expect(within(name.parentElement!).queryByText("库存不足")).not.toBeInTheDocument();
    const skuCell = screen.getByTestId("product-skus-p1").closest("td")!;
    expect(within(skuCell).getByText("库存不足")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^库存不足/ }),
    ).toBeInTheDocument();
  });

  it("renders translated status badges and filter options while the values stay wire enums", async () => {
    const user = userEvent.setup();
    renderListPage();

    expect((await screen.findAllByText("Chair")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "筛选" }));
    // The DRAFT row badge and the filter option both render 草稿; nothing
    // shows the raw enum anymore.
    expect(screen.getAllByText("草稿").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("DRAFT")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "草稿" })).toHaveAttribute("value", "DRAFT");
    expect(screen.getByRole("option", { name: "上架" })).toHaveAttribute("value", "ACTIVE");
    expect(screen.getByRole("option", { name: "下架" })).toHaveAttribute("value", "DISABLED");
    expect(screen.getByRole("link", { name: "新建商品" })).toHaveAttribute(
      "href",
      "/admin/products/new",
    );
    expect(
      screen.getByText("管理商品资料、SKU、价格、媒体以及前台展示。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /编辑/ })).toHaveAttribute(
      "href",
      "/admin/products/p1/edit",
    );
  });

  it("keeps an active attention filter visible with a one-click clear", async () => {
    navState.searchParams = "attention=missing_media";
    renderListPage();

    expect(await screen.findByText("当前筛选")).toBeInTheDocument();
    // The preset chip reads as pressed, and the removable tag names the same
    // filter so a filtered list can never look like the whole catalogue.
    expect(
      screen.getByRole("button", { name: /^缺少共享图库/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "清除筛选：缺少共享图库" }),
    ).toBeInTheDocument();
  });

  it("gives each option group its own column in the expanded SKU sub-table", async () => {
    const user = userEvent.setup();
    const variant = ROW.variants[0]!;
    const sku = variant.sku!;
    listProducts.mockResolvedValue({
      items: [
        {
          ...ROW,
          variants: [
            {
              ...variant,
              id: "v1",
              optionLabels: [
                { optionId: "o1", optionName: "Color", optionPosition: 0, valueLabel: "Walnut", valuePosition: 0 },
                { optionId: "o2", optionName: "Size", optionPosition: 1, valueLabel: "Queen", valuePosition: 0 },
              ],
              sku: {
                ...sku,
                id: "s1",
                skuCode: "SH-1",
                warehouses: [
                  { warehouseId: "w1", warehouseName: "Manila Central", onHand: 5, reserved: 1, available: 4 },
                ],
                supplier: { id: "sup1", name: "Acme Factory", supplierUrl: "https://acme.example" },
                supplierCost: "120.50",
                landedCost: "150",
                costCurrency: "PHP",
              },
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } satisfies Paged<AdminProduct>);
    renderListPage();

    await user.click(await screen.findByRole("button", { name: "SH-1" }));
    const panel = document.getElementById("product-skus-panel-p1")!;
    expect(within(panel).getByRole("columnheader", { name: "Color" })).toBeInTheDocument();
    expect(within(panel).getByRole("columnheader", { name: "Size" })).toBeInTheDocument();
    expect(within(panel).getByText("Walnut")).toBeInTheDocument();
    expect(within(panel).getByText("Queen")).toBeInTheDocument();
    expect(within(panel).getByText("Manila Central（4）")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Acme Factory" })).toHaveAttribute(
      "href",
      "https://acme.example",
    );
    expect(within(panel).getByText("PHP 120.50")).toBeInTheDocument();
    expect(within(panel).getByText("PHP 150.00")).toBeInTheDocument();
  });

  it("defaults to ACTIVE products, keeps ALL last, and sends no status for ALL", async () => {
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");

    expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "ACTIVE" }),
    );
    const tabs = screen.getAllByRole("button", { pressed: true });
    expect(tabs.some((tab) => tab.textContent?.includes("上架"))).toBe(true);
    // 全部 sits after 下架, not first.
    const summary = screen.getByRole("region", { name: "商品状态统计" });
    const labels = within(summary)
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(labels[0]).toContain("上架");
    expect(labels[labels.length - 1]).toContain("全部");

    routerState.replace.mockClear();
    await user.click(within(summary).getByRole("button", { name: /全部/ }));
    expect(routerState.replace).toHaveBeenCalledWith(
      "/admin/products?status=ALL",
      expect.anything(),
    );

    // With status=ALL in the URL the list request drops the status filter.
    cleanup();
    navState.searchParams = "status=ALL";
    listProducts.mockClear();
    renderListPage();
    await screen.findAllByText("Chair");
    expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined }),
    );
  });

  it("saves the test data tag and note from the list and updates the row", async () => {
    const user = userEvent.setup();
    setProductTestData.mockReset().mockResolvedValue({
      id: "p1",
      testDataTag: "TESTING",
      testDataNote: "Week 2 ad test",
    });
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("button", { name: "编辑测试数据备注" }));
    await user.selectOptions(screen.getByLabelText("阶段标签"), "TESTING");
    await user.type(screen.getByLabelText("备注"), "Week 2 ad test");
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(setProductTestData).toHaveBeenCalledWith("p1", {
        tag: "TESTING",
        note: "Week 2 ad test",
      }),
    );
    expect(await screen.findByText("测试中")).toBeInTheDocument();
    expect(screen.getByText("Week 2 ad test")).toBeInTheDocument();
  });

  it("collapses filters into a top-right popover button above the table", async () => {
    const user = userEvent.setup();
    const view = renderListPage();
    await screen.findAllByText("Chair");

    const statusSummary = screen.getByRole("region", { name: "商品状态统计" });
    const attentionSummary = screen.getByRole("region", { name: "需要处理" });
    const toggle = screen.getByRole("button", { name: "筛选" });
    const table = screen.getByRole("table", { name: "商品" });

    expect(
      statusSummary.compareDocumentPosition(attentionSummary) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      attentionSummary.compareDocumentPosition(table) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The old always-on filter card row is gone; controls wait behind the
    // compact top-right button in the page header actions.
    expect(screen.queryByRole("region", { name: "商品筛选" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      toggle.closest('[data-page-header="actions"]'),
    ).not.toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const filters = screen.getByRole("region", { name: "商品筛选" });
    expect(within(filters).getByLabelText("搜索")).toBeInTheDocument();
    expect(within(filters).getByLabelText("状态")).toBeInTheDocument();
    expect(within(filters).getByLabelText("分类")).toBeInTheDocument();
    expect(
      filters.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "商品筛选" })).toBeNull();
    expect(view.container.querySelector(".max-w-\\[1200px\\]")).toBeNull();
  });

  it("collapses help, de-emphasizes zero attention counts, and highlights real problems", async () => {
    productCounts.mockResolvedValue({
      status: { all: 3, active: 2, draft: 1, disabled: 0 },
      attention: {
        missing_media: 2,
        no_priced_sku: 0,
        incomplete_shipping: 1,
        stale_draft: 0,
        low_stock: 0,
      },
    });
    renderListPage();
    await screen.findAllByText("Chair");

    const help = screen.getByText("商品管理帮助").closest("details");
    expect(help).not.toHaveAttribute("open");
    expect(
      screen.getByRole("button", { name: /^缺少共享图库/ }),
    ).toHaveClass("border-admin-warning/30");
    expect(
      screen.getByRole("button", { name: /^已上架但没有定价 SKU/ }),
    ).toHaveClass("opacity-50");
  });

  it("uses compact storefront badges and icon-only row actions", async () => {
    renderListPage();
    const table = await screen.findByRole("table", { name: "商品" });
    const name = within(table).getByText("Chair", {
      selector: 'span[title="Chair"]',
    });
    const row = name.closest("tr");
    expect(row).not.toBeNull();
    const scoped = within(row!);

    expect(scoped.getByText("Draft")).toBeInTheDocument();
    expect(scoped.getByText(/Sep 23, 2026/)).toHaveTextContent(
      /^Sep 23, 2026$/,
    );
    const quickView = scoped.getByRole("button", { name: "快速查看 Chair" });
    const edit = scoped.getByRole("link", { name: "编辑 Chair" });
    expect(quickView.textContent).toBe("");
    expect(edit.textContent).toBe("");
    expect(scoped.getByRole("button", { name: "更多操作" })).toBeInTheDocument();
  });

  it("tints each product row green while the pointer is over it", async () => {
    renderListPage();
    const table = await screen.findByRole("table", { name: "商品" });
    const row = within(table)
      .getByText("Chair", { selector: 'span[title="Chair"]' })
      .closest("tr");
    expect(row).not.toBeNull();
    expect(row).toHaveClass("transition-colors");
    expect(row).toHaveClass("hover:bg-primary-light/60");
  });

  it("renders a coherent English list through the same provider", async () => {
    setAdminLang("en");
    renderListPage();

    expect((await screen.findAllByText("Chair")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Draft").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("DRAFT")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New product" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Manage product details, SKUs, pricing, media, and storefront presentation.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Edit/ })).toBeInTheDocument();
  });
});

/**
 * Bulk selection and bulk delete: per-row checkboxes, select-all with an
 * indeterminate state, the bulk bar, the confirm dialog, and honest
 * partial-failure reporting (rows with order/stock history cannot be deleted).
 */
describe("AdminProductsPage bulk delete", () => {
  beforeEach(() => {
    setAdminLang("zh");
    navState.searchParams = "";
    permState.canManage = true;
    deleteProduct.mockReset().mockResolvedValue({ ok: true });
    bulkSetProductStatus.mockReset().mockResolvedValue({ updated: 0, notFound: 0 });
    bulkSetPdpBanner.mockReset();
    listProducts.mockReset().mockResolvedValue({
      items: [ROW, ROW2],
      total: 2,
      page: 1,
      pageSize: 20,
    } satisfies Paged<AdminProduct>);
    listCategories.mockReset().mockResolvedValue([]);
    productCounts.mockReset().mockResolvedValue({
      status: { all: 2, active: 0, draft: 2, disabled: 0 },
      attention: {
        missing_media: 0,
        no_priced_sku: 0,
        incomplete_shipping: 0,
        stale_draft: 0,
        low_stock: 0,
      },
    });
    deleteProduct.mockReset().mockResolvedValue({ ok: true });
  });

  afterEach(cleanup);

  it("applies a custom banner only to selected products", async () => {
    bulkSetPdpBanner.mockResolvedValue({ updated: 1, notFound: 0 });
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "选择 Chair" }));
    await user.click(screen.getByRole("button", { name: "活动横幅" }));
    const dialog = screen.getByRole("dialog", { name: "批量配置活动横幅" });
    expect(within(dialog).getByText("当前：全部关闭")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "横幅文案" }), "Weekend offer");
    await user.click(within(dialog).getByRole("button", { name: "应用横幅" }));
    await waitFor(() => expect(bulkSetPdpBanner).toHaveBeenCalledWith(["p1"], {
      text: "Weekend offer", background: "#a85238", textColor: null,
      countdownEnabled: false,
    }));
    expect(await screen.findByText("已更新 1 个商品的活动横幅")).toBeVisible();
  });

  it("shows the all-off countdown state and switches it on with the applied banner", async () => {
    bulkSetPdpBanner.mockResolvedValue({ updated: 1, notFound: 0 });
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "选择 Chair" }));
    await user.click(screen.getByRole("button", { name: "活动横幅" }));
    const dialog = screen.getByRole("dialog", { name: "批量配置活动横幅" });
    const countdownSwitch = within(dialog).getByRole("switch", {
      name: "每日倒计时（每天 23:59 截止）",
    });
    expect(countdownSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(dialog).getByText("当前：全部关闭")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "横幅文案" }), "Weekend offer");
    await user.click(countdownSwitch);
    expect(countdownSwitch).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByTestId("pdp-banner-countdown")).toBeInTheDocument();
    expect(within(dialog).getByTestId("pdp-banner-countdown").textContent)
      .not.toMatch(/ends in/i);
    await user.click(within(dialog).getByRole("button", { name: "应用横幅" }));

    await waitFor(() => expect(bulkSetPdpBanner).toHaveBeenCalledWith(["p1"], {
      text: "Weekend offer", background: "#a85238", textColor: null,
      countdownEnabled: true,
    }));
  });

  it("shows a mixed countdown state and preserves it when the switch is untouched", async () => {
    listProducts.mockResolvedValueOnce({
      items: [
        { ...ROW, pdpBannerCountdownEnabled: false },
        { ...ROW2, pdpBannerCountdownEnabled: true },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    } satisfies Paged<AdminProduct>);
    bulkSetPdpBanner.mockResolvedValue({ updated: 2, notFound: 0 });
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "活动横幅" }));
    const dialog = screen.getByRole("dialog", { name: "批量配置活动横幅" });
    expect(within(dialog).getByText("当前：部分开启（1/2）")).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", {
      name: "每日倒计时（每天 23:59 截止）",
    })).toHaveAttribute("aria-checked", "mixed");

    await user.type(within(dialog).getByRole("textbox", { name: "横幅文案" }), "Weekend offer");
    await user.click(within(dialog).getByRole("button", { name: "应用横幅" }));
    await waitFor(() => expect(bulkSetPdpBanner).toHaveBeenCalledWith(["p1", "p2"], {
      text: "Weekend offer", background: "#a85238", textColor: null,
    }));
  });

  it("toggles a mixed countdown to all on first and all off on the second click", async () => {
    listProducts.mockResolvedValueOnce({
      items: [
        { ...ROW, pdpBannerCountdownEnabled: false },
        { ...ROW2, pdpBannerCountdownEnabled: true },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    } satisfies Paged<AdminProduct>);
    bulkSetPdpBanner.mockResolvedValue({ updated: 2, notFound: 0 });
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "活动横幅" }));
    const dialog = screen.getByRole("dialog", { name: "批量配置活动横幅" });
    const countdownSwitch = within(dialog).getByRole("switch", {
      name: "每日倒计时（每天 23:59 截止）",
    });
    expect(countdownSwitch).toHaveAttribute("aria-checked", "mixed");
    await user.click(countdownSwitch);
    expect(countdownSwitch).toHaveAttribute("aria-checked", "true");
    await user.click(countdownSwitch);
    expect(countdownSwitch).toHaveAttribute("aria-checked", "false");

    await user.type(within(dialog).getByRole("textbox", { name: "横幅文案" }), "Weekend offer");
    await user.click(within(dialog).getByRole("button", { name: "应用横幅" }));
    await waitFor(() => expect(bulkSetPdpBanner).toHaveBeenCalledWith(["p1", "p2"], {
      text: "Weekend offer", background: "#a85238", textColor: null,
      countdownEnabled: false,
    }));
  });

  it("clears banners without requiring copy and keeps API failures visible for retry", async () => {
    bulkSetPdpBanner.mockReset().mockRejectedValueOnce(new Error("Banner write failed"))
      .mockResolvedValueOnce({ updated: 2, notFound: 0 });
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "活动横幅" }));
    const dialog = screen.getByRole("dialog", { name: "批量配置活动横幅" });
    await user.click(within(dialog).getByRole("button", { name: "清除横幅" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Banner write failed");
    await user.click(within(dialog).getByRole("button", { name: "清除横幅" }));
    await waitFor(() => expect(bulkSetPdpBanner).toHaveBeenLastCalledWith(["p1", "p2"], null));
    expect(await screen.findByText("已清除 2 个商品的活动横幅")).toBeVisible();
  });

  it("selects individual rows and shows the bulk bar with the count", async () => {
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "选择 Chair" }));

    expect(screen.getByRole("checkbox", { name: "选择 Chair" })).toBeChecked();
    expect(screen.getByText("已选 1 项")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "批量删除" })).toBeInTheDocument();
  });

  it("selects every row on the page and shows the indeterminate state", async () => {
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");

    const selectAll = screen.getByRole("checkbox", { name: "全选本页" });
    await user.click(selectAll);

    expect(screen.getByRole("checkbox", { name: "选择 Chair" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 Shelf" })).toBeChecked();
    expect(screen.getByText("已选 2 项")).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "选择 Chair" }));
    expect(selectAll).not.toBeChecked();
    expect((selectAll as HTMLInputElement).indeterminate).toBe(true);
  });

  it("bulk deletes the selected products after confirmation and reports success", async () => {
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量删除" }));

    const dialog = screen.getByRole("dialog", { name: "批量删除商品" });
    expect(
      within(dialog).getByText(/将永久删除选中的 2 个商品/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() => expect(deleteProduct).toHaveBeenCalledTimes(2));
    expect(deleteProduct).toHaveBeenCalledWith("p1");
    expect(deleteProduct).toHaveBeenCalledWith("p2");
    expect(await screen.findByText("已删除 2 个商品。")).toBeInTheDocument();
    // The list refetches for server truth after the batch.
    await waitFor(() =>
      expect(listProducts.mock.calls.length).toBeGreaterThan(1),
    );
  });

  it("keeps failed rows and reports them by name when part of the batch fails", async () => {
    const user = userEvent.setup();
    deleteProduct.mockImplementation((id: string) =>
      id === "p1"
        ? Promise.resolve({ ok: true })
        : Promise.reject(new Error("Foreign key constraint failed")),
    );
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量删除" }));
    const dialog = screen.getByRole("dialog", { name: "批量删除商品" });
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    expect(
      await screen.findByText(/已删除 1 个；1 个未删除：/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Shelf：Foreign key constraint failed"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(listProducts.mock.calls.length).toBeGreaterThan(1),
    );
  });

  it("clears the selection from the bulk bar", async () => {
    const user = userEvent.setup();
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    expect(screen.getByText("已选 2 项")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "清除选择" }));

    expect(screen.queryByText(/已选 \d+ 项/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "选择 Chair" }),
    ).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "全选本页" })).not.toBeChecked();
  });

  it("hides selection controls without PRODUCT_MANAGE", async () => {
    permState.canManage = false;
    renderListPage();
    await screen.findAllByText("Chair");

    expect(
      screen.queryByRole("checkbox", { name: "全选本页" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "选择 Chair" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "批量删除" }),
    ).not.toBeInTheDocument();
  });

  it("maps a 409 delete block to a readable reason for a single delete", async () => {
    const user = userEvent.setup();
    deleteProduct.mockRejectedValue(
      new AdminApiError("Conflict", 409, { code: "PRODUCT_HAS_HISTORY" }),
    );
    renderListPage();
    const table = await screen.findByRole("table", { name: "商品" });
    const row = within(table)
      .getByText("Chair", { selector: 'span[title="Chair"]' })
      .closest("tr");
    expect(row).not.toBeNull();

    await user.click(within(row!).getByRole("button", { name: "更多操作" }));
    await user.click(within(row!).getByRole("button", { name: "删除" }));
    const dialog = screen.getByRole("dialog", { name: "删除商品" });
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    expect(
      await screen.findByText("该商品有库存流水或订单记录，无法删除；请改为下架。"),
    ).toBeInTheDocument();
  });

  it("reports a blocked batch delete with the readable reason per row", async () => {
    const user = userEvent.setup();
    deleteProduct.mockRejectedValue(
      new AdminApiError("Conflict", 409, { code: "PRODUCT_HAS_HISTORY" }),
    );
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量删除" }));
    const dialog = screen.getByRole("dialog", { name: "批量删除商品" });
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    expect(
      await screen.findByText(/已删除 0 个；2 个未删除：/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Chair：该商品有库存流水或订单记录，无法删除；请改为下架。"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Shelf：该商品有库存流水或订单记录，无法删除；请改为下架。"),
    ).toBeInTheDocument();
  });

  it("bulk unpublishes the selected products after confirmation", async () => {
    const user = userEvent.setup();
    bulkSetProductStatus.mockResolvedValue({ updated: 2, notFound: 0 });
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量下架" }));

    const dialog = screen.getByRole("dialog", { name: "批量下架商品" });
    expect(
      within(dialog).getByText(/将把选中的 2 个商品设为下架/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "下架" }));

    await waitFor(() =>
      expect(bulkSetProductStatus).toHaveBeenCalledWith(
        ["p1", "p2"],
        "DISABLED",
      ),
    );
    expect(await screen.findByText("已下架 2 个商品。")).toBeInTheDocument();
  });

  it("shows a published slug conflict for a rejected bulk publish without a success report", async () => {
    const user = userEvent.setup();
    bulkSetProductStatus.mockRejectedValue(new AdminApiError("Publication conflict", 409, undefined, { code: "PRODUCT_SLUG_CONFLICT" }));
    renderListPage();
    await screen.findAllByText("Chair");
    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量上架" }));
    const dialog = screen.getByRole("dialog", { name: "批量上架商品" });
    await user.click(within(dialog).getByRole("button", { name: "上架" }));

    expect(await screen.findByText(/已上架商品/)).toBeInTheDocument();
    expect(screen.queryByText("已上架 2 个商品。")).not.toBeInTheDocument();
  });

  it("bulk publishes the selected products and reports rows that vanished", async () => {
    const user = userEvent.setup();
    bulkSetProductStatus.mockResolvedValue({ updated: 1, notFound: 1 });
    renderListPage();
    await screen.findAllByText("Chair");

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }));
    await user.click(screen.getByRole("button", { name: "批量上架" }));

    const dialog = screen.getByRole("dialog", { name: "批量上架商品" });
    expect(
      within(dialog).getByText(/将把选中的 2 个商品设为上架/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "上架" }));

    await waitFor(() =>
      expect(bulkSetProductStatus).toHaveBeenCalledWith(["p1", "p2"], "ACTIVE"),
    );
    expect(await screen.findByText("已上架 1 个商品。")).toBeInTheDocument();
    expect(
      screen.getByText("其中 1 个商品已不存在，未处理。"),
    ).toBeInTheDocument();
  });
});
