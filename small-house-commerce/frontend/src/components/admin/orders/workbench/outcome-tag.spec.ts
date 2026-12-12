import { describe, expect, it } from "vitest";
import type { AdminOrderListRow } from "@/lib/admin-api";
import { outcomeTag } from "./outcome-tag";

function row(over: Record<string, unknown> = {}): AdminOrderListRow {
  return {
    orderStatus: "NEW",
    confirmationStatus: "UNCONFIRMED",
    logistics: null,
    verification: {
      assigned: true,
      done: 0,
      total: 2,
      pending: 2,
      problem: 0,
      priority: "NORMAL",
      nextFollowUpAt: null,
      assigneeId: "staff-a",
      lastContactResult: null,
      lastContactChannel: null,
      lastOperatorId: null,
      addressUpdated: false,
    },
    ...over,
  } as unknown as AdminOrderListRow;
}

describe("the outcome tag of a row", () => {
  it("shows the last call result before the order is confirmed", () => {
    expect(
      outcomeTag(
        row({
          verification: { ...row().verification, lastContactResult: "NO_ANSWER" },
        }),
      )?.key,
    ).toBe("orders_outcome_no_answer");
    expect(
      outcomeTag(
        row({
          verification: { ...row().verification, lastContactResult: "PHONE_OFF" },
        }),
      )?.key,
    ).toBe("orders_outcome_phone_off");
  });

  it("marks a confirmed order and an address correction", () => {
    expect(
      outcomeTag(row({ orderStatus: "CONFIRMED", confirmationStatus: "CONFIRMED" }))?.key,
    ).toBe("orders_outcome_confirmed");
    expect(
      outcomeTag(
        row({
          orderStatus: "CONFIRMED",
          confirmationStatus: "CONFIRMED",
          verification: { ...row().verification, addressUpdated: true },
        }),
      )?.key,
    ).toBe("orders_outcome_address_updated");
  });

  it("marks a cancelled order", () => {
    expect(outcomeTag(row({ orderStatus: "CANCELLED" }))?.key).toBe(
      "orders_outcome_cancelled",
    );
  });

  it("follows the carrier through transit, delivery and refusal", () => {
    expect(outcomeTag(row({ orderStatus: "SHIPPING" }))?.key).toBe(
      "orders_outcome_shipping",
    );
    expect(
      outcomeTag(
        row({
          orderStatus: "SHIPPING",
          logistics: { status: "OUT_FOR_DELIVERY", problemType: null, externalStatus: null },
        }),
      )?.key,
    ).toBe("orders_outcome_out_for_delivery");
    expect(
      outcomeTag(
        row({
          orderStatus: "SHIPPING",
          logistics: { status: "FAILED_DELIVERY", problemType: null, externalStatus: null },
        }),
      )?.key,
    ).toBe("orders_outcome_failed_delivery");
    expect(outcomeTag(row({ orderStatus: "SIGNED" }))?.key).toBe(
      "orders_outcome_signed",
    );
  });

  it("reads loss and timeout from the carrier problem text", () => {
    expect(
      outcomeTag(
        row({
          orderStatus: "SHIPPING",
          logistics: { status: "UNKNOWN", problemType: "PARCEL_LOST", externalStatus: "LOST" },
        }),
      )?.key,
    ).toBe("orders_outcome_lost");
    expect(
      outcomeTag(
        row({
          orderStatus: "SHIPPING",
          logistics: { status: "IN_TRANSIT", problemType: null, externalStatus: "TIMEOUT" },
        }),
      )?.key,
    ).toBe("orders_outcome_delayed");
  });

  it("shows nothing when no result is known yet", () => {
    expect(outcomeTag(row())).toBeNull();
  });
});
