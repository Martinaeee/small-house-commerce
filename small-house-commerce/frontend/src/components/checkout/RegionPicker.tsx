"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  fetchBarangays,
  listMunicipalities,
  listProvinces,
} from "@/lib/psgc";
import { trackFirstParty } from "@/lib/analytics";

type AddressValues = Record<
  "name" | "phone" | "province" | "city" | "barangay" | "postalCode" | "streetAddress" | "landmark",
  string
>;

export type RegionTab = "province" | "city" | "barangay";

const TAB_LABELS: Record<RegionTab, string> = {
  province: "Province",
  city: "City",
  barangay: "Barangay",
};

/** Every one-line control shares this height so the sheet reads as a table. */
export function RegionPicker({
  values,
  onProvince,
  onCity,
  onBarangay,
  onDone,
  initialTab,
}: {
  values: AddressValues;
  onProvince: (value: string) => void;
  onCity: (value: string) => void;
  onBarangay: (value: string) => void;
  onDone: () => void;
  /** Open on a specific step (the drawer's separate Province/City fields). */
  initialTab?: RegionTab;
}): ReactNode {
  const [tab, setTab] = useState<RegionTab>(
    initialTab ?? (values.province === "" ? "province" : values.city === "" ? "city" : "barangay"),
  );
  const [query, setQuery] = useState("");
  const [barangayResult, setBarangayResult] = useState<{
    key: string;
    list: { name: string }[];
    error: boolean;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Mounted only when the shopper opens the picker; one event per opening.
  useEffect(() => {
    trackFirstParty("CHECKOUT_REGION_PICKER_OPENED");
  }, []);

  const provinces = useMemo(() => listProvinces(), []);
  const cities = useMemo(
    () => (values.province ? listMunicipalities(values.province) : []),
    [values.province],
  );

  const barangayKey =
    tab === "barangay" && values.province && values.city
      ? `${values.province}|${values.city}|${reloadKey}`
      : null;
  useEffect(() => {
    if (barangayKey === null) return;
    let alive = true;
    void fetchBarangays(values.province, values.city)
      .then((list) => {
        if (alive) {
          setBarangayResult({ key: barangayKey, list, error: false });
        }
      })
      .catch(() => {
        if (alive) {
          setBarangayResult({ key: barangayKey, list: [], error: true });
        }
      });
    return () => {
      alive = false;
    };
  }, [barangayKey, values.province, values.city]);
  const barangays =
    barangayResult?.key === barangayKey ? barangayResult.list : [];
  const loadingBarangays =
    barangayKey !== null && barangayResult?.key !== barangayKey;
  const barangayError =
    barangayKey !== null &&
    barangayResult?.key === barangayKey &&
    barangayResult.error;

  const options: { value: string; hint?: string }[] = tab === "province"
    ? provinces.map((name) => ({ value: name }))
    : tab === "city"
      ? cities.map((name) => ({ value: name }))
      : barangays.map((barangay) => ({ value: barangay.name }));

  const filtered = query.trim()
    ? options.filter((option) =>
        option.value.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : options;

  const unavailable =
    (tab === "city" && !values.province) ||
    (tab === "barangay" && (!values.province || !values.city));

  function select(value: string) {
    setQuery("");
    trackFirstParty("CHECKOUT_REGION_SELECTED", { metadata: { level: tab } });
    if (tab === "province") {
      onProvince(value);
      setTab("city");
      return;
    }
    if (tab === "city") {
      onCity(value);
      setTab("barangay");
      return;
    }
    onBarangay(value);
    onDone();
  }

  return (
    <div className="border-t border-border bg-background">
      <div className="flex border-b border-border" role="tablist" aria-label="Region selector">
        {(["province", "city", "barangay"] as RegionTab[]).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => {
              setTab(name);
              setQuery("");
            }}
            className={`flex-1 px-2 py-2.5 text-sm ${
              tab === name
                ? "border-b-2 border-cta font-semibold text-ink"
                : "text-ink-secondary"
            }`}
          >
            {TAB_LABELS[name]}
          </button>
        ))}
      </div>
      {unavailable ? (
        <p className="px-4 py-4 text-sm text-ink-muted">
          {tab === "city"
            ? "Choose a province first."
            : "Choose a city first."}
        </p>
      ) : (
        <>
          <div className="p-3">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${TAB_LABELS[tab].toLowerCase()}`}
              className="h-10 w-full rounded-md border border-border bg-card px-3 text-base text-ink placeholder:text-ink-muted focus:border-cta focus:outline-none"
            />
          </div>
          <ul className="max-h-52 overflow-y-auto" role="listbox">
            {tab === "barangay" && loadingBarangays ? (
              <li className="px-4 py-3 text-sm text-ink-muted">Loading barangays…</li>
            ) : tab === "barangay" && barangayError ? (
              <li
                role="alert"
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-ink-muted"
              >
                <span>Could not load barangays.</span>
                <button
                  type="button"
                  onClick={() => setReloadKey((key) => key + 1)}
                  className="shrink-0 font-medium text-cta hover:underline"
                >
                  Retry
                </button>
              </li>
            ) : filtered.length === 0 ? (
              <li className="px-4 py-3 text-sm text-ink-muted">No match — adjust the search.</li>
            ) : (
              filtered.slice(0, 200).map((option) => (
                <li key={option.value}>
                  <button
                    type="button"
                    onClick={() => select(option.value)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm text-ink hover:bg-primary-light/40"
                  >
                    <span>{option.value}</span>
                    {option.hint ? (
                      <span className="text-xs text-ink-muted">{option.hint}</span>
                    ) : null}
                  </button>
                </li>
              ))
            )}
          </ul>
        </>
      )}
    </div>
  );
}
