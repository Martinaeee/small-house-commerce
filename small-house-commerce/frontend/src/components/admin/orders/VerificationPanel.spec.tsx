import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import type {
  AdminVerificationEvent,
  AdminVerificationItem,
  AdminVerificationState,
} from "@/lib/admin-api";
import { AssignTasksDialog } from "./AssignTasksDialog";
import { VerificationChecklist } from "./VerificationChecklist";

const api = vi.hoisted(() => ({
  orderVerification: vi.fn(),
  setVerificationResult: vi.fn(),
  confirmOrder: vi.fn(),
  verificationTemplates: vi.fn(),
  assignVerification: vi.fn(),
  recordVerificationContact: vi.fn(),
  updateVerificationAddress: vi.fn(),
  cancelOrder: vi.fn(),
}));

vi.mock("@/lib/admin-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin-api")>()),
  adminApi: api,
}));

const STAFF = [
  { id: "staff-a", name: "客服 A" },
  { id: "staff-b", name: "客服 B" },
];

function item(over: Partial<AdminVerificationItem> = {}): AdminVerificationItem {
  return {
    id: "it-1",
    orderId: "order-1",
    assignmentId: "as-1",
    itemKey: "intent",
    category: "CUSTOMER_INFO",
    titleSnapshot: "确认客户购买意愿",
    assigneeId: null,
    status: "DONE",
    result: "客户明确确认购买",
    note: null,
    operatorId: "staff-a",
    completedAt: "2026-10-21T10:04:00.000Z",
    nextFollowUpAt: null,
    skippedReason: null,
    invalidatedAt: null,
    invalidatedReason: null,
    rev: 3,
    ...over,
  };
}

function state(over: Partial<AdminVerificationState> = {}): AdminVerificationState {
  return {
    assignment: {
      id: "as-1",
      orderId: "order-1",
      assigneeId: "staff-a",
      assignedById: "staff-a",
      assignedAt: "2026-10-21T09:00:00.000Z",
      closedAt: null,
      priority: "HIGH",
      nextFollowUpAt: null,
      note: null,
      rev: 1,
    },
    items: [
      item(),
      item({
        id: "it-2",
        itemKey: "phone_valid",
        titleSnapshot: "确认联系电话是否有效",
        status: "PENDING",
        result: null,
        completedAt: null,
        rev: 1,
      }),
    ],
    events: [],
    ...over,
  };
}

function contactAttempt(over: Partial<AdminVerificationEvent> = {}): AdminVerificationEvent {
  return {
    id: "ev-1",
    orderId: "order-1",
    itemId: null,
    type: "CONTACT_ATTEMPT",
    channel: "PHONE",
    fromStatus: null,
    toStatus: null,
    result: "NO_ANSWER",
    note: null,
    operatorId: "staff-a",
    createdAt: "2026-12-11T02:00:00.000Z",
    ...over,
  };
}

function renderWithI18n(node: React.ReactNode) {
  return render(<AdminI18nProvider>{node}</AdminI18nProvider>);
}

beforeEach(() => {
  cleanup();
  setAdminLang("en");
  vi.clearAllMocks();
  api.orderVerification.mockResolvedValue(state());
  api.setVerificationResult.mockResolvedValue(item());
  api.confirmOrder.mockResolvedValue({});
  api.assignVerification.mockResolvedValue({ assignment: state().assignment, items: [] });
  api.recordVerificationContact.mockResolvedValue({});
  api.updateVerificationAddress.mockResolvedValue(state());
  api.cancelOrder.mockResolvedValue({});
  api.verificationTemplates.mockResolvedValue({
    system: [{ key: "t_cod", name: "普通COD审核", items: ["phone_valid", "intent"] }],
    library: [
      {
        key: "intent",
        title: "确认客户购买意愿",
        category: "CUSTOMER_INFO",
        subject: "CUSTOMER_IDENTITY",
      },
      {
        key: "phone_valid",
        title: "确认联系电话是否有效",
        category: "CUSTOMER_INFO",
        subject: "CUSTOMER_IDENTITY",
      },
      {
        key: "addr_area",
        title: "核实收货地址与 Barangay",
        category: "SHIPPING_ADDRESS",
        subject: "SHIPPING_ADDRESS",
      },
      {
        key: "recall",
        title: "确认是否需要再次联系",
        category: "CUSTOMER_INFO",
        subject: "CUSTOMER_IDENTITY",
      },
    ],
    custom: [],
  });
});

