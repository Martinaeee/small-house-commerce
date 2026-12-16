"use client";

import { useMemo, useRef, useState } from "react";
import {
  CHECKOUT_FIELD_ORDER,
  validateCheckoutForm,
  type CheckoutErrors,
} from "@/lib/checkoutValidation";
import { lookupPostalCode } from "@/lib/postalCodes";
import {
  fetchBarangays,
  listMunicipalities,
  listProvinces,
  matchPsgcName,
  reverseGeocode,
} from "@/lib/psgc";
import {
  DELIVERY_ADDRESS_FIELD_ELEMENT_ID,
  isDeliveryAddressReady,
  type DeliveryAddressValues,
} from "@/components/checkout/DeliveryAddressCard";

export function deliveryAddressFromDraft(
  customer: Partial<DeliveryAddressValues> | null | undefined,
): DeliveryAddressValues {
  return {
    name: customer?.name ?? "",
    phone: customer?.phone ?? "",
    province: customer?.province ?? "",
    city: customer?.city ?? "",
    barangay: customer?.barangay ?? "",
    postalCode: customer?.postalCode ?? "",
    streetAddress: customer?.streetAddress ?? "",
    landmark: customer?.landmark ?? "",
  };
}

/**
 * Drawer-local address state for the shared New Address dialog: the same PSGC
 * cascade, postal auto-fill and optional geolocation assist as checkout.
 */
export function usePdpDrawerAddress(initial: DeliveryAddressValues) {
  const [values, setValues] = useState<DeliveryAddressValues>(initial);
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const postalAutoRef = useRef<string | null>(null);

  const addressReady = isDeliveryAddressReady(values);
  const postalLookup = useMemo(
    () => lookupPostalCode(values.province, values.city, values.barangay),
    [values.province, values.city, values.barangay],
  );

  function withDerivedPostal(
    next: DeliveryAddressValues,
    previous: string,
  ): string {
    const isManualEntry = previous !== "" && previous !== postalAutoRef.current;
    if (isManualEntry) return previous;
    const { auto } = lookupPostalCode(next.province, next.city, next.barangay);
    if (auto !== null) {
      postalAutoRef.current = auto;
      return auto;
    }
    if (previous !== "") {
      postalAutoRef.current = null;
      return "";
    }
    return previous;
  }

  function clearError(field: keyof DeliveryAddressValues) {
    setErrors((current) => {
      const key = field as keyof CheckoutErrors;
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function setField(field: keyof DeliveryAddressValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    if (field !== "barangay" && field !== "postalCode" && field !== "landmark") {
      clearError(field);
    }
    if (field === "province" || field === "city") {
      setLocationError(null);
      setLocationNotice(null);
    }
  }

  function handleProvinceChange(value: string) {
    setLocationError(null);
    setLocationNotice(null);
    setValues((current) => {
      const next = { ...current, province: value, city: "", barangay: "" };
      return { ...next, postalCode: withDerivedPostal(next, current.postalCode) };
    });
    setErrors((current) => {
      const next = { ...current };
      delete next.province;
      delete next.city;
      return next;
    });
  }

  function handleCityChange(value: string) {
    setLocationError(null);
    setLocationNotice(null);
    setValues((current) => {
      const next = { ...current, city: value, barangay: "" };
      return { ...next, postalCode: withDerivedPostal(next, current.postalCode) };
    });
    setErrors((current) => {
      const next = { ...current };
      delete next.city;
      return next;
    });
  }

  function handleBarangayChange(value: string) {
    setValues((current) => {
      const next = { ...current, barangay: value };
      return { ...next, postalCode: withDerivedPostal(next, current.postalCode) };
    });
  }

  function handleUseMyLocation() {
    setLocationError(null);
    setLocationNotice(null);
    if (!("geolocation" in navigator)) {
      setLocationError(
        "Could not detect your location. Please select your province and city.",
      );
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const addr = await reverseGeocode(latitude, longitude);
          const province = matchPsgcName(listProvinces(), addr.province);
          if (!province) {
            setLocationError(
              "Could not detect your location. Please select your province and city.",
            );
            return;
          }
          handleProvinceChange(province);
          const city = matchPsgcName(listMunicipalities(province), addr.city);
          if (city) {
            handleCityChange(city);
            if (addr.barangay) {
              try {
                const barangays = await fetchBarangays(province, city);
                const barangay = matchPsgcName(
                  barangays.map((b) => b.name),
                  addr.barangay,
                );
                if (barangay) handleBarangayChange(barangay);
              } catch {
                // Barangay stays blank for the shopper to pick.
              }
            }
          } else {
            setLocationNotice(
              "We filled in your province. Please select your city.",
            );
          }
        } catch {
          setLocationError(
            "Could not detect your location. Please select your province and city.",
          );
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setLocationError(
          "Could not detect your location. Please select your province and city.",
        );
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  }

  function validateAddress({ focus = true }: { focus?: boolean } = {}): boolean {
    const validation = validateCheckoutForm(values);
    setErrors(validation);
    const firstField = CHECKOUT_FIELD_ORDER.find((field) => validation[field]);
    if (!firstField) return true;
    if (focus) {
      const elementId = DELIVERY_ADDRESS_FIELD_ELEMENT_ID[firstField];
      if (elementId) document.getElementById(elementId)?.focus();
    }
    return false;
  }

  return {
    values,
    addressReady,
    errors,
    postalLookup,
    locating,
    locationError,
    locationNotice,
    setField,
    handleProvinceChange,
    handleCityChange,
    handleBarangayChange,
    handleUseMyLocation,
    validateAddress,
  };
}
