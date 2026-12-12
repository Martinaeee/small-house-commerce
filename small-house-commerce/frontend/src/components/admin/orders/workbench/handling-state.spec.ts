import { describe, expect, it } from "vitest";
import type { AdminVerificationSummary } from "@/lib/admin-api";
import { handlingState } from "./handling-state";

function summary(over: Partial<AdminVerificationSummary> = {}): AdminVerificationSummary {
  return {
    assigned: true,
    done: 0,
    total: 4,
    pending: 4,
    problem: 0,
    priority: "NORMAL",
    nextFollowUpAt: null,
    assigneeId: "user-1",
    lastContactResult: null,
    lastContactChannel: null,
    lastOperatorId: null,
    addressUpdated: false,
    ...over,
  };
}

describe("the handling state of an order row", () => {
  it("marks a new order without a checklist as unassigned", () => {
    expect(handlingState("NEW", summary({ assigned: false, total: 0, pending: 0 }))?.key).toBe(
      "unassigned",
    );
    expect(handlingState("PENDING", summary({ assigned: false, total: 0, pending: 0 }))?.key).toBe(
      "unassigned",
    );
  });

  it("does not invent a handling state for a confirmed order without a checklist", () => {
    expect(handlingState("CONFIRMED", summary({ assigned: false, total: 0, pending: 0 }))).toBeNull();
  });

  it("drops the handling chip once the order is closed or delivered", () => {
    for (const status of ["CANCELLED", "DENIED", "SIGNED", "RETURNED", "PARTIALLY_RETURNED"]) {
      expect(handlingState(status, summary())).toBeNull();
    }
  });

  it("marks a checklist without an owner as to-assign", () => {
    expect(handlingState("PENDING", summary({ assigneeId: null }))?.key).toBe("pending_assign");
  });

  it("shows a problem before the follow-up and the progress", () => {
    expect(
      handlingState(
        "PENDING",
        summary({ problem: 1, done: 2, pending: 1, nextFollowUpAt: "2026-12-12T09:00:00Z" }),
      )?.key,
    ).toBe("problem");
  });

  it("shows a follow-up when the customer asked to be called again", () => {
    expect(
      handlingState("PENDING", summary({ nextFollowUpAt: "2026-12-12T09:00:00Z", done: 1, pending: 3 }))
        ?.key,
    ).toBe("follow_up");
  });

  it("distinguishes work already started from untouched work", () => {
    expect(handlingState("PENDING", summary({ done: 1, pending: 3 }))?.key).toBe("in_progress");
    expect(handlingState("PENDING", summary())?.key).toBe("pending");
  });

  it("marks a finished checklist as verified even if the order is still open", () => {
    const state = handlingState("PENDING", summary({ done: 4, pending: 0 }));
    expect(state?.key).toBe("done");
    expect(state?.open).toBe(0);
  });

  it("counts the invalidated questions as still open", () => {
    // total 4, done 2, pending 1, problem 0 -> one invalidated question
    const state = handlingState("PENDING", summary({ done: 2, pending: 1 }));
    expect(state?.open).toBe(2);
  });
});
