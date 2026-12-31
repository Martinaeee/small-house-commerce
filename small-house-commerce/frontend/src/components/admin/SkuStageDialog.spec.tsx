import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import { SkuStageDialog } from "@/components/admin/SkuStageDialog";

const api = vi.hoisted(() => ({ updateSkuStage: vi.fn() }));
vi.mock("@/lib/admin-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin-api")>()),
  adminApi: api,
}));

describe("SkuStageDialog", () => {
  beforeEach(() => {
    setAdminLang("zh");
    api.updateSkuStage.mockReset().mockResolvedValue({
      skuId: "sku-1",
      salesStage: "TRIAL",
      trialOrderLimit: 100,
      expectedArrivalDate: "2027-01-10",
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("disables ON_SALE for an unbound SKU and saves the trial quota", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(
      <AdminI18nProvider>
        <SkuStageDialog
          target={{
            skuId: "sku-1",
            skuCode: "EL001",
            salesStage: "TRIAL",
            trialOrderLimit: 100,
            expectedArrivalDate: null,
            qianyiSkuCode: null,
          }}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </AdminI18nProvider>,
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("option", { name: /正式销售/ }),
    ).toBeDisabled();
    expect(
      within(dialog).getByTestId("product-stage-qianyi-hint"),
    ).toBeVisible();

    const limit = within(dialog).getByLabelText("测品接单额度");
    await user.clear(limit);
    await user.type(limit, "20");
    await user.click(within(dialog).getByRole("button", { name: "保存阶段" }));

    expect(api.updateSkuStage).toHaveBeenCalledWith("sku-1", {
      salesStage: "TRIAL",
      trialOrderLimit: 20,
      expectedArrivalDate: null,
    });
    expect(onSaved).toHaveBeenCalledWith("sku-1", {
      salesStage: "TRIAL",
      trialOrderLimit: 100,
      expectedArrivalDate: "2027-01-10",
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "销售阶段已更新",
    );
  });
});