describe("the inline verification checklist", () => {
  it("shows the checklist with the progress and what is still open", async () => {
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    expect(await screen.findByText(/1\/2/)).toBeTruthy();
    expect(screen.getByText(/Still open/)).toBeTruthy();
    expect(screen.getByText("Confirm the phone number is reachable")).toBeTruthy();
  });

  it("stages a result and submits it with its revision", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    const select = await screen.findByLabelText("Confirm the phone number is reachable Status");
    await user.selectOptions(select, "PROBLEM");
    expect(api.setVerificationResult).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Submit verification" }));
    await waitFor(() => {
      expect(api.setVerificationResult).toHaveBeenCalledWith(
        "order-1",
        "phone_valid",
        expect.objectContaining({ status: "PROBLEM", rev: 1 }),
      );
    });
  });

  it("submits a pass even when no note was typed", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    const select = await screen.findByLabelText("Confirm the phone number is reachable Status");
    await user.selectOptions(select, "DONE");
    await user.click(screen.getByRole("button", { name: "Submit and confirm order" }));

    await waitFor(() => {
      expect(api.setVerificationResult).toHaveBeenCalledWith(
        "order-1",
        "phone_valid",
        expect.objectContaining({ status: "DONE", result: null, note: null }),
      );
      expect(api.confirmOrder).toHaveBeenCalledWith("order-1");
    });
  });

  it("does not offer confirmation while questions are still open", async () => {
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );
    const button = await screen.findByRole("button", { name: "Submit verification" });
    // The checklist is a gate: open questions cannot confirm the order.
    expect(button).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Submit and confirm order" })).toBeNull();
  });

  it("submits the remaining result and then confirms the order", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    const select = await screen.findByLabelText("Confirm the phone number is reachable Status");
    const note = screen.getByLabelText("Confirm the phone number is reachable Note / result");
    await user.type(note, "Customer agreed on the phone");
    await user.selectOptions(select, "DONE");
    expect(screen.getByRole("button", { name: "Submit and confirm order" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Submit and confirm order" }));

    await waitFor(() => {
      expect(api.setVerificationResult).toHaveBeenCalledWith(
        "order-1",
        "phone_valid",
        expect.objectContaining({ status: "DONE", note: "Customer agreed on the phone" }),
      );
      expect(api.confirmOrder).toHaveBeenCalledWith("order-1");
    });
  });

  it("confirms an order that has no checklist at all", async () => {
    api.orderVerification.mockResolvedValueOnce(state({ items: [] }));
    const user = userEvent.setup();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );
    const button = await screen.findByRole("button", { name: "Submit and confirm order" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await user.click(button);
    await waitFor(() => expect(api.confirmOrder).toHaveBeenCalledWith("order-1"));
  });

  it("lists every logged contact under the form, newest first", async () => {
    api.orderVerification.mockResolvedValue(
      state({
        events: [
          contactAttempt({
            id: "ev-2",
            result: "CALL_LATER",
            note: "客户在上班",
            createdAt: "2026-12-12T05:45:00.000Z",
          }),
          contactAttempt({ id: "ev-1" }),
        ],
      }),
    );
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    const history = await screen.findByRole("list", { name: "Contact history" });
    const rows = within(history).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Call later");
    expect(rows[0].textContent).toContain("客户在上班");
    expect(rows[1].textContent).toContain("No answer");
  });

  it("calls a marked problem a problem instead of an unchecked question", async () => {
    api.orderVerification.mockResolvedValue(
      state({
        items: [
          item(),
          item({
            id: "it-2",
            itemKey: "phone_valid",
            titleSnapshot: "确认联系电话是否有效",
            status: "PROBLEM",
            result: null,
            operatorId: "staff-b",
          }),
        ],
      }),
    );
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    expect(await screen.findByText(/Needs attention/)).toBeTruthy();
    expect(screen.queryByText(/Still open/)).toBeNull();
    expect(screen.getByText(/1 with problems/)).toBeTruthy();
  });

  it("shows the operator who wrote the latest result in its own column", async () => {
    api.orderVerification.mockResolvedValue(
      state({
        items: [
          item({ operatorId: "staff-b", assigneeId: "staff-a" }),
          item({
            id: "it-2",
            itemKey: "phone_valid",
            titleSnapshot: "确认联系电话是否有效",
            status: "PENDING",
            result: null,
            operatorId: null,
            assigneeId: "staff-a",
          }),
        ],
      }),
    );
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
      />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Operator")).toBeTruthy();
    expect(within(table).getAllByText("客服 B").length).toBeGreaterThan(0);
  });

  it("cancels the order with a reason from the checklist", async () => {
    const user = userEvent.setup();
    const onCancelled = vi.fn();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        onChanged={() => {}}
        onCancelled={onCancelled}
        canCancel
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Cancel order" }));
    await user.selectOptions(
      screen.getByLabelText("Cancellation reason"),
      "CUSTOMER_NOT_NEEDED",
    );
    await user.click(screen.getByRole("button", { name: "Cancel this order" }));

    await waitFor(() => {
      expect(api.cancelOrder).toHaveBeenCalledWith("order-1", {
        reasonCode: "CUSTOMER_NOT_NEEDED",
        note: undefined,
      });
      expect(onCancelled).toHaveBeenCalled();
    });
  });

  it("writes a corrected address back before submitting the results", async () => {
    const addressState = state({
      items: [
        item(),
        item({
          id: "it-2",
          itemKey: "addr_area",
          titleSnapshot: "核实 Province、City/Municipality、Barangay",
          status: "PENDING",
          result: null,
        }),
      ],
    });
    api.orderVerification.mockResolvedValue(addressState);
    api.updateVerificationAddress.mockResolvedValue(addressState);
    const user = userEvent.setup();
    renderWithI18n(
      <VerificationChecklist
        orderId="order-1"
        staff={STAFF}
        shippingAddress={{
          fullName: "Marisol Reyes",
          phone: "09171224466",
          province: "Metro Manila",
          city: "Quezon City",
          barangay: "Kamuning",
          postalCode: "1103",
          streetAddress: "24-B Kamuning St.",
          landmark: null,
        }}
        onChanged={() => {}}
      />,
    );

    await user.click(await screen.findByText("Update shipping address"));
    await user.clear(screen.getByLabelText("Street address"));
    await user.type(screen.getByLabelText("Street address"), "25-A Kamuning St.");
    await user.click(screen.getByRole("button", { name: "Save address and mark verified" }));

    await waitFor(() => {
      expect(api.updateVerificationAddress).toHaveBeenCalledWith(
        "order-1",
        expect.objectContaining({ streetAddress: "25-A Kamuning St." }),
      );
    });
  });
});

describe("the three column assignment dialog", () => {
  it("has a question, an owner and a note column", async () => {
    renderWithI18n(
      <AssignTasksDialog
        open
        orderId="order-1"
        staff={STAFF}
        current={state()}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );

    expect(await screen.findByText("Question to verify")).toBeTruthy();
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("Note / result")).toBeTruthy();
  });

  it("keeps the questions that are already verified", async () => {
    renderWithI18n(
      <AssignTasksDialog
        open
        orderId="order-1"
        staff={STAFF}
        current={state()}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(
      await screen.findByRole("button", {
        name: "Confirm the customer still wants the order",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Confirm the phone number is reachable" }),
    ).toBeTruthy();
  });

  it("saves the rows with the owner and the note", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithI18n(
      <AssignTasksDialog
        open
        orderId="order-1"
        staff={STAFF}
        current={state()}
        onClose={() => {}}
        onSaved={onSaved}
      />,
    );

    const owner = await screen.findByLabelText("Confirm the phone number is reachable Owner");
    await user.selectOptions(owner, "staff-b");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.assignVerification).toHaveBeenCalledWith(
        "order-1",
        expect.objectContaining({
          assigneeId: "staff-a",
          itemKeys: expect.arrayContaining(["intent", "phone_valid"]),
        }),
      );
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it("marks the mandatory questions and picks them by checkbox", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <AssignTasksDialog
        open
        orderId="order-1"
        staff={STAFF}
        current={state()}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );

    // nothing is marked as mandatory any more
    expect(screen.queryByText("required")).toBeNull();

    // the library opens under the question of the row
    await user.click(
      screen.getByRole("button", { name: "Confirm the customer still wants the order" }),
    );

    // the questions already on the order are ticked
    const done = screen.getByRole("checkbox", {
      name: "Confirm the phone number is reachable",
    });
    expect((done as HTMLInputElement).checked).toBe(true);
    const optional = screen.getByRole("checkbox", {
      name: "Confirm whether to call again",
    });
    expect((optional as HTMLInputElement).checked).toBe(false);

    // ticking an optional question adds it to the checklist
    await user.click(optional);
    expect(
      screen.getByRole("button", { name: "Confirm whether to call again" }),
    ).toBeTruthy();

    // a question that already carries a result keeps its result
    const withResult = screen.getByRole("checkbox", {
      name: "Confirm the customer still wants the order",
    });
    expect((withResult as HTMLInputElement).checked).toBe(true);
    await user.click(withResult);
    expect(
      screen.getByText(/already carries a result/i),
    ).toBeTruthy();
  });

  it("only adds the questions ticked in a template", async () => {
    const user = userEvent.setup();
    api.verificationTemplates.mockResolvedValueOnce({
      system: [{ key: "t_cod", name: "普通COD审核", items: ["phone_valid", "recall"] }],
      library: [
        {
          key: "phone_valid",
          title: "确认联系电话是否有效",
          category: "CUSTOMER_INFO",
          subject: "CUSTOMER_IDENTITY",
        },
        {
          key: "recall",
          title: "确认是否需要再次联系",
          category: "CUSTOMER_INFO",
          subject: "CUSTOMER_IDENTITY",
        },
      ],
      custom: [],
    });
    renderWithI18n(
      <AssignTasksDialog
        open
        orderId="order-1"
        staff={STAFF}
        current={state()}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /普通COD审核/ }));
    const recall = screen.getByRole("checkbox", { name: "Confirm whether to call again" });
    expect((recall as HTMLInputElement).checked).toBe(false);
    await user.click(recall);
    await user.click(screen.getByRole("button", { name: "Add selected" }));

    expect(
      screen.getByRole("button", { name: "Confirm whether to call again" }),
    ).toBeTruthy();
    // The already selected question was not duplicated.
    expect(
      screen.getAllByRole("button", { name: "Confirm the phone number is reachable" }),
    ).toHaveLength(1);
  });
});
