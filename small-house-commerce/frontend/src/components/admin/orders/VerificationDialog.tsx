"use client";

import { Dialog } from "@/components/admin/Dialog";
import { useAdminI18n } from "@/lib/admin-i18n";
import {
  VerificationChecklist,
  type VerificationAddress,
  type VerificationStaff,
} from "./VerificationChecklist";

/**
 * The list's verification popup. The row no longer grows a full checklist;
 * the status chip and the primary action open this dialog instead.
 */
export function VerificationDialog({
  open,
  orderId,
  orderNumber,
  staff,
  shippingAddress,
  phone,
  onClose,
  onChanged,
  onConfirmed,
  canAssign = true,
  canConfirm = true,
  canCancel = false,
}: {
  open: boolean;
  orderId: string | null;
  orderNumber: string;
  staff: VerificationStaff[];
  shippingAddress?: VerificationAddress | null;
  phone?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  onConfirmed?: () => void;
  canAssign?: boolean;
  canConfirm?: boolean;
  canCancel?: boolean;
}) {
  const { t } = useAdminI18n();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`${t("orders_drawer_verify")} · ${orderNumber}`}
      width="lg"
    >
      {orderId ? (
        <VerificationChecklist
          orderId={orderId}
          staff={staff}
          shippingAddress={shippingAddress}
          phone={phone}
          onChanged={onChanged}
          onConfirmed={onConfirmed}
          onCancelled={onClose}
          canAssign={canAssign}
          canConfirm={canConfirm}
          canCancel={canCancel}
        />
      ) : null}
    </Dialog>
  );
}
