"use client";

import { useEffect, useState } from "react";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { readableTextColor } from "@/components/product/pdp-banner";
import { PdpBannerCountdownBadge } from "@/components/product/PdpBannerCountdown";
import { adminApi } from "@/lib/admin-api";
import { useAdminI18n } from "@/lib/admin-i18n";

export interface PdpBannerDraft {
  text: string;
  background: string;
  textColor: string;
}

export const BANNER_DEFAULT_BACKGROUND = "#a85238";
export const BANNER_HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Banners the admin has saved before (backed by the server's banner history).
 * Fetched once per mount, best-effort: a history failure hides the picker
 * instead of blocking the form.
 */
export function usePdpBannerHistory(): PdpBannerDraft[] {
  const [history, setHistory] = useState<PdpBannerDraft[]>([]);
  useEffect(() => {
    let alive = true;
    adminApi
      .listPdpBannerHistory()
      .then((rows) => {
        if (!alive) return;
        setHistory(
          rows.map((row) => ({
            text: row.text,
            background: row.background ?? "",
            textColor: row.textColor ?? "",
          })),
        );
      })
      .catch(() => {
        /* the picker simply stays hidden */
      });
    return () => {
      alive = false;
    };
  }, []);
  return history;
}

export function PdpBannerFields({ id, value, onChange, errors = {}, history = [], countdownEnabled = false }: {
  id: string;
  value: PdpBannerDraft;
  onChange: (patch: Partial<PdpBannerDraft>) => void;
  errors?: Partial<Record<keyof PdpBannerDraft, string>>;
  history?: PdpBannerDraft[];
  /** Preview-only flag; the toggle itself lives beside the banner switch. */
  countdownEnabled?: boolean;
}) {
  const { t } = useAdminI18n();
  const background = BANNER_HEX_COLOR.test(value.background.trim())
    ? value.background.trim() : BANNER_DEFAULT_BACKGROUND;
  const textColor = BANNER_HEX_COLOR.test(value.textColor.trim())
    ? value.textColor.trim() : readableTextColor(background);
  return (
    <div className="mt-3 grid gap-3">
      {history.length > 0 && (
        // Controlled to the placeholder so the same banner can be re-picked
        // after edits; choosing one fills all three fields in one step.
        <Field label={t("product_pdp_banner_history_label")} htmlFor={`${id}-history`}>
          <Select
            id={`${id}-history`}
            value=""
            onChange={(event) => {
              const entry = history[Number(event.target.value)];
              if (!entry) return;
              onChange({
                text: entry.text,
                background: entry.background,
                textColor: entry.textColor,
              });
            }}
          >
            <option value="">{t("product_pdp_banner_history_placeholder")}</option>
            {history.map((entry, index) => (
              <option key={`${entry.text}-${entry.background}-${index}`} value={String(index)}>
                {entry.text}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t("product_pdp_banner_text_label")} htmlFor={`${id}-text`} error={errors.text}>
        <TextInput
          id={`${id}-text`} value={value.text} maxLength={60}
          placeholder={t("product_pdp_banner_text_placeholder")}
          onChange={(event) => onChange({ text: event.target.value })}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["background", "textColor"] as const).map((key) => (
          <Field
            key={key}
            label={t(key === "background" ? "product_pdp_banner_background_label" : "product_pdp_banner_text_color_label")}
            htmlFor={`${id}-${key}`} error={errors[key]}
          >
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={t(key === "background" ? "product_pdp_banner_background_label" : "product_pdp_banner_text_color_label")}
                value={key === "background" ? background : textColor}
                onChange={(event) => onChange({ [key]: event.target.value })}
                className="h-9 w-10 shrink-0 cursor-pointer rounded border border-border bg-card p-0.5"
              />
              <TextInput
                id={`${id}-${key}`} value={value[key]}
                placeholder={key === "background" ? BANNER_DEFAULT_BACKGROUND : t("product_pdp_banner_color_auto")}
                onChange={(event) => onChange({ [key]: event.target.value })}
                className="min-w-0 flex-1"
              />
              {value[key] && (
                <button type="button" onClick={() => onChange({ [key]: "" })}
                  className="shrink-0 text-xs font-medium text-cta hover:underline">
                  {t("product_pdp_banner_color_auto")}
                </button>
              )}
            </div>
          </Field>
        ))}
      </div>
      {value.text.trim() && (
        <div>
          <p className="text-xs text-ink-muted">{t("product_pdp_banner_preview")}</p>
          <p className="mt-1 break-words rounded-lg px-3 py-2 text-center text-sm font-semibold leading-snug"
            style={{ backgroundColor: background, color: textColor }}>
            {value.text.trim()}
            {countdownEnabled && (
              <PdpBannerCountdownBadge hours={23} minutes={59} seconds={59} />
            )}
          </p>
        </div>
      )}
    </div>
  );
}
