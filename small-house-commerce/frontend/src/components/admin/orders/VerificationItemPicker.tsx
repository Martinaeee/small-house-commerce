"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useAdminI18n } from "@/lib/admin-i18n";
import { verificationItemTitle, verificationTemplateName } from "@/lib/verification-i18n";
import type {
  AdminVerificationLibraryItem,
  AdminVerificationTemplates,
} from "@/lib/admin-api";

/**
 * Template chooser: opening a template lists its questions with checkboxes,
 * and only the ticked ones are added to the checklist. The old flow added the
 * whole template and made the operator remove what did not apply.
 */
export function VerificationItemPicker({
  templates,
  selectedKeys,
  lockedKeys,
  onAddMany,
  onAddCustom,
}: {
  templates: AdminVerificationTemplates | null;
  selectedKeys: string[];
  /** Questions that already carry a result; they cannot be unticked. */
  lockedKeys: string[];
  onAddMany: (keys: string[]) => void;
  onAddCustom?: () => void;
}) {
  const { t } = useAdminI18n();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const library = templates?.library ?? [];
  const selected = new Set(selectedKeys);
  const locked = new Set(lockedKeys);
  const openTemplate = (templates?.system ?? []).find((template) => template.key === openKey);

  function toggleOpen(key: string) {
    if (openKey === key) {
      setOpenKey(null);
      return;
    }
    const template = (templates?.system ?? []).find((entry) => entry.key === key);
    const initial = new Set((template?.items ?? []).filter((item) => selected.has(item)));
    setChecked(initial);
    setOpenKey(key);
  }

  function toggleItem(key: string) {
    if (locked.has(key)) return;
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function selectAll() {
    if (!openTemplate) return;
    setChecked(new Set(openTemplate.items));
  }

  function clear() {
    if (!openTemplate) return;
    setChecked(new Set(openTemplate.items.filter((key) => locked.has(key))));
  }

  function apply() {
    if (!openTemplate) return;
    onAddMany(openTemplate.items.filter((key) => checked.has(key) && !selected.has(key)));
    setOpenKey(null);
  }

  if (!templates?.system.length) return null;

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[.06em] text-ink-muted">
          {t("verify_assign_templates")}
        </span>
        {(templates.system ?? []).map((template) => (
          <button
            key={template.key}
            type="button"
            onClick={() => toggleOpen(template.key)}
            aria-expanded={openKey === template.key}
            className={`rounded-lg border px-2.5 py-1 text-[11.5px] hover:bg-background ${
              openKey === template.key
                ? "border-cta bg-background text-cta"
                : "border-border bg-card text-ink-secondary"
            }`}
          >
            {verificationTemplateName(t, template.key, template.name)} ({template.items.length})
          </button>
        ))}
        {onAddCustom ? (
          <button
            type="button"
            onClick={onAddCustom}
            className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11.5px] font-semibold text-ink-secondary hover:bg-background"
          >
            {t("verify_assign_add")}
          </button>
        ) : null}
      </div>

      {openTemplate ? (
        <div className="absolute left-0 z-30 mt-2 w-[min(26rem,80vw)] rounded-xl border border-border bg-card p-3 shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
            <p className="text-[12.5px] font-semibold text-ink">
              {verificationTemplateName(t, openTemplate.key, openTemplate.name)}
            </p>
            <div className="flex gap-2 text-[11.5px]">
              <button type="button" onClick={selectAll} className="text-cta hover:underline">
                {t("verify_template_select_all")}
              </button>
              <button type="button" onClick={clear} className="text-ink-muted hover:underline">
                {t("verify_template_clear")}
              </button>
            </div>
          </div>
          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {openTemplate.items.map((key) => {
              const definition: AdminVerificationLibraryItem | undefined = library.find(
                (item) => item.key === key,
              );
              const title = verificationItemTitle(t, key, definition?.title ?? key);
              const isLocked = locked.has(key);
              return (
                <label
                  key={key}
                  className={`flex cursor-pointer items-start gap-2 rounded px-2 py-1 text-[12.5px] ${
                    isLocked ? "cursor-not-allowed opacity-60" : "hover:bg-background"
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label={title}
                    checked={checked.has(key) || isLocked}
                    disabled={isLocked}
                    onChange={() => toggleItem(key)}
                    className="mt-0.5 h-3.5 w-3.5 accent-cta"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-ink-secondary">{title}</span>
                    {isLocked ? (
                      <span className="block text-[10.5px] text-ink-muted">
                        {t("verify_template_locked")}
                      </span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
            <span className="text-[11.5px] text-ink-muted">
              {t("verify_template_selected", {
                count: [...checked].filter((key) => !selected.has(key)).length,
              })}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setOpenKey(null)}
              >
                {t("common_cancel")}
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={apply}>
                {t("verify_template_apply")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
