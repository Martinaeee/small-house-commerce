import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import type { AdminProduct, AdminSku, Paged } from "@/lib/admin-api";
import InventoryPage from "./page";

const state = vi.hoisted(() => ({ canAdjust: true, query: "" }));
const api = vi.hoisted(() => ({
  listProducts: vi.fn(),
  adjustStock: vi.fn(),
  updateSkuStage: vi.fn(),
  updateSkuStageBatch: vi.fn(),
  createStockPlan: vi.fn(),
  updateStockPlan: vi.fn(),
  cancelStockPlan: vi.fn(),
  receiveStockPlan: vi.fn(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/admin/inventory",
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock("@/components/admin/AdminAuthProvider", () => ({
  useAdminAuth: () => ({ hasPermission: () => state.canAdjust }),
}));
vi.mock("@/lib/admin-api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/admin-api")>(),
  adminApi: api,
}));

function sku(id: string, isBundle: boolean): AdminSku {
  return {
    id,
    skuCode: isBundle ? "SET-1" : "CHAIR-1",
    status: "ACTIVE",
    isBundle,
    bundleVersion: isBundle ? 1 : 0,
    supplierId: null,
    price: "2499",
    compareAtPrice: null,
    supplierSku: null,
    supplierCost: null,
    costCurrency: null,
    landedCost: null,
    productWidth: null,
    productHeight: null,
    productDepth: null,
    productWeight: null,
    packageWidth: null,
    packageHeight: null,
    packageDepth: null,
    packageWeight: null,
    volumetricWeight: null,
    onHand: isBundle ? 99 : 8,
    reserved: isBundle ? 77 : 2,
    availableInventory: isBundle ? 3 : 6,
  };
}

const product: AdminProduct = {
  id: "p1",
  name: "Dining furniture",
  slug: "dining-furniture",
  productCode: "P-000001",
  description: null,
  tagline: null,
  categoryId: "c1",
  status: "ACTIVE",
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
  createdAt: "2026-10-16T00:00:00.000Z",
  updatedAt: "2026-10-16T00:00:00.000Z",
  catalogGraphVersion: 0,
  defaultDisplayVariantId: null,
  images: [
    { id: "video", url: "/uploads/chair.mp4", type: "VIDEO", altText: null, sortOrder: 0 },
    { id: "scene", url: "/uploads/dining-scene.jpg", type: "IMAGE", altText: null, sortOrder: 1, isScene: true },
    { id: "photo", url: "/uploads/chair-main.jpg", type: "IMAGE", altText: null, sortOrder: 2 },
  ],
  detailBlocks: [],
  variants: [
    { id: "vb", name: "Dining set", position: 0, sku: sku("bundle-sku", true) },
    { id: "vc", name: "Chair", position: 1, sku: sku("chair-sku", false) },
  ],
};

const singleProduct: AdminProduct = {
  ...product,
  id: "p2",
  name: "Side table",
  slug: "side-table",
  productCode: "P-000002",
  images: [],
  variants: [{
    id: "vt",
    name: "Oak",
    position: 0,
    sku: { ...sku("table-sku", false), skuCode: "TABLE-1" },
  }],
};

function showProducts(items: AdminProduct[]) {
  api.listProducts.mockResolvedValue({
    items, total: items.length, page: 1, pageSize: 20,
  } satisfies Paged<AdminProduct>);
}

function renderPage() {
  return render(<AdminI18nProvider><InventoryPage /></AdminI18nProvider>);
}

async function expandProduct(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", {
    name: "Expand variants for Dining furniture",
  }));
}

