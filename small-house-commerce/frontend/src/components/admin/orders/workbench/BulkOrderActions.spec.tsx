import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import type { AdminOrderListRow } from "@/lib/admin-api";
import { BulkOrderActions } from "./BulkOrderActions";
const api = vi.hoisted(() => ({
  bulkOrders: vi.fn(),
  bulkAssignVerification: vi.fn(),
  verificationTemplates: vi.fn(),
}));
vi.mock("@/lib/admin-api", () => ({ adminApi: api }));
const rows = [
  { id: "a", orderNumber: "PH100001" },
  { id: "b", orderNumber: "PH100002" },
] as AdminOrderListRow[];
function setup(denied: string[] = []) {
  const done = vi.fn();
  render(
    <AdminI18nProvider>
      <BulkOrderActions
        rows={rows}
        assignees={[{ id: "staff", name: "Ana" }]}
        hasPermission={(p) => !denied.includes(p)}
        onDone={done}
      />
    </AdminI18nProvider>,
  );
  return done;
}
beforeEach(() => {
  cleanup();
  setAdminLang("zh");
  vi.clearAllMocks();
  api.verificationTemplates.mockResolvedValue({
    system: [
      { key: "t_cod", name: "普通COD审核", items: ["phone_valid", "intent"] },
    ],
    library: [
      {
        key: "phone_valid",
        title: "确认联系电话是否有效",
        category: "CONTACT",
        subject: "CUSTOMER",
      },
      {
        key: "intent",
        title: "确认客户购买意愿",
        category: "INTENT",
        subject: "CUSTOMER",
      },
    ],
    custom: [],
  });
});
describe("bulk order actions", () => {
  it("requires a cancellation reason before submitting and reports partial failures by order number", async () => {
    api.bulkOrders.mockResolvedValue({
      results: [
        { id: "a", ok: true },
        { id: "b", ok: false, error: "Already shipped" },
      ],
    });
    const done = setup();
    await userEvent.click(screen.getByRole("button", { name: "批量取消" }));
    expect(api.bulkOrders).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "执行批量操作" })).toBeDisabled();
    await userEvent.selectOptions(
      screen.getByLabelText("取消原因"),
      "CUSTOMER_NOT_NEEDED",
    );
    await userEvent.click(screen.getByRole("button", { name: "执行批量操作" }));
    expect(await screen.findByText(/Already shipped/)).toHaveTextContent(
      "PH100002",
    );
    expect(screen.getByRole("status")).toHaveTextContent("成功 1");
    expect(api.bulkOrders).toHaveBeenCalledWith({
      action: "cancel",
      ids: ["a", "b"],
      reasonCode: "CUSTOMER_NOT_NEEDED",
      note: undefined,
    });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it("lists the selected order numbers and waits for the delete confirmation", async () => {
    api.bulkOrders.mockResolvedValue({
      results: [
        { id: "a", ok: true },
        { id: "b", ok: true },
      ],
    });
    const done = setup();
    await userEvent.click(screen.getByRole("button", { name: "批量删除" }));
    expect(api.bulkOrders).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("确认删除订单？")).toBeInTheDocument();
    expect(within(dialog).getByText("PH100001")).toBeInTheDocument();
    expect(within(dialog).getByText("PH100002")).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "确认删除 2 单" }),
    );
    expect(api.bulkOrders).toHaveBeenCalledWith({
      action: "delete",
      ids: ["a", "b"],
    });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it("hides write actions the operator has no permission for", () => {
    setup(["ORDER_CONFIRM", "ORDER_CANCEL", "ORDER_ASSIGN", "ORDER_DELETE"]);
    expect(
      screen.queryByRole("button", { name: "批量确认" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "批量取消" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "批量指派" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "批量删除" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "批量打印打包单" }),
    ).toBeInTheDocument();
  });
  it("shows the picked questions and lets the operator drop one before submitting", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "分配核实任务" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("还没有选择核实事项"),
    ).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: /普通COD审核/ }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: "确认联系电话是否有效" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "添加所选" }));

    expect(
      within(dialog).getByText("已选 1 项核实事项"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("确认联系电话是否有效"),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByText("还没有选择核实事项"),
    ).not.toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "移除" }),
    );
    expect(
      within(dialog).getByText("还没有选择核实事项"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "执行批量操作" }),
    ).toBeDisabled();
  });
  it("does not submit a verification assignment until a staff member and at least one item are picked", async () => {
    api.bulkAssignVerification.mockResolvedValue({
      results: [
        { id: "a", ok: true },
        { id: "b", ok: true },
      ],
    });
    setup();
    await userEvent.click(screen.getByRole("button", { name: "分配核实任务" }));
    const execute = screen.getByRole("button", { name: "执行批量操作" });
    expect(execute).toBeDisabled();
    await userEvent.selectOptions(await screen.findByLabelText("负责人"), "staff");
    expect(execute).toBeDisabled();
    await userEvent.click(
      await screen.findByRole("button", { name: /普通COD审核/ }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: "确认联系电话是否有效" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "添加所选" }));
    expect(execute).toBeEnabled();
    await userEvent.click(execute);
    await vi.waitFor(() =>
      expect(api.bulkAssignVerification).toHaveBeenCalledWith(["a", "b"], {
        assigneeId: "staff",
        priority: "NORMAL",
        itemKeys: ["phone_valid"],
        note: null,
      }),
    );
  });
});
