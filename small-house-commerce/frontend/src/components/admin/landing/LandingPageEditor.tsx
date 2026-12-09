"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/admin/Badge";
import { MediaAddRow } from "@/components/admin/product-form/MediaAddRow";
import { MediaGallery } from "@/components/admin/product-form/MediaGallery";
import { useMediaBatchUpload, type UploadedMedia } from "@/components/admin/product-form/useMediaBatchUpload";
import { detailScopeFromValue, detailScopeValue, type DetailScopeOption } from "@/lib/admin-detail-scope";
import { newId } from "@/lib/admin-id";
import { useAdminI18n, type TKey } from "@/lib/admin-i18n";
import type { LandingBlock, LandingContent, LandingMedia } from "@/lib/marketing-content";
import {
  marketingApi,
  type LandingProductScopes,
  type MarketingPageDetail,
  type MarketingPageListRow,
  type MarketingPageStatus,
} from "@/lib/marketing-api";
import { SyncLandingChildrenDialog } from "./SyncLandingChildrenDialog";

type Tab = "basic" | "content" | "promo" | "publish" | "preview";

const TAB_KEYS: Record<Tab, TKey> = {
  basic: "landing_editor_tab_basic",
  content: "landing_editor_tab_content",
  promo: "landing_editor_tab_promo",
  publish: "landing_editor_tab_publish",
  preview: "landing_editor_tab_preview",
};

const TABS: Tab[] = ["basic", "content", "promo", "publish", "preview"];

const STATUS_LABEL_KEYS: Record<MarketingPageStatus, TKey> = {
  LIVE: "landing_manage_status_live",
  DRAFT: "landing_manage_status_draft",
  SCHEDULED: "landing_manage_status_scheduled",
  ENDED: "landing_manage_status_ended",
  DISABLED: "landing_manage_status_disabled",
};

const STATUS_TONES: Record<MarketingPageStatus, BadgeTone> = {
  LIVE: "green",
  DRAFT: "amber",
  SCHEDULED: "amber",
  ENDED: "neutral",
  DISABLED: "red",
};

const inputClass =
  "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm text-ink focus:border-cta focus:outline-none disabled:bg-background disabled:text-ink-muted";
const textareaClass =
  "min-h-28 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink focus:border-cta focus:outline-none";
const fieldLabelClass = "block space-y-1 text-sm";
const labelTextClass = "font-semibold text-ink-secondary";
const sectionClass = "rounded-xl border border-border bg-card p-4";
const primaryButton =
  "h-9 rounded-lg bg-cta px-4 text-sm font-semibold text-white hover:bg-cta-hover disabled:cursor-not-allowed disabled:bg-ink-muted";
const secondaryButton =
  "h-9 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-cta hover:border-primary disabled:cursor-not-allowed disabled:text-ink-muted";

function heroBlock(content: LandingContent): Extract<LandingBlock, { type: "hero" }> | null {
  const block = content.blocks.find((item) => item.type === "hero");
  return block?.type === "hero" ? block : null;
}

function toDateTimeLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export interface LandingPageEditorProps {
  productId: string;
  pageId?: string;
}

