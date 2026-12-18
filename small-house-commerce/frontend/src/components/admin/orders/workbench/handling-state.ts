import type { AdminVerificationSummary } from "@/lib/admin-api";
import type { TKey } from "@/lib/admin-i18n";

export type HandlingStateKey =
  | "unassigned"
  | "pending_assign"
  | "pending"
  | "in_progress"
  | "follow_up"
  | "problem"
  | "done";

export interface HandlingState {
  key: HandlingStateKey;
  done: number;
  total: number;
  /** PENDING + PROBLEM + INVALIDATED; the summary row exposes only the first two. */
  open: number;
  nextFollowUpAt: string | null;
}

export const HANDLING_LABEL_KEY: Record<HandlingStateKey, TKey> = {
  unassigned: "orders_handling_unassigned",
  pending_assign: "orders_handling_pending_assign",
  pending: "orders_handling_pending",
  in_progress: "orders_handling_in_progress",
  follow_up: "orders_handling_follow_up",
  problem: "orders_handling_problem",
  done: "orders_handling_done",
};

export const HANDLING_CHIP_TONE: Record<HandlingStateKey, string> = {
  unassigned: "bg-admin-neutral-soft text-ink-secondary",
  pending_assign: "bg-admin-neutral-soft text-ink-secondary",
  pending: "bg-admin-warning-soft text-admin-warning",
  in_progress: "bg-admin-info-soft text-admin-info",
  follow_up: "bg-admin-info-soft text-admin-info",
  problem: "bg-admin-error-soft text-admin-error",
  done: "bg-admin-success-soft text-admin-success",
};

export const HANDLING_ROW_TONE: Record<HandlingStateKey, string> = {
  unassigned: "",
  pending_assign: "bg-admin-warning-soft/40",
  pending: "bg-admin-warning-soft/40",
  in_progress: "bg-admin-info-soft/40",
  follow_up: "bg-admin-info-soft/40",
  problem: "bg-admin-error-soft/40",
  done: "",
};

const OPEN_ORDERS = new Set(["NEW", "PENDING", "QUESTION"]);

// These orders are closed or already on their way; an open checklist must not
// make them look like they still need the call team.
const TERMINAL_ORDERS = new Set([
  "CANCELLED",
  "DENIED",
  "SIGNED",
  "RETURNED",
  "PARTIALLY_RETURNED",
]);

/**
 * The one line the list shows next to the order status. Precedence matters:
 * a finished checklist wins, then ownership, then the problem, the follow-up
 * and the progress; an order that never entered the queue stays bare.
 */
export function handlingState(
  orderStatus: string,
  verification: AdminVerificationSummary | null | undefined,
): HandlingState | null {
  const v = verification;
  if (TERMINAL_ORDERS.has(orderStatus)) return null;
  if (!v?.assigned) {
    return OPEN_ORDERS.has(orderStatus)
      ? { key: "unassigned", done: 0, total: 0, open: 0, nextFollowUpAt: null }
      : null;
  }
  const open = Math.max(0, v.total - v.done);
  const base = {
    done: v.done,
    total: v.total,
    open,
    nextFollowUpAt: v.nextFollowUpAt,
  };
  if (open === 0) return { key: "done", ...base };
  if (!v.assigneeId) return { key: "pending_assign", ...base };
  if (v.problem > 0) return { key: "problem", ...base };
  if (v.nextFollowUpAt) return { key: "follow_up", ...base };
  if (v.done > 0) return { key: "in_progress", ...base };
  return { key: "pending", ...base };
}
