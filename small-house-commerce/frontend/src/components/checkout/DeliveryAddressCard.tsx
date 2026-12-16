"use client";

import type { CheckoutField } from "@/lib/checkoutValidation";

export interface DeliveryAddressValues {
  name: string;
  phone: string;
  province: string;
  city: string;
  barangay: string;
  postalCode: string;
  streetAddress: string;
  landmark: string;
}

export function isDeliveryAddressReady(values: DeliveryAddressValues): boolean {
  return Boolean(
    values.name.trim() &&
      values.phone.trim() &&
      values.province.trim() &&
      values.city.trim() &&
      values.streetAddress.trim(),
  );
}

function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 text-cta" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11z" strokeLinejoin="round" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

/**
 * Checkout's compact collapsed address card. The address itself is edited in
 * the New Address dialog; this card only summarizes the saved values.
 */
export function DeliveryAddressCard({
  values,
  addressReady,
  onOpen,
  openButtonTestId = "checkout-open-address",
  className = "",
}: {
  values: DeliveryAddressValues;
  addressReady?: boolean;
  onOpen?: () => void;
  openButtonTestId?: string;
  className?: string;
}) {
  const ready = addressReady ?? isDeliveryAddressReady(values);
  return (
    <section
      aria-label="Delivery address"
      className={`overflow-hidden rounded-lg border border-border bg-card ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 sm:px-4">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
          <PinIcon />
          Delivery Address
        </h2>
        {onOpen ? (
          <button
            type="button"
            data-testid={openButtonTestId}
            onClick={onOpen}
            className="text-[13px] font-medium text-cta hover:underline"
          >
            {ready ? "Change" : "Add address"}
          </button>
        ) : null}
      </div>
      <div className="px-3 py-2.5 sm:px-4">
        {ready ? (
          <>
            <p className="text-[13px] font-semibold text-ink">
              {values.name}
              <span className="font-normal text-ink-secondary"> · {values.phone}</span>
            </p>
            <p className="mt-0.5 text-[13px] leading-5 text-ink-secondary">
              {[
                values.streetAddress,
                values.barangay,
                values.city,
                values.province,
                values.postalCode,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            {values.landmark ? (
              <p className="mt-0.5 text-xs text-ink-muted">Landmark: {values.landmark}</p>
            ) : null}
          </>
        ) : (
          <p className="text-[13px] text-ink-secondary">
            No delivery address yet — add one to continue.
          </p>
        )}
      </div>
    </section>
  );
}

export const DELIVERY_ADDRESS_FIELD_ELEMENT_ID: Partial<Record<CheckoutField, string>> = {
  name: "checkout-name",
  phone: "checkout-phone",
  province: "checkout-region-trigger",
  city: "checkout-region-trigger",
  streetAddress: "checkout-address",
};