export function LandingPageEditor({ productId, pageId }: LandingPageEditorProps): ReactNode {
  const router = useRouter();
  const { t } = useAdminI18n();
  const [tab, setTab] = useState<Tab>("basic");
  const [page, setPage] = useState<MarketingPageDetail | null>(null);
  const [content, setContent] = useState<LandingContent | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [savedSignature, setSavedSignature] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newType, setNewType] = useState<"master" | "child">("master");
  const [newParentId, setNewParentId] = useState("");
  const [productPages, setProductPages] = useState<MarketingPageListRow[] | null>(null);
  const [productScopes, setProductScopes] = useState<LandingProductScopes | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const loadKey = `${productId}:${pageId ?? "new"}`;
  const [loadedKey, setLoadedKey] = useState(loadKey);
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setLoading(true);
    setLoadError(null);
    setPage(null);
    setContent(null);
  }

  const uploadPageId = page?.id ?? pageId ?? null;
  const batch = useMediaBatchUpload({
    disabled: !uploadPageId,
    uploader: uploadPageId
      ? (file, contentType) => marketingApi.uploadMedia(uploadPageId, file, contentType)
      : undefined,
  });
  const saving = busy || batch.uploading;

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (pageId) {
        const row = await marketingApi.getPage(pageId);
        if (row.productId !== productId)
          throw new Error("This landing page belongs to a different product.");
        if (!row.draftContent)
          throw new Error("The saved draft is missing.");
        return { row, content: row.draftContent, name: row.name, slug: row.slug };
      }
      const snapshot = await marketingApi.newDraftSnapshot(productId);
      return { row: null, content: snapshot.content, name: "", slug: "" };
    };
    void load()
      .then((result) => {
        if (!active) return;
        setPage(result.row);
        setContent(result.content);
        setName(result.name);
        setSlug(result.slug);
        setSavedSignature(JSON.stringify({ name: result.name, content: result.content }));
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setLoadError(reason instanceof Error ? reason.message : String(reason));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pageId, productId]);

  useEffect(() => {
    let active = true;
    void marketingApi
      .listPages({ productId, pageSize: 100 })
      .then((result) => {
        if (active) setProductPages(result.items);
      })
      .catch(() => {
        if (active) setProductPages([]);
      });
    return () => {
      active = false;
    };
  }, [productId, page?.id]);

  useEffect(() => {
    let active = true;
    void marketingApi
      .productMediaScopes(productId)
      .then((scopes) => {
        if (active) setProductScopes(scopes);
      })
      .catch(() => {
        if (active) setProductScopes({ options: [], variants: [] });
      });
    return () => {
      active = false;
    };
  }, [productId]);

  const signature = useMemo(
    () => (content ? JSON.stringify({ name, content }) : ""),
    [name, content],
  );
  const dirty = Boolean(content && signature !== savedSignature);
  const hero = content ? heroBlock(content) : null;
  const status: MarketingPageStatus = page?.effectiveStatus ?? "DRAFT";
  const isChild = page ? Boolean(page.parentId) : newType === "child";
  const parent = page?.parentId
    ? productPages?.find((row) => row.id === page.parentId) ?? null
    : null;
  const masters = (productPages ?? []).filter((row) => row.parentId === null);
  const children = page
    ? (productPages ?? []).filter((row) => row.parentId === page.id)
    : [];
  const mediaScopeOptions = useMemo<DetailScopeOption[]>(() => {
    const options: DetailScopeOption[] = [];
    for (const option of productScopes?.options ?? []) {
      for (const value of option.values) {
        options.push({ value: `option:${value.id}`, label: `${option.name} = ${value.label}` });
      }
    }
    for (const variant of productScopes?.variants ?? []) {
      options.push({ value: `variant:${variant.id}`, label: variant.name });
    }
    return options;
  }, [productScopes]);

  function replaceBlock(id: string, update: (block: LandingBlock) => LandingBlock): void {
    setContent((current) =>
      current
        ? { ...current, blocks: current.blocks.map((block) => (block.id === id ? update(block) : block)) }
        : current,
    );
  }

  function addBlock(type: "richText" | "custom"): void {
    setContent((current) => {
      if (!current) return current;
      const block: LandingBlock = {
        id: crypto.randomUUID(),
        type,
        sourceKey: null,
        props: { html: "" },
      };
      const tail = current.blocks.findIndex((item) => ["facts", "reviews", "faq"].includes(item.type));
      const index = tail >= 0 ? tail : current.blocks.length;
      const blocks = [...current.blocks];
      blocks.splice(index, 0, block);
      return { ...current, blocks };
    });
  }

  function removeBlock(id: string): void {
    setContent((current) =>
      current ? { ...current, blocks: current.blocks.filter((block) => block.id !== id) } : current,
    );
  }

  function moveBlock(id: string, delta: -1 | 1): void {
    setContent((current) => {
      if (!current) return current;
      const index = current.blocks.findIndex((block) => block.id === id);
      return { ...current, blocks: moveItem(current.blocks, index, index + delta) };
    });
  }

  async function persist(): Promise<MarketingPageDetail> {
    if (!content) throw new Error(t("common_loading"));
    const cleanName = name.trim() || t("landing_editor_untitled");
    if (page) {
      const updated = await marketingApi.saveDraft(page.id, content, page.version, cleanName);
      const nextContent = updated.draftContent ?? content;
      setPage(updated);
      setName(updated.name);
      setContent(nextContent);
      setSavedSignature(JSON.stringify({ name: updated.name, content: nextContent }));
      return updated;
    }
    if (newType === "child" && !newParentId)
      throw new Error(t("landing_field_parent_placeholder"));
    const created = await marketingApi.createPageDraft({
      productId,
      name: cleanName,
      ...(slug.trim() ? { slug: slug.trim() } : {}),
      ...(newType === "child" ? { parentId: newParentId } : { content }),
    });
    return created;
  }

  async function handleSave(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await persist();
      if (!page) {
        router.replace(`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(saved.id)}/edit`);
        return;
      }
      setNotice(t("landing_editor_saved"));
    } catch (reason: unknown) {
      setError(t("landing_editor_save_failed", { message: reason instanceof Error ? reason.message : String(reason) }));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await persist();
      const published = await marketingApi.publish(saved.id, saved.version);
      const nextContent = published.draftContent ?? content;
      setPage(published);
      setName(published.name);
      setContent(nextContent);
      setSavedSignature(JSON.stringify({ name: published.name, content: nextContent }));
      if (!page) {
        router.replace(`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(published.id)}/edit`);
        return;
      }
      setNotice(t("landing_editor_published"));
    } catch (reason: unknown) {
      setError(t("landing_editor_publish_failed", { message: reason instanceof Error ? reason.message : String(reason) }));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="p-6 text-sm text-ink-secondary">{t("common_loading")}</p>;
  }

  if (loadError || !content) {
    return (
      <div className="p-6">
        <Link className="text-sm font-semibold text-cta hover:underline" href={`/admin/products/${encodeURIComponent(productId)}/edit`}>
          ← {t("landing_editor_back")}
        </Link>
        <p role="alert" className="mt-4 rounded-lg bg-admin-error-soft px-3 py-2 text-sm text-admin-error">
          {t("landing_editor_load_failed", { message: loadError ?? "" })}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-10 pt-4 md:px-8">
      <div className="sticky top-14 z-10 -mx-4 mb-6 border-b border-border bg-background/95 px-4 pb-3 pt-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link
            href={`/admin/products/${encodeURIComponent(productId)}/edit`}
            className="text-sm font-semibold text-cta hover:underline"
          >
            ← {t("landing_editor_back")}
          </Link>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="truncate text-base font-semibold text-ink" title={page?.name ?? name}>
                {page?.name || name || t("landing_editor_new")}
              </h1>
              <Badge value={t(STATUS_LABEL_KEYS[status])} tone={STATUS_TONES[status]} />
              {isChild ? <Badge value={t("landing_manage_child")} tone="neutral" /> : null}
              {isChild ? null : <Badge value={t("landing_manage_master")} tone="neutral" />}
              {dirty ? (
                <span className="rounded-full bg-admin-warning-soft px-2 py-0.5 text-xs font-semibold text-admin-warning">
                  {t("landing_editor_dirty")}
                </span>
              ) : null}
            </div>
            {page ? (
              <p className="mt-0.5 break-all text-xs text-ink-muted">
                /lp/{page.slug}
                {page.parentId && parent ? ` · ${t("landing_field_parent")}: ${parent.name}` : ""}
              </p>
            ) : null}
          </div>

          <div className="ml-auto flex flex-wrap items-end gap-2">
            {!page ? (
              <>
                <label className="text-xs font-semibold text-ink-secondary">
                  {t("landing_field_type")}
                  <select
                    className={`${inputClass} mt-1`}
                    value={newType}
                    onChange={(event) => setNewType(event.target.value as "master" | "child")}
                    disabled={saving}
                  >
                    <option value="master">{t("landing_field_type_master")}</option>
                    <option value="child">{t("landing_field_type_child")}</option>
                  </select>
                </label>
                {newType === "child" ? (
                  <label className="min-w-44 text-xs font-semibold text-ink-secondary">
                    {t("landing_field_parent")}
                    <select
                      className={`${inputClass} mt-1`}
                      value={newParentId}
                      onChange={(event) => setNewParentId(event.target.value)}
                      disabled={saving || masters.length === 0}
                    >
                      <option value="">{t("landing_field_parent_placeholder")}</option>
                      {masters.map((master) => (
                        <option key={master.id} value={master.id}>{master.name}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </>
            ) : null}
            {page?.parentId === null ? (
              <button type="button" className={secondaryButton} onClick={() => setSyncOpen(true)} disabled={saving}>
                {t("landing_editor_sync")}
              </button>
            ) : null}
            {page ? (
              <Link
                className={secondaryButton}
                href={`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(page.id)}/preview`}
                target="_blank"
                rel="noreferrer"
              >
                {t("landing_editor_preview")}
              </Link>
            ) : null}
            <button type="button" className={primaryButton} onClick={() => void handleSave()} disabled={saving}>
              {saving ? t("landing_editor_saving") : t("landing_editor_save")}
            </button>
            <button type="button" className={secondaryButton} onClick={() => void handlePublish()} disabled={saving}>
              {saving ? t("landing_editor_publishing") : t("landing_editor_publish")}
            </button>
          </div>
        </div>

        {!page && newType === "child" ? (
          <p className="mt-2 rounded-lg bg-admin-warning-soft px-3 py-2 text-xs text-admin-warning">
            {t("landing_new_child_warning")}
          </p>
        ) : null}
        {error ? <p role="alert" className="mt-2 rounded-lg bg-admin-error-soft px-3 py-2 text-sm text-admin-error">{error}</p> : null}
        {notice ? <p role="status" className="mt-2 rounded-lg bg-admin-success-soft px-3 py-2 text-sm text-admin-success">{notice}</p> : null}

        <div role="tablist" className="mt-3 flex min-w-0 gap-1 overflow-x-auto">
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              onClick={() => setTab(item)}
              className={`shrink-0 border-b-2 px-3 py-2 text-sm font-semibold transition-colors ${
                tab === item ? "border-cta text-cta" : "border-transparent text-ink-secondary hover:text-cta"
              }`}
            >
              {t(TAB_KEYS[item])}
            </button>
          ))}
        </div>
      </div>

      {tab === "basic" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className={sectionClass}>
            <div className="grid gap-3 md:grid-cols-2">
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_name")}</span>
                <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} disabled={saving} />
              </label>
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_slug")}</span>
                {page ? (
                  <input className={inputClass} value={page.slug} disabled readOnly />
                ) : (
                  <input
                    className={inputClass}
                    value={slug}
                    onChange={(event) => setSlug(event.target.value)}
                    placeholder="lp-christmas"
                    disabled={saving}
                  />
                )}
              </label>
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_type")}</span>
                <input
                  className={inputClass}
                  value={t(isChild ? "landing_field_type_child" : "landing_field_type_master")}
                  readOnly
                  disabled
                />
              </label>
              {page?.parentId ? (
                <label className={fieldLabelClass}>
                  <span className={labelTextClass}>{t("landing_field_parent")}</span>
                  <input className={inputClass} value={parent?.name ?? page.parentId} readOnly disabled />
                </label>
              ) : null}
            </div>
            {!page ? (
              <p className="mt-3 text-xs text-ink-muted">
                {newType === "child" ? t("landing_new_child_warning") : t("landing_media_save_first")}
              </p>
            ) : null}
          </div>
          <aside className={sectionClass}>
            <h2 className="text-sm font-semibold text-ink">{t("landing_editor_status")}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge value={t(STATUS_LABEL_KEYS[status])} tone={STATUS_TONES[status]} />
              {page ? <span className="text-xs text-ink-secondary">{t("landing_manage_updated", { date: new Date(page.updatedAt).toLocaleDateString() })}</span> : null}
            </div>
            {page ? (
              <p className="mt-2 text-xs text-ink-secondary">
                {page.hasUnpublishedChanges ? t("marketing_unpublished") : t("landing_editor_published")}
              </p>
            ) : null}
          </aside>
        </div>
      ) : null}

      {tab === "content" ? (
        <div className="space-y-4">
          {content.blocks.map((block, index) => (
            <section key={block.id} className={sectionClass}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-background px-1.5 text-xs font-semibold tabular-nums text-ink-secondary">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="text-sm font-semibold text-ink">{blockTitle(block, t)}</span>
                  <Badge value={block.type} tone="neutral" />
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" className="h-7 rounded border border-border px-2 text-xs" onClick={() => moveBlock(block.id, -1)} disabled={index === 0 || saving}>↑</button>
                  <button type="button" className="h-7 rounded border border-border px-2 text-xs" onClick={() => moveBlock(block.id, 1)} disabled={index === content.blocks.length - 1 || saving}>↓</button>
                  {block.type === "richText" || block.type === "custom" ? (
                    <button type="button" className="h-7 rounded border border-border px-2 text-xs text-admin-error" onClick={() => removeBlock(block.id)} disabled={saving}>
                      {t("common_delete")}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="mt-3">
                {block.type === "hero" ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className={fieldLabelClass}>
                      <span className={labelTextClass}>{t("landing_field_hero_title")}</span>
                      <input
                        className={inputClass}
                        value={block.props.title}
                        onChange={(event) => replaceBlock(block.id, (current) => current.type === "hero" ? { ...current, props: { ...current.props, title: event.target.value } } : current)}
                        disabled={saving}
                      />
                    </label>
                    <label className={fieldLabelClass}>
                      <span className={labelTextClass}>{t("landing_field_hero_tagline")}</span>
                      <input
                        className={inputClass}
                        value={block.props.tagline ?? ""}
                        onChange={(event) => replaceBlock(block.id, (current) => current.type === "hero" ? { ...current, props: { ...current.props, tagline: event.target.value || null } } : current)}
                        disabled={saving}
                      />
                    </label>
                  </div>
                ) : null}
                {block.type === "gallery" || block.type === "detail" ? (
                  <LandingMediaEditor
                    block={block}
                    batch={batch}
                    pageId={uploadPageId}
                    scopeOptions={mediaScopeOptions}
                    onChange={(update) =>
                      replaceBlock(block.id, (current) =>
                        current.type === "gallery" || current.type === "detail"
                          ? { ...current, props: { ...current.props, media: update(current.props.media) } }
                          : current,
                      )
                    }
                    disabled={saving}
                  />
                ) : null}
                {block.type === "richText" || block.type === "custom" ? (
                  <label className={fieldLabelClass}>
                    <span className={labelTextClass}>HTML</span>
                    <textarea
                      className={textareaClass}
                      value={block.props.html}
                      onChange={(event) => replaceBlock(block.id, (current) => current.type === "richText" || current.type === "custom" ? { ...current, props: { html: event.target.value } } : current)}
                      disabled={saving}
                    />
                  </label>
                ) : null}
                {block.type === "buy" || block.type === "facts" || block.type === "reviews" || block.type === "faq" ? (
                  <p className="text-sm text-ink-secondary">{t("landing_content_fixed")}</p>
                ) : null}
              </div>
            </section>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={() => addBlock("richText")} disabled={saving}>
              + {t("landing_content_rich")}
            </button>
            <button type="button" className={secondaryButton} onClick={() => addBlock("custom")} disabled={saving}>
              + {t("landing_content_custom")}
            </button>
          </div>
        </div>
      ) : null}

      {tab === "promo" ? (
        <div className="grid gap-4 md:grid-cols-2">
          <section className={sectionClass}>
            <h2 className="text-sm font-semibold text-ink">{t("landing_field_promo_headline")}</h2>
            <div className="mt-3 space-y-3">
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_promo_headline")}</span>
                <input
                  className={inputClass}
                  value={hero?.props.promoHeadline ?? ""}
                  onChange={(event) => {
                    if (!hero) return;
                    replaceBlock(hero.id, (current) => current.type === "hero" ? { ...current, props: { ...current.props, promoHeadline: event.target.value || null } } : current);
                  }}
                  disabled={saving || !hero}
                />
              </label>
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_promo_subtext")}</span>
                <textarea
                  className={textareaClass}
                  value={hero?.props.promoSubtext ?? ""}
                  onChange={(event) => {
                    if (!hero) return;
                    replaceBlock(hero.id, (current) => current.type === "hero" ? { ...current, props: { ...current.props, promoSubtext: event.target.value || null } } : current);
                  }}
                  disabled={saving || !hero}
                />
              </label>
            </div>
          </section>
          <section className={sectionClass}>
            <h2 className="text-sm font-semibold text-ink">SEO</h2>
            <div className="mt-3 space-y-3">
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_seo_title")}</span>
                <input
                  className={inputClass}
                  value={content.seoTitle ?? ""}
                  onChange={(event) => setContent({ ...content, seoTitle: event.target.value || null })}
                  disabled={saving}
                />
              </label>
              <label className={fieldLabelClass}>
                <span className={labelTextClass}>{t("landing_field_seo_description")}</span>
                <textarea
                  className={textareaClass}
                  value={content.seoDescription ?? ""}
                  onChange={(event) => setContent({ ...content, seoDescription: event.target.value || null })}
                  disabled={saving}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={fieldLabelClass}>
                  <span className={labelTextClass}>{t("landing_field_start_at")}</span>
                  <input
                    type="datetime-local"
                    className={inputClass}
                    value={toDateTimeLocal(content.startAt)}
                    onChange={(event) => setContent({ ...content, startAt: fromDateTimeLocal(event.target.value) })}
                    disabled={saving}
                  />
                </label>
                <label className={fieldLabelClass}>
                  <span className={labelTextClass}>{t("landing_field_end_at")}</span>
                  <input
                    type="datetime-local"
                    className={inputClass}
                    value={toDateTimeLocal(content.endAt)}
                    onChange={(event) => setContent({ ...content, endAt: fromDateTimeLocal(event.target.value) })}
                    disabled={saving}
                  />
                </label>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {tab === "publish" ? (
        <div className={sectionClass}>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">{t("landing_editor_tab_publish")}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge value={t(STATUS_LABEL_KEYS[status])} tone={STATUS_TONES[status]} />
                {page ? <span className="text-xs text-ink-secondary">rev {page.publishedRevision}</span> : null}
              </div>
              {page ? (
                <p className="mt-2 text-xs text-ink-secondary">
                  {t("landing_field_public_url")}:{" "}
                  <a className="font-semibold text-cta hover:underline" href={`/lp/${page.slug}`} target="_blank" rel="noreferrer">
                    /lp/{page.slug}
                  </a>
                </p>
              ) : (
                <p className="mt-2 text-xs text-ink-muted">{t("landing_media_save_first")}</p>
              )}
            </div>
            <div className="flex flex-wrap items-start gap-2">
              <button type="button" className={primaryButton} onClick={() => void handlePublish()} disabled={saving}>
                {saving ? t("landing_editor_publishing") : t("landing_editor_publish")}
              </button>
              {page ? (
                <Link className={secondaryButton} href={`/lp/${page.slug}`} target="_blank" rel="noreferrer">
                  {t("landing_editor_preview")}
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {tab === "preview" ? (
        <div className={sectionClass}>
          {page ? (
            <>
              <p className="mb-2 text-xs text-ink-secondary">{t("marketing_preview_notice")}</p>
              <iframe
                title={t("landing_editor_preview")}
                src={`/admin/products/${encodeURIComponent(productId)}/landing-pages/${encodeURIComponent(page.id)}/preview`}
                className="h-[70vh] w-full rounded-lg border border-border bg-white"
              />
            </>
          ) : (
            <p className="text-sm text-ink-secondary">{t("landing_media_save_first")}</p>
          )}
        </div>
      ) : null}

      {page && syncOpen ? (
        <SyncLandingChildrenDialog
          open
          page={page}
          initialChildren={children}
          onClose={() => setSyncOpen(false)}
          onSynced={(count) => setNotice(t("landing_sync_done", { count }))}
        />
      ) : null}
    </div>
  );
}

function blockTitle(block: LandingBlock, t: (key: TKey) => string): string {
  switch (block.type) {
    case "hero":
      return t("landing_content_hero");
    case "gallery":
      return t("landing_content_gallery");
    case "detail":
      return t("landing_content_detail");
    case "richText":
      return t("landing_content_rich");
    case "custom":
      return t("landing_content_custom");
    default:
      return t("landing_content_fixed");
  }
}

const OTHER_SCOPE = "__other__";

function LandingMediaEditor({
  block,
  batch,
  pageId,
  onChange,
  disabled,
  scopeOptions,
}: {
  block: Extract<LandingBlock, { type: "gallery" | "detail" }>;
  batch: ReturnType<typeof useMediaBatchUpload>;
  pageId: string | null;
  onChange: (update: (media: LandingMedia[]) => LandingMedia[]) => void;
  disabled: boolean;
  scopeOptions: readonly DetailScopeOption[];
}): ReactNode {
  const { t } = useAdminI18n();
  const media = block.props.media;
  const pending = disabled || !pageId || batch.uploading;
  const targetKey = block.id;
  const [viewScope, setViewScope] = useState("");
  const knownScopes = useMemo(
    () => new Set(scopeOptions.map((option) => option.value)),
    [scopeOptions],
  );
  const isOther = viewScope === OTHER_SCOPE;
  const belongsToView = (item: LandingMedia): boolean => {
    const value = detailScopeValue(item);
    if (isOther) return value !== "" && !knownScopes.has(value);
    return value === viewScope;
  };
  const visible = media
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => belongsToView(item));
  const orphanCount = media.filter((item) => {
    const value = detailScopeValue(item);
    return value !== "" && !knownScopes.has(value);
  }).length;
  // Carousel grouping (detail only), mirroring the product editor: tick
  // consecutive rows in the current scope, then "make carousel group".
  const isDetail = block.type === "detail";
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const visibleKeys = new Set(visible.map(({ index }) => String(index)));
  const selection = new Set([...ticked].filter((key) => visibleKeys.has(key)));
  const selectedPositions = visible
    .map((entry, position) => (selection.has(String(entry.index)) ? position : -1))
    .filter((position) => position >= 0);
  const contiguous = selectedPositions.length >= 2 && selectedPositions.every(
    (value, position) => position === 0 || value === selectedPositions[position - 1]! + 1,
  );
  const allGrouped = selectedPositions.length > 0 && selectedPositions.every(
    (position) => Boolean(visible[position]?.item.groupKey?.trim()),
  );
  const groupNumberByKey = new Map(
    [...new Set(visible.map(({ item }) => item.groupKey?.trim()).filter((key): key is string => Boolean(key)))]
      .map((key, position) => [key, position + 1]),
  );
  const changeViewScope = (value: string): void => {
    setViewScope(value);
    setTicked(new Set());
  };
  const toggleSelect = (key: string): void => {
    setTicked((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const markCarousel = (): void => {
    const groupKey = newId();
    onChange((current) => current.map((item, index) => (selection.has(String(index)) ? { ...item, groupKey } : item)));
    setTicked(new Set());
  };
  const unmarkCarousel = (): void => {
    onChange((current) => current.map((item, index) => (selection.has(String(index)) ? { ...item, groupKey: null } : item)));
    setTicked(new Set());
  };
  const bindScope = detailScopeFromValue(isOther ? "" : viewScope);
  const addMedia = (item: UploadedMedia): void => {
    if (isOther) return;
    onChange((current) => [
      ...current,
      {
        ...item,
        altText: null,
        optionValueId: bindScope.optionValueId || null,
        variantId: bindScope.variantId || null,
      },
    ]);
  };
  const moveInScope = (key: string, delta: -1 | 1): void => {
    onChange((current) => {
      const currentPositions = current
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => belongsToView(item))
        .map((entry) => entry.index);
      const position = currentPositions.indexOf(Number(key));
      const target = currentPositions[position + delta];
      if (position < 0 || target === undefined) return current;
      const next = [...current];
      const source = currentPositions[position];
      [next[source], next[target]] = [next[target], next[source]];
      return next;
    });
  };
  const reorderInScope = (from: number, to: number): void => {
    onChange((current) => {
      const currentVisible = current
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => belongsToView(item));
      const ordered = currentVisible.map((entry) => entry.item);
      const [moved] = ordered.splice(from, 1);
      if (!moved) return current;
      ordered.splice(to, 0, moved);
      const next = [...current];
      currentVisible.forEach((entry, index) => {
        next[entry.index] = ordered[index];
      });
      return next;
    });
  };
  const scopeChoices = scopeOptions.length > 0 || orphanCount > 0;
  return (
    <div className="space-y-3">
      {scopeChoices ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
            {t("landing_media_scope_view")}
            <select
              className="h-9 rounded-lg border border-border bg-card px-2 text-sm text-ink"
              aria-label={t("landing_media_scope_view")}
              value={viewScope}
              onChange={(event) => changeViewScope(event.target.value)}
              disabled={disabled}
            >
              <option value="">{t("landing_media_scope_shared")}</option>
              {scopeOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
              {orphanCount > 0 ? (
                <option value={OTHER_SCOPE}>{t("landing_media_scope_other", { count: orphanCount })}</option>
              ) : null}
            </select>
          </label>
          <span className="text-xs text-ink-muted">{t("landing_media_scope_note")}</span>
        </div>
      ) : null}
      {isOther ? (
        <p className="text-xs text-ink-muted">{t("landing_media_scope_other_note")}</p>
      ) : (
        <MediaAddRow
          disabled={pending}
          batchUpload={batch}
          targetKey={targetKey}
          onAddMedia={addMedia}
        />
      )}
      {!pageId ? <p className="text-xs text-ink-muted">{t("landing_media_save_first")}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <span>{isDetail ? t("landing_media_carousel_hint") : null}</span>
        <span className="rounded-full bg-background px-2 py-0.5 text-ink-secondary">{t("landing_media_count", { count: visible.length })}</span>
      </div>
      {isDetail && selection.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-background px-3 py-2">
          <span className="text-sm text-ink-secondary">{t("landing_media_selected_count", { count: selection.size })}</span>
          <button
            type="button"
            onClick={markCarousel}
            disabled={!contiguous}
            title={contiguous ? undefined : t("landing_media_not_contiguous")}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-cta px-3 text-xs font-semibold text-white transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("landing_media_set_carousel")}
          </button>
          <button
            type="button"
            onClick={unmarkCarousel}
            disabled={!allGrouped}
            className="inline-flex h-8 items-center justify-center rounded-lg border border-border px-3 text-xs font-semibold text-cta transition-colors hover:border-cta disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("landing_media_unset_carousel")}
          </button>
          <button type="button" onClick={() => setTicked(new Set())} className="text-xs text-ink-secondary hover:text-ink">
            {t("landing_media_clear_selection")}
          </button>
          {!contiguous ? <span className="text-xs text-sale">{t("landing_media_not_contiguous")}</span> : null}
        </div>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-ink-secondary">
          {media.length === 0 ? t("landing_media_empty") : t("landing_media_scope_empty")}
        </p>
      ) : (
        <MediaGallery
          scope={t(block.type === "gallery" ? "landing_content_gallery" : "landing_content_detail")}
          indexed
          rail
          pending={pending}
          items={visible.map(({ item, index }) => {
            const groupKey = item.groupKey?.trim() || "";
            const groupNumber = groupKey ? groupNumberByKey.get(groupKey) ?? 0 : 0;
            return {
              key: String(index),
              url: item.url,
              type: item.type,
              altText: item.altText ?? "",
              scopeLabel: groupNumber ? t("landing_media_carousel_chip", { index: groupNumber }) : undefined,
            };
          })}
          labels={{
            type: (number) => t("landing_media_type") + ` ${number}`,
            url: (number) => t("landing_media_url") + ` ${number}`,
            alt: (number) => t("landing_media_alt") + ` ${number}`,
            previous: (number) => t("landing_media_up") + ` ${number}`,
            next: (number) => t("landing_media_down") + ` ${number}`,
            remove: t("common_delete"),
            select: (number) => t("landing_media_select", { number }),
          }}
          onPatch={(key, patch) => {
            const index = Number(key);
            onChange((current) => current.map((item, position) => (position === index ? { ...item, ...patch, altText: patch.altText ?? null } : item)));
          }}
          onRemove={(key) => onChange((current) => current.filter((_, index) => String(index) !== key))}
          onMove={moveInScope}
          onReorder={reorderInScope}
          selection={isDetail ? selection : undefined}
          onToggleSelect={isDetail ? toggleSelect : undefined}
          onUpload={async (key, file) => {
            if (!pageId) return;
            const index = Number(key);
            const item = media[index];
            if (!item) return;
            await batch.upload([file], {
              key: targetKey,
              operation: "REPLACE",
              kind: item.type === "VIDEO" ? "video" : "image",
              onAddMedia: (uploaded) =>
                onChange((current) => current.map((row, position) => (position === index ? { ...row, url: uploaded.url, type: uploaded.type } : row))),
            });
          }}
        />
      )}
    </div>
  );
}
