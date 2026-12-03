"use client";

import type { ReactNode } from "react";
import type { AdminCatalogGraphDraft } from "@/lib/admin-product-graph";
import { ProductMediaScopesEditor } from "@/components/admin/ProductMediaScopesEditor";
import { ProductCardMediaEditor, type ProductCardMediaEditorProps } from "./ProductCardMediaEditor";
import { ProductMediaReportPanel } from "./ProductMediaReportPanel";
import {
  DetailMediaWorkspace,
  type DetailMediaWorkspaceProps,
} from "@/components/admin/product-form/DetailMediaWorkspace";
import {
  SharedMediaWorkspace,
  type SharedMediaWorkspaceProps,
} from "@/components/admin/product-form/SharedMediaWorkspace";
import { useAdminI18n } from "@/lib/admin-i18n";

export interface ProductMediaPanelProps {
  /** Saved product id; the report only exists after the first save. */
  productId?: string | null;
  graphLocked: boolean;
  graphVersion: number;
  pending: boolean;
  graphDraft: AdminCatalogGraphDraft | null;
  onGraphChange: ((mutate: (draft: AdminCatalogGraphDraft) => void) => void) | null;
  sharedMedia: SharedMediaWorkspaceProps;
  detailMedia: DetailMediaWorkspaceProps;
  cardMediaEditor?: Omit<ProductCardMediaEditorProps, "pending">;
  cardPreview?: ReactNode;
  /** Row the problem rail asked to highlight (media row key). */
  highlightKey?: string | null;
  /** Bumped by every problem-rail jump so a repeat jump reopens the editor. */
  highlightNonce?: number;
}

/**
 * Controlled media-tab composition. ProductForm remains the sole owner of the
 * complete product value; this panel receives controlled shared/detail-media
 * props and the graph media callback, so the three media lines stay separate
 * and shared gallery rows never become graph-scoped rows accidentally.
 */
export function ProductMediaPanel({
  productId = null,
  graphLocked,
  graphVersion,
  pending,
  graphDraft,
  onGraphChange,
  sharedMedia,
  detailMedia,
  cardMediaEditor,
  cardPreview,
  highlightKey = null,
  highlightNonce = 0,
}: ProductMediaPanelProps): ReactNode {
  const { t } = useAdminI18n();
  return (
    <>
      <ProductMediaReportPanel productId={productId} />
      {graphLocked ? (
        <div
          role="alert"
          className="rounded-xl border border-sale/40 bg-sale/5 p-4 text-sm text-red-700"
        >
          {t("product_media_graph_locked", { version: graphVersion })}
        </div>
      ) : null}
      {cardMediaEditor ? (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <ProductCardMediaEditor {...cardMediaEditor} pending={pending || graphLocked} />
          {cardPreview ? <div className="w-full max-w-72 min-w-0 xl:sticky xl:top-4">
            <h3 className="mb-2 text-sm font-semibold text-ink">{t("product_card_preview_title")}</h3>
            {cardPreview}
          </div> : null}
        </div>
      ) : null}
      <fieldset disabled={graphLocked} className="min-w-0">
        <SharedMediaWorkspace
          {...sharedMedia}
          pending={sharedMedia.pending || graphLocked}
        />
      </fieldset>
      {graphDraft && onGraphChange ? (
        <section>
          <h2 className="text-base font-semibold text-ink">{t("product_media_scoped_title")}</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">{t("product_media_scoped_hint")}</p>
          <div className="mt-4">
            <ProductMediaScopesEditor
              draft={graphDraft}
              sharedMedia={sharedMedia.images}
              onChange={onGraphChange}
              pending={pending}
              highlightKey={highlightKey}
              highlightNonce={highlightNonce}
              batchUpload={sharedMedia.batchUpload}
            />
          </div>
        </section>
      ) : null}
      <DetailMediaWorkspace {...detailMedia} />
    </>
  );
}