describe("Grouped inventory", () => {
  beforeEach(() => {
    setAdminLang("en");
    state.canAdjust = true;
    state.query = "";
    router.replace.mockReset();
    api.listProducts.mockReset();
    showProducts([product]);
    api.adjustStock.mockReset().mockResolvedValue({ onHand: 9, reserved: 2, available: 7 });
    api.updateSkuStage.mockReset().mockResolvedValue({
      skuId: "table-sku",
      salesStage: "TRIAL",
      trialOrderLimit: 20,
      expectedArrivalDate: "2027-01-10",
    });
    api.updateSkuStageBatch.mockReset().mockResolvedValue([]);
    api.createStockPlan.mockReset().mockResolvedValue({ id: "plan-new" });
    api.updateStockPlan.mockReset().mockResolvedValue({ id: "plan-1" });
    api.cancelStockPlan.mockReset().mockResolvedValue({ id: "plan-1" });
    api.receiveStockPlan.mockReset().mockResolvedValue({ id: "plan-1" });
  });
  afterEach(cleanup);

  it("starts with one collapsed product instead of flat SKU rows", async () => {
    renderPage();
    const toggle = await screen.findByRole("button", {
      name: "Expand variants for Dining furniture",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByText("Dining furniture")).toHaveLength(1);
    expect(within(toggle).getByText("2 variants")).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "SET-1" })).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "CHAIR-1" })).not.toBeInTheDocument();
  });

  it("expands and collapses variants with the keyboard without fetching again", async () => {
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole("button", {
      name: "Expand variants for Dining furniture",
    });
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("cell", { name: "SET-1" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "CHAIR-1" })).toBeVisible();
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("cell", { name: "CHAIR-1" })).not.toBeInTheDocument();
    expect(api.listProducts).toHaveBeenCalledTimes(1);
  });

  it("shows a single-variant product directly without an expansion step", async () => {
    showProducts([product, singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    expect(within(row).getByText("Side table")).toBeInTheDocument();
    expect(within(row).getByText("Oak")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Adjust" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /variants for Side table/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "CHAIR-1" })).not.toBeInTheDocument();
  });

  it("uses a real product photo instead of video or scene media for the thumbnail", async () => {
    renderPage();
    const image = await screen.findByRole("img", { name: "Dining furniture" });
    expect(image).toHaveAttribute("src", "/_next/image?url=%2Fuploads%2Fchair-main.jpg&w=96&q=75");
  });

  it("keeps the product usable when its thumbnail fails to load", async () => {
    renderPage();
    fireEvent.error(await screen.findByRole("img", { name: "Dining furniture" }));
    expect(screen.queryByRole("img", { name: "Dining furniture" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand variants for Dining furniture" })).toBeEnabled();
  });

  it("falls back to the variant card cover when the product has no shared gallery", async () => {
    showProducts([{
      ...singleProduct,
      images: [],
      variants: [{
        ...singleProduct.variants[0],
        cardMedia: {
          cover: { type: "IMAGE", url: "/uploads/catalog/2026/cover.webp", altText: "Oak cover" },
          hover: null,
        },
      }],
    }]);
    renderPage();
    const image = await screen.findByRole("img", { name: "Side table" });
    expect(image).toHaveAttribute(
      "src",
      "/_next/image?url=%2Fuploads%2Fcatalog%2F2026%2Fcover.webp&w=96&q=75",
    );
  });

  it("summarises a collapsed multi-variant product across the table columns", async () => {
    showProducts([{
      ...product,
      variants: [
        {
          ...product.variants[0],
          cardMedia: {
            cover: { type: "IMAGE", url: "/uploads/catalog/2026/set.webp", altText: "Set cover" },
            hover: null,
          },
          sku: { ...product.variants[0]!.sku!, price: "2499", salesStage: "TRIAL", trialOrderLimit: 100, sellableInventory: 100, availableInventory: 0 },
        },
        {
          ...product.variants[1],
          cardMedia: {
            cover: { type: "IMAGE", url: "/uploads/catalog/2026/chair.webp", altText: "Chair cover" },
            hover: null,
          },
          sku: { ...product.variants[1]!.sku!, price: "1999", salesStage: "ON_SALE", sellableInventory: 6, availableInventory: 6 },
        },
      ],
    }]);
    renderPage();
    const headerRow = (await screen.findByRole("button", { name: "Expand variants for Dining furniture" })).closest("tr")!;
    expect(within(headerRow).getByText("2 个 SKU")).toBeVisible();
    expect(within(headerRow).getByText("₱1,999.00 – ₱2,499.00")).toBeVisible();
    expect(within(headerRow).getByText("测品")).toBeVisible();
    expect(within(headerRow).getByText("正式销售")).toBeVisible();
    expect(within(headerRow).getByText("6", { selector: "strong" })).toBeVisible();
    // Bundle rows are excluded from the aggregate stock / sellable figures.
    expect(within(headerRow).getAllByText("6")).toHaveLength(2);
    expect(within(headerRow).getByRole("button", { name: "展开 SKU" })).toBeVisible();
  });

  it("makes available stock the emphasized quantity, not physical on-hand stock", async () => {
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    expect(within(row).getByText("6", { selector: "strong" })).toBeVisible();
    expect(within(row).getByText(/On hand 8/)).toHaveTextContent("Reserved 2");
    expect(within(row).queryByText("8", { selector: "strong" })).not.toBeInTheDocument();
  });

  it("marks zero available stock as out of stock even when on-hand stock is positive", async () => {
    showProducts([{
      ...singleProduct,
      variants: [{
        ...singleProduct.variants[0],
        sku: { ...sku("table-sku", false), skuCode: "TABLE-1", onHand: 2, reserved: 2, availableInventory: 0 },
      }],
    }]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    expect(within(row).getByText("0", { selector: "strong" })).toBeVisible();
    expect(within(row).getByText("Out of stock")).toBeVisible();
  });

  it.each(["Dining", "CHAIR-1"])("automatically expands matching variants for search %s", async (search) => {
    state.query = `search=${search}`;
    renderPage();
    expect(await screen.findByRole("cell", { name: "CHAIR-1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse variants for Dining furniture" })).toHaveAttribute("aria-expanded", "true");
    if (search === "CHAIR-1") {
      expect(screen.queryByRole("cell", { name: "SET-1" })).not.toBeInTheDocument();
    }
  });

  it("shows Bundle availability without physical figures or an adjustment control", async () => {
    const user = userEvent.setup();
    renderPage();
    await expandProduct(user);
    const row = screen.getByRole("cell", { name: "SET-1" }).closest("tr")!;
    expect(within(row).getByText("Component-derived stock")).toBeInTheDocument();
    expect(within(row).getByText("3", { selector: "strong" })).toBeVisible();
    expect(within(row).queryByText(/On hand|Reserved|^99$|^77$/)).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Adjust" })).not.toBeInTheDocument();
  });

  it("keeps physical adjustment incremental and immediately updates available stock", async () => {
    const user = userEvent.setup();
    renderPage();
    await expandProduct(user);
    const row = screen.getByRole("cell", { name: "CHAIR-1" }).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("spinbutton", { name: /^Quantity/ }), "1");
    await user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), "Stock count");
    await user.click(within(dialog).getByRole("button", { name: "Adjust" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("on hand 9");
    expect(api.adjustStock).toHaveBeenCalledWith({ skuId: "chair-sku", quantity: 1, reason: "Stock count" });
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(row).getByText("7", { selector: "strong" })).toBeVisible();
    expect(within(row).getByText(/On hand 9/)).toHaveTextContent("Reserved 2");
    expect(screen.getByRole("button", { name: "Collapse variants for Dining furniture" })).toHaveAttribute("aria-expanded", "true");
  });

  it("expands full help below each adjustment field without submitting the form", async () => {
    const user = userEvent.setup();
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog");
    const quantityHelp = within(dialog).getByRole("button", { name: "Quantity help" });
    expect(quantityHelp).toHaveAttribute("aria-expanded", "false");
    await user.click(quantityHelp);
    expect(quantityHelp).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog).getByText(/不是目标总库存/)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Reason help" }));
    expect(within(dialog).getByText(/必填，写清调整原因/)).toBeVisible();
    expect(api.adjustStock).not.toHaveBeenCalled();
    await user.click(quantityHelp);
    expect(within(dialog).getByText(/不是目标总库存/)).not.toBeVisible();
  });

  it.each(["0", "1.5", "1000001"])("rejects invalid adjustment quantity %s", async (quantity) => {
    const user = userEvent.setup();
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("spinbutton", { name: /^Quantity/ }), quantity);
    await user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), "Stock count");
    await user.click(within(dialog).getByRole("button", { name: "Adjust" }));
    expect(within(dialog).getByRole("alert")).toBeVisible();
    expect(api.adjustStock).not.toHaveBeenCalled();
  });

  it("keeps negative quantities as removals rather than target stock", async () => {
    const user = userEvent.setup();
    api.adjustStock.mockResolvedValue({ onHand: 6, reserved: 2, available: 4 });
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("spinbutton", { name: /^Quantity/ }), "-2");
    await user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), "Damaged items");
    await user.click(within(dialog).getByRole("button", { name: "Adjust" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("available 4");
    expect(api.adjustStock).toHaveBeenCalledWith({ skuId: "table-sku", quantity: -2, reason: "Damaged items" });
  });

  it("keeps the reason required", async () => {
    const user = userEvent.setup();
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Adjust" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("spinbutton", { name: /^Quantity/ }), "5");
    await user.click(within(dialog).getByRole("button", { name: "Adjust" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Reason is required.");
    expect(api.adjustStock).not.toHaveBeenCalled();
  });

  it("keeps adjustment controls absent when the role cannot adjust stock", async () => {
    state.canAdjust = false;
    const user = userEvent.setup();
    renderPage();
    await expandProduct(user);
    expect(screen.getByRole("cell", { name: "CHAIR-1" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Adjust" })).not.toBeInTheDocument();
  });

  it("shows the sales stage, incoming plan, waiting demand and sellable quota", async () => {
    showProducts([{
      ...singleProduct,
      variants: [{
        ...singleProduct.variants[0],
        sku: {
          ...sku("table-sku", false),
          skuCode: "TABLE-1",
          qianyiSkuCode: "QY-001",
          salesStage: "PROCURING",
          sellableInventory: 90,
          openPlanQuantity: 100,
          activeQuotaRemaining: 10,
          stockPlans: [{
            id: "plan-1",
            skuId: "table-sku",
            kind: "PURCHASE",
            quantity: 100,
            receivedQuantity: 20,
            remainingQuantity: 80,
            expectedArrivalDate: "2027-01-15",
            status: "PARTIALLY_RECEIVED",
            note: null,
            qianyiPurchaseOrderNo: null,
            createdBy: null,
            createdAt: "2026-12-31T00:00:00.000Z",
            updatedAt: "2026-12-31T00:00:00.000Z",
          }],
        },
      }],
    }]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    expect(within(row).getByText("采购备货")).toBeVisible();
    expect(within(row).getByText("QY-001")).toBeVisible();
    expect(within(row).getByTestId("sellable-table-sku")).toHaveTextContent("90");
    expect(within(row).getByText("在途 100（1 单）")).toBeVisible();
    expect(within(row).getByText("待货订单 10")).toBeVisible();
    expect(within(row).getByText("预计到货 2027-01-15")).toBeVisible();
  });

  it("confirms a trial stage with an order limit from the stage dialog", async () => {
    const user = userEvent.setup();
    showProducts([singleProduct]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "阶段" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("销售阶段"), "TRIAL");
    await user.type(within(dialog).getByLabelText("测品接单额度"), "20");
    fireEvent.change(within(dialog).getByLabelText("预计到货日期（可选）"), {
      target: { value: "2027-01-10" },
    });
    await user.click(within(dialog).getByRole("button", { name: "保存阶段" }));
    expect(api.updateSkuStage).toHaveBeenCalledWith("table-sku", {
      salesStage: "TRIAL",
      trialOrderLimit: 20,
      expectedArrivalDate: "2027-01-10",
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent("销售阶段已更新");
  });

  it("receives, registers and cancels stock plans from the plan dialog", async () => {
    const user = userEvent.setup();
    const basePlan = {
      skuId: "table-sku",
      note: null,
      qianyiPurchaseOrderNo: null,
      createdBy: null,
      createdAt: "2026-12-31T00:00:00.000Z",
      updatedAt: "2026-12-31T00:00:00.000Z",
    };
    showProducts([{
      ...singleProduct,
      variants: [{
        ...singleProduct.variants[0],
        sku: {
          ...sku("table-sku", false),
          skuCode: "TABLE-1",
          salesStage: "RESTOCKING",
          sellableInventory: 110,
          openPlanQuantity: 110,
          stockPlans: [
            {
              ...basePlan,
              id: "plan-1",
              kind: "PURCHASE",
              quantity: 100,
              receivedQuantity: 20,
              remainingQuantity: 80,
              expectedArrivalDate: "2027-01-15",
              status: "PARTIALLY_RECEIVED",
            },
            {
              ...basePlan,
              id: "plan-2",
              kind: "REPLENISHMENT",
              quantity: 30,
              receivedQuantity: 0,
              remainingQuantity: 30,
              expectedArrivalDate: "2027-02-01",
              status: "CONFIRMED",
            },
          ],
        },
      }],
    }]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "计划" }));
    const dialog = screen.getByRole("dialog");

    // Receive the remaining 80 units of the first plan.
    const purchase = within(dialog).getByText(/采购 100 件/).closest("li")!;
    await user.click(within(purchase).getByRole("button", { name: "到货" }));
    expect(within(dialog).getByLabelText("本次到货数量")).toHaveValue(80);
    await user.click(within(dialog).getByRole("button", { name: "确认到货" }));
    expect(api.receiveStockPlan).toHaveBeenCalledWith("plan-1", 80);
    expect(await within(dialog).findByRole("status")).toHaveTextContent("已确认到货");

    // Cancel the untouched replenishment plan.
    const replenishment = within(dialog).getByText(/补货 30 件/).closest("li")!;
    await user.click(within(replenishment).getByRole("button", { name: "取消计划" }));
    expect(api.cancelStockPlan).toHaveBeenCalledWith("plan-2");
    expect(await within(dialog).findByText("计划已取消")).toBeVisible();

    // Register a new plan.
    await user.type(within(dialog).getByLabelText("计划数量"), "50");
    fireEvent.change(within(dialog).getByLabelText("预计到货日期"), {
      target: { value: "2027-02-01" },
    });
    await user.type(within(dialog).getByLabelText("备注（可选）"), "new batch");
    await user.click(within(dialog).getByRole("button", { name: "登记计划" }));
    expect(api.createStockPlan).toHaveBeenCalledWith("table-sku", {
      kind: "REPLENISHMENT",
      quantity: 50,
      expectedArrivalDate: "2027-02-01",
      note: "new batch",
    });
  });

  it("blocks switching an unbound SKU to ON_SALE in the stage dialog", async () => {
    const user = userEvent.setup();
    showProducts([{
      ...singleProduct,
      variants: [{
        ...singleProduct.variants[0],
        sku: {
          ...sku("table-sku", false),
          skuCode: "TABLE-1",
          salesStage: "TRIAL",
          trialOrderLimit: 100,
        },
      }],
    }]);
    renderPage();
    const row = (await screen.findByRole("cell", { name: "TABLE-1" })).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "阶段" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("option", { name: /正式销售/ })).toBeDisabled();
    expect(within(dialog).getByTestId("stage-qianyi-hint")).toBeVisible();
  });

  it("selects non-bundle SKUs and applies a batch stage change", async () => {
    const user = userEvent.setup();
    showProducts([product]);
    api.updateSkuStageBatch.mockResolvedValue([
      { skuId: "chair-sku", ok: true, salesStage: "TRIAL", trialOrderLimit: 100, expectedArrivalDate: null },
    ]);
    renderPage();
    await expandProduct(user);

    // Product header checkbox selects every SKU of the product that can be adjusted.
    const productCheckbox = screen.getByTestId("select-product-p1");
    await user.click(productCheckbox);
    expect(screen.getByTestId("inventory-batch-bar")).toHaveTextContent("已选 1 个 SKU");
    expect(screen.getByTestId("select-sku-bundle-sku")).toBeDisabled();
    expect(screen.getByTestId("select-sku-chair-sku")).toBeChecked();

    await user.click(screen.getByRole("button", { name: "批量调整阶段" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("测品接单额度"), "100");
    await user.click(within(dialog).getByRole("button", { name: "应用到 1 个 SKU" }));
    expect(api.updateSkuStageBatch).toHaveBeenCalledWith(["chair-sku"], {
      salesStage: "TRIAL",
      trialOrderLimit: 100,
      expectedArrivalDate: null,
    });
    expect(await within(dialog).findByTestId("batch-stage-result")).toHaveTextContent("成功 1 个");
  });

  it("select-all picks only the adjustable SKUs on the page and reports batch failures", async () => {
    const user = userEvent.setup();
    showProducts([product]);
    api.updateSkuStageBatch.mockResolvedValue([
      { skuId: "chair-sku", ok: false, error: "请先绑定千易 SKU 后再调整为正式销售阶段" },
    ]);
    renderPage();
    await expandProduct(user);
    await user.click(screen.getByTestId("select-all-skus"));
    expect(screen.getByTestId("inventory-batch-bar")).toHaveTextContent("已选 1 个 SKU");

    await user.click(screen.getByRole("button", { name: "批量调整阶段" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("销售阶段"), "ON_SALE");
    expect(within(dialog).getByTestId("batch-on-sale-hint")).toHaveTextContent("1 个未绑定千易 SKU");
    await user.click(within(dialog).getByRole("button", { name: "应用到 1 个 SKU" }));
    expect(api.updateSkuStageBatch).toHaveBeenCalledWith(["chair-sku"], {
      salesStage: "ON_SALE",
      trialOrderLimit: null,
      expectedArrivalDate: null,
    });
    const result = await within(dialog).findByTestId("batch-stage-result");
    expect(result).toHaveTextContent("成功 0 个");
    expect(result).toHaveTextContent("失败 1 个");
    expect(result).toHaveTextContent("CHAIR-1");
  });
});
