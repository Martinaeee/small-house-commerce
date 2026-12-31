import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import type { AdminSupplier } from "@/lib/admin-api";
import {
  ProductProcurementPanel,
  type ProcurementSkuRow,
} from "./ProductProcurementPanel";

const createSupplier = vi.fn();
const updateSupplier = vi.fn();

vi.mock("@/lib/admin-api", () => ({
  adminApi: {
    createSupplier: (...args: unknown[]) => createSupplier(...args),
    updateSupplier: (...args: unknown[]) => updateSupplier(...args),
  },
}));

function supplier(overrides: Partial<AdminSupplier> & Pick<AdminSupplier, "id" | "name">): AdminSupplier {
  return {
    contact: null,
    sourcePlatform: null,
    supplierUrl: null,
    currency: null,
    status: "ACTIVE",
    createdAt: "2026-12-31T00:00:00.000Z",
    updatedAt: "2026-12-31T00:00:00.000Z",
    ...overrides,
  };
}

const SUPPLIERS: AdminSupplier[] = [
  supplier({ id: "sup-1", name: "Acme Factory", supplierUrl: "https://acme.example" }),
  supplier({ id: "sup-2", name: "Best Wood" }),
];

function rowsFixture(): ProcurementSkuRow[] {
  return [
    {
      key: "k1",
      skuCode: "SH-1",
      label: "Walnut / Queen",
      supplierId: "sup-1",
      supplierCost: 100,
      landedCost: 150,
      costCurrency: "PHP",
    },
    {
      key: "k2",
      skuCode: "SH-2",
      label: "Oak / King",
      supplierId: "sup-1",
      supplierCost: 100,
      landedCost: 150,
      costCurrency: "PHP",
    },
  ];
}

function Harness({
  initialRows = rowsFixture(),
  initialSuppliers = SUPPLIERS,
}: {
  initialRows?: ProcurementSkuRow[];
  initialSuppliers?: AdminSupplier[];
}) {
  const [rows, setRows] = useState(initialRows);
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  return (
    <AdminI18nProvider>
      <ProductProcurementPanel
        rows={rows}
        suppliers={suppliers}
        onSuppliersChange={setSuppliers}
        onPatchSku={(key, patch) =>
          setRows((current) =>
            current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
          )
        }
      />
    </AdminI18nProvider>
  );
}

describe("ProductProcurementPanel", () => {
  beforeEach(() => {
    setAdminLang("zh");
    createSupplier.mockReset();
    updateSupplier.mockReset();
  });
  afterEach(cleanup);

  it("writes the unified supplier and unified factory price to every SKU row", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.selectOptions(screen.getByLabelText("供应商"), "sup-2");
    expect(screen.getByLabelText("供应商 SH-1")).toHaveValue("sup-2");
    expect(screen.getByLabelText("供应商 SH-2")).toHaveValue("sup-2");

    const factory = screen.getByLabelText("统一出厂价");
    await user.clear(factory);
    await user.type(factory, "88.5");
    expect(screen.getByLabelText("出厂价 SH-1")).toHaveValue("88.5");
    expect(screen.getByLabelText("出厂价 SH-2")).toHaveValue("88.5");
  });

  it("lets one SKU carry a different factory price without touching the other", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const firstRowPrice = screen.getByLabelText("出厂价 SH-1");
    await user.clear(firstRowPrice);
    await user.type(firstRowPrice, "120");

    expect(screen.getByLabelText("出厂价 SH-1")).toHaveValue("120");
    expect(screen.getByLabelText("出厂价 SH-2")).toHaveValue("100");
    expect(screen.getByLabelText("统一出厂价")).toHaveAttribute(
      "placeholder",
      "各 SKU 不同",
    );
  });

  it("shows the mixed state when SKUs point at different suppliers", () => {
    const rows = rowsFixture();
    rows[1]!.supplierId = "sup-2";
    render(<Harness initialRows={rows} />);

    expect(screen.getByRole("option", { name: "各 SKU 不同" })).toBeInTheDocument();
    expect(screen.getByLabelText("采购链接")).toBeDisabled();
  });

  it("saves the purchase link onto the selected supplier record", async () => {
    const user = userEvent.setup();
    updateSupplier.mockResolvedValue(
      supplier({
        id: "sup-1",
        name: "Acme Factory",
        supplierUrl: "https://acme.example/new",
      }),
    );
    render(<Harness />);

    const link = screen.getByLabelText("采购链接");
    await user.clear(link);
    await user.type(link, "https://acme.example/new");
    await user.click(screen.getByRole("button", { name: "保存链接" }));

    await waitFor(() =>
      expect(updateSupplier).toHaveBeenCalledWith("sup-1", {
        supplierUrl: "https://acme.example/new",
      }),
    );
    expect(await screen.findByRole("button", { name: "已保存" })).toBeInTheDocument();
  });

  it("rejects a purchase link without http(s) before calling the API", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const link = screen.getByLabelText("采购链接");
    await user.clear(link);
    await user.type(link, "acme.example/new");
    await user.click(screen.getByRole("button", { name: "保存链接" }));

    expect(
      await screen.findByText("采购链接需以 http:// 或 https:// 开头"),
    ).toBeInTheDocument();
    expect(updateSupplier).not.toHaveBeenCalled();
  });

  it("creates a supplier inline and assigns it to every SKU row", async () => {
    const user = userEvent.setup();
    createSupplier.mockResolvedValue(
      supplier({
        id: "sup-3",
        name: "New Mill",
        supplierUrl: "https://mill.example",
      }),
    );
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "新建供应商" }));
    await user.type(screen.getByLabelText("供应商名称"), "New Mill");
    const linkFields = screen.getAllByLabelText("采购链接");
    await user.type(linkFields[linkFields.length - 1]!, "https://mill.example");
    await user.click(screen.getByRole("button", { name: "创建" }));

    await waitFor(() =>
      expect(createSupplier).toHaveBeenCalledWith({
        name: "New Mill",
        supplierUrl: "https://mill.example",
      }),
    );
    expect(screen.getByLabelText("供应商 SH-1")).toHaveValue("sup-3");
    expect(screen.getByLabelText("供应商 SH-2")).toHaveValue("sup-3");
    expect(screen.getAllByRole("option", { name: "New Mill" }).length).toBeGreaterThan(0);
  });
});
