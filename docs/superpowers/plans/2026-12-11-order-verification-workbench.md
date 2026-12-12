# 订单核实工作台 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the 2026-12-11 order verification workbench design locally (no deploy) with backend permission/API changes and inline verification UI, then run it on an isolated port for review.

**Architecture:** Backend (NestJS/Prisma) gains a print permission, CONFIRMOR scoping, contact channel, cancel reason, and bulk verification assign. Frontend reuses one `VerificationChecklist` in drawer/detail/expanded row, adds a template multi-select picker, bilingual item titles, handling-state chips/row tints, and permission gating.

**Tech Stack:** NestJS, Prisma 7, PostgreSQL, Next.js 16, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-11-order-verification-workbench-design.md`

## Global Constraints
- Do not deploy, push to prod, or touch production data.
- Local Postgres only; preview on an isolated port (not 3000/3001).
- Preserve list row height; no new columns.
- All migrations additive; do not rewrite existing order history.
- Reply in Chinese.
- Run backend `prisma generate` after schema changes; run both tsc suites before preview.

---

### Task 1: RBAC — remove CONFIRMOR assign, add print permission

**Files:**
- Modify: `backend/prisma/schema/identity.prisma`
- Modify: `backend/prisma/rbac.ts`
- Modify: `backend/prisma/reconcile-order-permissions.ts`
- Create: `backend/prisma/migrations/20261211100000_order_verification_workbench/migration.sql`
- Test: `backend/prisma/rbac.spec.ts`

- [ ] Add `ORDER_PACKING_SLIP_PRINT` to PermissionCode enum.
- [ ] Add permission definition; grant to ADMIN/WAREHOUSE (SUPER_ADMIN via ALL); remove ORDER_ASSIGN from CONFIRMOR.
- [ ] Migration: add enum value; delete CONFIRMOR × ORDER_ASSIGN grant.
- [ ] Add new code to reconcile set.
- [ ] Update rbac spec: CONFIRMOR lacks assign/delete/print; ADMIN/WAREHOUSE print.
- [ ] Run `pnpm exec prisma generate`, rbac spec RED→GREEN.

### Task 2: CONFIRMOR list scope + verify assignee filter + open includes INVALIDATED

**Files:** `backend/src/modules/auth/permissions.service.ts`, `backend/src/modules/orders/dto/order.dto.ts`, `backend/src/modules/orders/orders.service.ts`, `backend/src/modules/orders/admin/orders.controller.ts`, `backend/src/modules/orders/orders.service.workbench.spec.ts`

- [ ] `PermissionsService.hasRole(userId, 'CONFIRMOR')`.
- [ ] `orderQuerySchema.verifyAssigneeId` uuid optional.
- [ ] Controller passes `scopeAssigneeId` for list/counts when CONFIRMOR.
- [ ] Service list/counts AND an open-assignment `assigneeId = scope` filter; ignore other assignee filters for CONFIRMOR.
- [ ] `verification=open` = PENDING/PROBLEM/INVALIDATED; `verifyAssigneeId` filters open assignment.
- [ ] Tests RED→GREEN.

### Task 3: Contact channel + next follow-up

**Files:** `backend/prisma/schema/order.prisma`, `dto/verification.dto.ts`, `verification.service.ts`, `verification.service.spec.ts`, migration.

- [ ] Event `channel String? @db.VarChar(16)`.
- [ ] `contactAttemptSchema` adds channel enum + nextFollowUpAt.
- [ ] recordContact writes channel; updates open assignment nextFollowUpAt when provided.
- [ ] Tests RED→GREEN.

### Task 4: Cancel reason

**Files:** `backend/prisma/schema/order.prisma`, `dto/order.dto.ts`, `dto/order-workbench.dto.ts`, `orders.service.ts`, controllers, specs, migration.

- [ ] `cancelReasonSchema` enum of 7 codes; `cancelReason` column on Order.
- [ ] `POST :id/cancel` body requires reasonCode + optional note.
- [ ] `confirmDecisionSchema` accepts reasonCode; CANCEL decision requires it at controller.
- [ ] Bulk cancel requires reasonCode + optional note.
- [ ] Service writes `cancelReason`, history comment keeps note.
- [ ] Tests RED→GREEN.

### Task 5: Bulk verification assign

**Files:** `verification.service.ts`, `admin/order-verification.controller.ts`, `verification.dto.ts`, specs.

- [ ] `bulkAssignVerificationSchema` (ids + assign payload, ≥1 item).
- [ ] `POST admin/orders/bulk/verification-assign` (ORDER_ASSIGN), per-order results.
- [ ] `assign()` also writes order owner + ASSIGNMENT history when assignee present.
- [ ] Tests RED→GREEN.

### Task 6: Frontend API + i18n helpers

**Files:** `frontend/src/lib/admin-api.ts`, `frontend/src/lib/verification-i18n.ts` (new), `frontend/src/i18n/zh.ts`, `frontend/src/i18n/en.ts`, `frontend/src/lib/cancel-reason.ts` (new), specs.

- [ ] Types/params: verifyAssigneeId, contact channel/nextFollowUpAt, cancel reason, bulk verification assign.
- [ ] English titles for 18 items + 4 templates; helper `verificationItemTitle`, `verificationTemplateName`.
- [ ] Cancel reason codes + label keys.
- [ ] Unit tests.

### Task 7: Handling state

**Files:** `frontend/src/components/admin/orders/workbench/handling-state.ts` (new), spec.

- [ ] Derive 未分配/待分配/有问题/待跟进/核实中/待核实/已核实 from summary with precedence, tone, row class.
- [ ] Unit tests for every branch and precedence.

### Task 8: VerificationChecklist + template picker + contact UI

**Files:** new `frontend/src/components/admin/orders/VerificationChecklist.tsx`; modify `VerificationPanel.tsx`; new `VerificationItemPicker.tsx`; specs.

- [ ] Extract editable checklist (load state, save result, events, progress, assignment info).
- [ ] Contact quick tags (channel × result, optional next follow-up).
- [ ] `VerificationItemPicker`: template dropdown with checkboxes; only selected added; existing results protected; custom items.
- [ ] `AssignTasksDialog` uses picker; drawer renders checklist.
- [ ] EN titles via helper.
- [ ] Tests RED→GREEN.

### Task 9: Inline surfaces

**Files:** `OrderDrawer.tsx`, `OrderTable.tsx`, `orders/[id]/page.tsx`, specs.

- [ ] Drawer verify tab renders checklist directly; remove open-panel button; default to verify tab when assigned & open.
- [ ] Detail page verification card.
- [ ] Expanded row renders checklist below items (lazy); status chip toggles expansion; row height unchanged.
- [ ] Cancel dialog reason select (row + detail); confirm CANCEL decision reason.

### Task 10: List page — scope, chips, permissions, bulk, filters

**Files:** `orders/page.tsx`, `OrderTable.tsx`, `BulkOrderActions.tsx`, `WorkbenchFilterBar.tsx`, `OrderRowDialogs.tsx`, specs.

- [ ] CONFIRMOR scope switch (待我核实 default / 我分配到的全部), server param.
- [ ] Status chip + row tint.
- [ ] Print hidden without ORDER_PACKING_SLIP_PRINT (row + bulk).
- [ ] Assign/bulk verification hidden without ORDER_ASSIGN.
- [ ] Bulk dialog: assignee + priority + items + note; at least one item.
- [ ] Verify-assignee filter for admins.
- [ ] Cancel reason in bulk cancel.

### Task 11: Verification

- [ ] Backend targeted specs + full backend suite; `tsc -p tsconfig.build.json`.
- [ ] `prisma generate` and migrate on local DB.
- [ ] Frontend targeted specs + full suite; `tsc --noEmit`.
- [ ] Start local Postgres, backend (isolated port), frontend (isolated port); seed admin + confirmor + sample orders.
- [ ] Screenshot admin list/drawer/detail/expanded row/bulk dialog/EN UI and confirmor scoped list.
- [ ] Report local URL and evidence; do not deploy.
