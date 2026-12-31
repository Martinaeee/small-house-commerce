"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useAdminAuth } from "@/components/admin/AdminAuthProvider";
import { useAdminI18n } from "@/lib/admin-i18n";
import { Badge } from "@/components/admin/Badge";
import { Dialog } from "@/components/admin/Dialog";
import { EmptyState } from "@/components/admin/EmptyState";
import { Field, Select, TextInput } from "@/components/admin/Field";
import { PageHeader } from "@/components/admin/PageHeader";
import { Pagination } from "@/components/admin/Pagination";
import { TableSkeleton } from "@/components/admin/Skeleton";
import { Button } from "@/components/ui/Button";
import { optimizedUploadImage } from "@/lib/image-url";
import {
  adminApi,
  formatAmount,
  type AdminProduct,
  type AdminStockPlan,
  type Paged,
  type ProductStatus,
  type SalesStage,
} from "@/lib/admin-api";
import { errorStatus } from "@/lib/admin-auth";

// The SKU list is sourced from GET /admin/products, which also carries each
// SKU's live On hand / Reserved / Available — so every row shows real figures.
// A row adjusted during this session short-circuits to the adjust response's
// numbers instead of waiting for a refetch. No movement history in V1.

const PRODUCT_STATUSES: ProductStatus[] = ["DRAFT", "ACTIVE", "DISABLED"];

// Backend DTO bounds (inventory adjust zod schema).
const MAX_QTY = 1_000_000;
const MAX_REASON = 255;

// A code-like term (contains a "-" or "_", no spaces) is treated as a SKU
// code: the products endpoint only matches product name/slug, so for SKU
// searches we fetch the unfiltered page-set and narrow rows client-side
// (spec §8.5 documented limitation).
const SKU_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*[-_][A-Za-z0-9_-]*$/;
const INTEGER_RE = /^[+-]?\d+$/;

// GET /admin/products returns 403 when the role lacks PRODUCT_MANAGE (the
// route is class-gated; INVENTORY_VIEW alone is insufficient — see task-7
// report "Newly discovered gap"). Retry cannot fix a permission denial.

interface SkuRow {
  productId: string;
  productName: string;
  productStatus: ProductStatus;
  variantId: string;
  variantName: string;
  skuId: string;
  skuCode: string;
  skuStatus: "ACTIVE" | "DISABLED";
  isBundle: boolean;
  price: string | null;
  // Live stock, served with the product payload (available = on_hand −
  // reserved). Absent rows are 0 in the database, so 0 renders as 0.
  onHand: number;
  reserved: number;
  available: number;
  qianyiSkuCode: string | null;
  salesStage: SalesStage;
  trialOrderLimit: number | null;
  expectedArrivalDate: string | null;
  sellable: number;
  openPlanQuantity: number;
  activeQuotaRemaining: number;
  stockPlans: AdminStockPlan[];
  /** Variant-level card cover, so indented SKU rows can show their own image. */
  variantCoverUrl: string | null;
  variantCoverAlt: string | null;
}

const STAGE_LABELS: Record<SalesStage, string> = {
  TRIAL: "测品",
  PROCURING: "采购备货",
  ON_SALE: "正式销售",
  RESTOCKING: "缺货补货",
};

const STAGE_TONES: Record<SalesStage, "green" | "amber" | "neutral" | "red"> = {
  TRIAL: "neutral",
  PROCURING: "amber",
  ON_SALE: "green",
  RESTOCKING: "red",
};

const PLAN_KIND_LABELS: Record<AdminStockPlan["kind"], string> = {
  PURCHASE: "采购",
  REPLENISHMENT: "补货",
};

const PLAN_STATUS_LABELS: Record<AdminStockPlan["status"], string> = {
  CONFIRMED: "已确认",
  PARTIALLY_RECEIVED: "部分到货",
  RECEIVED: "已到货",
  CANCELLED: "已取消",
};

interface SessionStock {
  onHand: number;
  reserved: number;
  available: number;
}

interface AdjustTarget {
  skuId: string;
  skuCode: string;
}

// One table row per variant that HAS a SKU; variants without a SKU (sku=null)
// are skipped.
function flattenProducts(products: AdminProduct[]): SkuRow[] {
  const rows: SkuRow[] = [];
  for (const product of products) {
    for (const variant of product.variants) {
      if (!variant.sku) continue;
      rows.push({
        productId: product.id,
        productName: product.name,
        productStatus: product.status,
        variantId: variant.id,
        variantName: variant.name,
        skuId: variant.sku.id,
        skuCode: variant.sku.skuCode,
        skuStatus: variant.sku.status,
        isBundle: variant.sku.isBundle,
        price: variant.sku.price,
        onHand: variant.sku.onHand,
        reserved: variant.sku.reserved,
        available: variant.sku.availableInventory,
        qianyiSkuCode: variant.sku.qianyiSkuCode ?? null,
        salesStage: variant.sku.salesStage ?? "TRIAL",
        trialOrderLimit: variant.sku.trialOrderLimit ?? null,
        expectedArrivalDate: variant.sku.expectedArrivalDate ?? null,
        sellable: variant.sku.sellableInventory ?? variant.sku.availableInventory,
        openPlanQuantity: variant.sku.openPlanQuantity ?? 0,
        activeQuotaRemaining: variant.sku.activeQuotaRemaining ?? 0,
        stockPlans: variant.sku.stockPlans ?? [],
        variantCoverUrl: variant.cardMedia?.cover?.url ?? null,
        variantCoverAlt: variant.cardMedia?.cover?.altText ?? null,
      });
    }
  }
  return rows;
}

function isSkuQuery(term: string): boolean {
  return SKU_CODE_RE.test(term);
}

function signedQty(n: number): string {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

/**
 * Same cover rule as the admin products list / storefront card: the default
 * variant's cover, then the first variant with a cover, then the shared
 * product gallery (skipping scene shots). Products whose media lives only on
 * variants therefore still get a thumbnail here.
 */
function productThumbnail(
  product: AdminProduct,
): { url: string; altText: string | null } | null {
  const preferred =
    product.variants.find(
      (variant) => variant.id === product.defaultDisplayVariantId,
    ) ?? product.variants[0];
  const cover =
    preferred?.cardMedia?.cover ??
    product.variants.find((variant) => variant.cardMedia?.cover)?.cardMedia?.cover;
  if (cover) return { url: cover.url, altText: cover.altText };
  const image =
    product.images.find((item) => item.type === "IMAGE" && !item.isScene) ??
    product.images.find((item) => item.type === "IMAGE");
  return image ? { url: image.url, altText: image.altText } : null;
}

function InventoryThumbnail({
  product,
  src,
  alt,
  size = "md",
}: {
  product?: AdminProduct;
  src?: string | null;
  alt?: string;
  size?: "md" | "sm";
}) {
  const resolved = src ?? (product ? productThumbnail(product)?.url ?? null : null);
  const resolvedAlt = alt ?? product?.name ?? "";
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const px = size === "sm" ? 36 : 44;
  const box =
    size === "sm"
      ? "h-9 w-9 rounded-md text-xs"
      : "h-11 w-11 rounded-lg text-sm";

  return resolved && resolved !== failedSrc ? (
    // eslint-disable-next-line @next/next/no-img-element -- admin thumbnail using the existing upload optimizer.
    <img
      src={optimizedUploadImage(resolved, size === "sm" ? 72 : 96)}
      alt={resolvedAlt}
      width={px}
      height={px}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(resolved)}
      className={`${box} shrink-0 border border-border object-cover`}
    />
  ) : (
    <span
      aria-hidden
      className={`flex ${box} shrink-0 items-center justify-center border border-border bg-admin-surface-secondary font-semibold uppercase text-ink-muted`}
    >
      {(resolvedAlt.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

function InventorySkuRow({
  row,
  product,
  stock,
  canAdjust,
  busy,
  selectable,
  selected,
  indented = false,
  onToggleSelect,
  onAdjust,
  onStage,
  onPlan,
}: {
  row: SkuRow;
  product?: AdminProduct;
  stock: SessionStock;
  canAdjust: boolean;
  busy: boolean;
  selectable: boolean;
  selected: boolean;
  indented?: boolean;
  onToggleSelect: (skuId: string) => void;
  onAdjust: (row: SkuRow) => void;
  onStage: (row: SkuRow) => void;
  onPlan: (row: SkuRow) => void;
}) {
  const { t } = useAdminI18n();
  const openPlans = row.stockPlans.filter(
    (plan) => plan.status === "CONFIRMED" || plan.status === "PARTIALLY_RECEIVED",
  );
  const nextArrival = openPlans
    .map((plan) => plan.expectedArrivalDate)
    .filter((date): date is string => Boolean(date))
    .sort()[0] ?? row.expectedArrivalDate;
  const lowSellable =
    !row.isBundle && row.salesStage !== "TRIAL" && row.sellable <= 3;

  return (
    <tr className="border-b border-border last:border-0">
      <td className="w-10 px-3 py-3 align-top">
        <input
          type="checkbox"
          aria-label={`选择 SKU ${row.skuCode}`}
          data-testid={`select-sku-${row.skuId}`}
          checked={selected}
          disabled={!selectable}
          title={
            row.isBundle
              ? "虚拟组合库存由组件决定，不能批量调整阶段"
              : !canAdjust
                ? "没有库存调整权限"
                : undefined
          }
          onChange={() => onToggleSelect(row.skuId)}
          className="mt-1 h-4 w-4 rounded border-border accent-cta disabled:cursor-not-allowed disabled:opacity-40"
        />
      </td>
      <td className="px-4 py-3 text-ink">
        {indented ? (
          <div className="flex items-center gap-3 pl-6">
            <span aria-hidden className="h-8 w-px shrink-0 bg-border" />
            <InventoryThumbnail
              product={product}
              src={row.variantCoverUrl ?? undefined}
              alt={
                row.variantCoverUrl
                  ? row.variantCoverAlt ?? row.variantName
                  : undefined
              }
              size="sm"
            />
            <div className="min-w-0 font-medium">{row.variantName}</div>
          </div>
        ) : product ? (
          <div className="flex items-center gap-3">
            <InventoryThumbnail product={product} />
            <div className="min-w-0">
              <div className="font-semibold">{product.name}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                <span>{row.variantName}</span>
                <Badge value={product.status} tone={product.status === "ACTIVE" ? "green" : undefined} />
              </div>
            </div>
          </div>
        ) : (
          <div className="border-l-2 border-border pl-4 text-ink-secondary">{row.variantName}</div>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 font-semibold text-ink">{row.skuCode}</td>
      <td className="whitespace-nowrap px-4 py-3 font-medium text-ink">{formatAmount(row.price)}</td>
      <td className="px-4 py-3">
        <Badge value={row.skuStatus} tone={row.skuStatus === "ACTIVE" ? "green" : "red"} />
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-xs">
        {row.qianyiSkuCode ? (
          <span className="font-mono text-ink-secondary">{row.qianyiSkuCode}</span>
        ) : (
          <a href="/admin/settings/qianyi" className="font-medium text-cta hover:underline">
            去绑定
          </a>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        <Badge value={STAGE_LABELS[row.salesStage]} tone={STAGE_TONES[row.salesStage]} />
        {row.salesStage === "TRIAL" ? (
          <div className="mt-1 text-xs text-ink-muted">
            接单额度 {row.trialOrderLimit ?? 0} · 已占 {row.activeQuotaRemaining}
          </div>
        ) : null}
        {nextArrival ? (
          <div className="mt-1 text-xs text-ink-muted">预计到货 {nextArrival}</div>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        <div className="flex items-baseline gap-2">
          <strong className={`text-2xl font-semibold tabular-nums ${stock.available <= 0 ? "text-admin-error" : "text-ink"}`}>
            {stock.available}
          </strong>
          <span className="text-xs text-ink-secondary">Available</span>
        </div>
        {stock.available <= 0 ? <div className="mt-1 text-xs font-medium text-admin-error">Out of stock</div> : null}
        <div className="mt-1 text-xs text-ink-muted">
          {row.isBundle ? t("inventory_bundle_derived") : <>On hand {stock.onHand} · Reserved {stock.reserved}</>}
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-secondary">
        {row.isBundle ? (
          "—"
        ) : (
          <>
            <div>在途 {row.openPlanQuantity}（{openPlans.length} 单）</div>
            <div>待货订单 {row.activeQuotaRemaining}</div>
          </>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        {row.isBundle ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <>
            <span
              data-testid={`sellable-${row.skuId}`}
              className={`text-lg font-semibold tabular-nums ${
                row.sellable <= 0 || lowSellable
                  ? "text-admin-error"
                  : "text-ink"
              }`}
            >
              {row.sellable}
            </span>
            {lowSellable ? (
              <div className="text-xs font-medium text-admin-error">库存不足</div>
            ) : null}
          </>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        {canAdjust && !row.isBundle ? (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onStage(row)}
              disabled={busy}
              className="text-sm font-semibold text-cta hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline"
            >
              阶段
            </button>
            <button
              type="button"
              onClick={() => onPlan(row)}
              disabled={busy}
              className="text-sm font-semibold text-cta hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline"
            >
              计划
            </button>
            <button
              type="button"
              onClick={() => onAdjust(row)}
              disabled={busy}
              className="text-sm font-semibold text-cta hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline"
            >
              Adjust
            </button>
          </div>
        ) : <span className="text-ink-muted">—</span>}
      </td>
    </tr>
  );
}

function StockAdjustmentField({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  error?: string;
  children: ReactNode;
}) {
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div className="relative">
      <Field label={label} htmlFor={id} error={error}>{children}</Field>
      <button
        type="button"
        aria-label={`${label} help`}
        aria-expanded={helpOpen}
        aria-controls={`${id}-help`}
        onClick={() => setHelpOpen((open) => !open)}
        className="absolute right-0 top-0 flex h-6 w-6 items-center justify-center rounded-full border border-border text-xs font-semibold text-ink-muted hover:border-cta hover:text-cta focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta"
      >
        ?
      </button>
      <p id={`${id}-help`} hidden={!helpOpen} className="mt-2 whitespace-normal break-words text-xs leading-relaxed text-ink-secondary">
        {hint}
      </p>
    </div>
  );
}

function InventoryPageContent() {
  const { hasPermission } = useAdminAuth();
  const { t } = useAdminI18n();
  const canAdjust = hasPermission("INVENTORY_ADJUST");

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // --- URL params: source of truth (same pattern as orders list) -----------

  const search = searchParams.get("search")?.trim() ?? "";
  const rawStatus = searchParams.get("status");
  const status = PRODUCT_STATUSES.includes(rawStatus as ProductStatus)
    ? (rawStatus as ProductStatus)
    : "";
  const page =
    Math.max(1, Number.parseInt(searchParams.get("page") ?? "", 10)) || 1;

  const skuQuery = isSkuQuery(search);
  // SKU-code terms are NOT sent to the server (name/slug match only); they
  // filter the loaded page-set client-side below.
  const serverSearch = skuQuery ? "" : search;
  const filtersActive = Boolean(search || status);

  const patchParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  // Search box keeps instant local state; changes sync to the URL after a
  // 300ms debounce. URL -> input reconciliation happens during render.
  const [searchInput, setSearchInput] = useState(search);
  const [syncedSearch, setSyncedSearch] = useState(search);
  if (search !== syncedSearch) {
    setSyncedSearch(search);
    setSearchInput(search);
  }

  useEffect(() => {
    const timeout = setTimeout(() => {
      const value = searchInput.trim();
      if (value !== search) {
        patchParams({ search: value || null, page: null });
      }
    }, 300);
    return () => clearTimeout(timeout);
  }, [searchInput, search, patchParams]);

  const clearFilters = useCallback(() => {
    setSearchInput("");
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  // --- list data ------------------------------------------------------------

  const [data, setData] = useState<Paged<AdminProduct> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set from the HTTP status (403), not the message body.
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [nonce, setNonce] = useState(0);

  const queryKey = [
    status,
    serverSearch,
    String(page),
    String(nonce),
  ].join("|");
  const [fetchedKey, setFetchedKey] = useState<string | null>(null);
  const loading = fetchedKey !== queryKey;

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    adminApi
      .listProducts({
        status: status || undefined,
        search: serverSearch || undefined,
        page,
      })
      .then((res) => {
        if (!active) return;
        setData(res);
        setError(null);
        setPermissionDenied(false);
        setFetchedKey(queryKey);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setPermissionDenied(errorStatus(err) === 403);
        setError(err instanceof Error ? err.message : "Failed to load SKUs.");
        setFetchedKey(queryKey);
      });
    return () => {
      active = false;
    };
  }, [queryKey, status, serverSearch, page]);

  // --- session stock (spec §8.5: adjusted rows only) ------------------------

  const [sessionStock, setSessionStock] = useState<Record<string, SessionStock>>(
    {},
  );

  const allRows = useMemo(
    () => (data ? flattenProducts(data.items) : []),
    [data],
  );

  /**
   * Products on this page with no SKU-bearing variant. Inventory is per SKU, so
   * these can never appear below — and because they are also unsellable, the
   * omission would otherwise be silent (this is exactly how a freshly created
   * product goes "missing" from inventory).
   */
  const missingSku = useMemo(
    () => (data ? data.items.filter((p) => !p.variants.some((v) => v.sku)) : []),
    [data],
  );
  const rows = useMemo(() => {
    if (!skuQuery) return allRows;
    const needle = search.toLowerCase();
    return allRows.filter((row) => row.skuCode.toLowerCase().includes(needle));
  }, [allRows, skuQuery, search]);

  const groups = useMemo(() => data?.items.flatMap((product) => {
    const productRows = rows.filter((row) => row.productId === product.id);
    return productRows.length > 0 ? [{
      product,
      rows: productRows,
      variantCount: product.variants.filter((variant) => variant.sku).length,
    }] : [];
  }) ?? [], [data, rows]);
  const [expandedProducts, setExpandedProducts] = useState<Record<string, boolean>>({});

  // --- batch selection (checkbox per SKU / per product / select-all) --------

  const [selectedSkuIds, setSelectedSkuIds] = useState<Set<string>>(new Set());
  // Selection belongs to one filtered/paged view: changing filters or page
  // starts fresh instead of silently carrying hidden SKUs into a batch.
  const selectionScopeKey = `${status}|${serverSearch}|${page}|${search}`;
  const [selectionScope, setSelectionScope] = useState(selectionScopeKey);
  if (selectionScope !== selectionScopeKey) {
    setSelectionScope(selectionScopeKey);
    if (selectedSkuIds.size > 0) setSelectedSkuIds(new Set());
  }
  const selectableRows = useMemo(
    () => (canAdjust ? rows.filter((row) => !row.isBundle) : []),
    [canAdjust, rows],
  );
  const selectedRows = useMemo(
    () => selectableRows.filter((row) => selectedSkuIds.has(row.skuId)),
    [selectableRows, selectedSkuIds],
  );
  const allSelectableSelected =
    selectableRows.length > 0 &&
    selectableRows.every((row) => selectedSkuIds.has(row.skuId));
  const someSelectableSelected = selectableRows.some((row) =>
    selectedSkuIds.has(row.skuId),
  );
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        someSelectableSelected && !allSelectableSelected;
    }
  }, [someSelectableSelected, allSelectableSelected]);

  const toggleSkuSelection = useCallback((skuId: string) => {
    setSelectedSkuIds((prev) => {
      const next = new Set(prev);
      if (next.has(skuId)) next.delete(skuId);
      else next.add(skuId);
      return next;
    });
  }, []);

  const toggleGroupSelection = useCallback(
    (skuIds: string[]) => {
      setSelectedSkuIds((prev) => {
        const next = new Set(prev);
        const allOn = skuIds.length > 0 && skuIds.every((id) => next.has(id));
        for (const id of skuIds) {
          if (allOn) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    },
    [],
  );

  const toggleAllSelection = useCallback(() => {
    setSelectedSkuIds((prev) => {
      const next = new Set(prev);
      const allOn =
        selectableRows.length > 0 &&
        selectableRows.every((row) => next.has(row.skuId));
      for (const row of selectableRows) {
        if (allOn) next.delete(row.skuId);
        else next.add(row.skuId);
      }
      return next;
    });
  }, [selectableRows]);

  // --- adjust dialog --------------------------------------------------------

  const [dialog, setDialog] = useState<AdjustTarget | null>(null);
  const [qtyInput, setQtyInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SessionStock | null>(null);
  const [pending, setPending] = useState(false);

  // Carried pattern: guard late setState from an in-flight adjust after
  // unmount (navigation while the request is in flight).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const openAdjust = useCallback((row: SkuRow) => {
    setDialog({ skuId: row.skuId, skuCode: row.skuCode });
    setQtyInput("");
    setReasonInput("");
    setQtyError(null);
    setReasonError(null);
    setServerError(null);
    setNotice(null);
    setPending(false);
  }, []);

  const closeDialog = useCallback(() => {
    // No dismissal while the mutation is in flight.
    if (pending) return;
    setDialog(null);
    setServerError(null);
    setNotice(null);
    setQtyError(null);
    setReasonError(null);
  }, [pending]);

  const parsedQty = useMemo<number | null>(() => {
    const raw = qtyInput.trim();
    if (!INTEGER_RE.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }, [qtyInput]);

  const trimmedReason = reasonInput.trim();
  const confirmationReady =
    parsedQty !== null &&
    parsedQty !== 0 &&
    Math.abs(parsedQty) <= MAX_QTY &&
    trimmedReason.length > 0 &&
    trimmedReason.length <= MAX_REASON;

  const submitAdjust = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!dialog || pending) return;

      // A new attempt clears the previous backend message, even if client
      // validation blocks this submit.
      setServerError(null);

      // Client validation mirrors the backend zod DTO for fast feedback
      // (spec §9); the backend stays the authority.
      let nextQtyError: string | null = null;
      let nextReasonError: string | null = null;
      if (parsedQty === null) {
        nextQtyError = "Enter a whole number.";
      } else if (parsedQty === 0) {
        nextQtyError = "Adjustment quantity must not be zero";
      } else if (Math.abs(parsedQty) > MAX_QTY) {
        nextQtyError = `Quantity must be between −${MAX_QTY.toLocaleString("en-US")} and ${MAX_QTY.toLocaleString("en-US")}.`;
      }
      if (trimmedReason.length === 0) {
        nextReasonError = "Reason is required.";
      } else if (trimmedReason.length > MAX_REASON) {
        nextReasonError = `Reason must be ${MAX_REASON} characters or fewer.`;
      }
      setQtyError(nextQtyError);
      setReasonError(nextReasonError);
      if (nextQtyError || nextReasonError || parsedQty === null) return;

      setPending(true);
      setServerError(null);
      try {
        const result = await adminApi.adjustStock({
          skuId: dialog.skuId,
          quantity: parsedQty,
          reason: trimmedReason,
        });
        if (!mountedRef.current) return;
        // Only rows adjusted this session carry stock figures (gap #1).
        setSessionStock((prev) => ({
          ...prev,
          [dialog.skuId]: result,
        }));
        setNotice(result);
      } catch (err) {
        if (!mountedRef.current) return;
        // 400 (zero / negative-on-hand / missing negative row): keep the
        // dialog open and show the backend message verbatim.
        setServerError(
          err instanceof Error ? err.message : "Adjustment failed.",
        );
      } finally {
        if (mountedRef.current) setPending(false);
      }
    },
    [dialog, pending, parsedQty, trimmedReason],
  );

  // --- stage dialog ---------------------------------------------------------

  const [stageDialogSkuId, setStageDialogSkuId] = useState<string | null>(null);
  const [stageInput, setStageInput] = useState<SalesStage>("ON_SALE");
  const [trialLimitInput, setTrialLimitInput] = useState("");
  const [stageEtaInput, setStageEtaInput] = useState("");
  const [stagePending, setStagePending] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  const stageRow = rows.find((row) => row.skuId === stageDialogSkuId) ?? null;

  const openStage = useCallback((row: SkuRow) => {
    setStageDialogSkuId(row.skuId);
    setStageInput(row.salesStage);
    setTrialLimitInput(row.trialOrderLimit !== null ? String(row.trialOrderLimit) : "");
    setStageEtaInput(row.expectedArrivalDate ?? "");
    setStageError(null);
    setStageNotice(null);
    setStagePending(false);
  }, []);

  const closeStage = useCallback(() => {
    if (stagePending) return;
    setStageDialogSkuId(null);
    setStageError(null);
    setStageNotice(null);
  }, [stagePending]);

  const submitStage = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!stageRow || stagePending) return;
      setStageError(null);
      const rawLimit = trialLimitInput.trim();
      let trialOrderLimit: number | null = null;
      if (rawLimit !== "") {
        if (!INTEGER_RE.test(rawLimit)) {
          setStageError("接单额度必须是整数。");
          return;
        }
        trialOrderLimit = Number(rawLimit);
        if (trialOrderLimit < 0 || trialOrderLimit > MAX_QTY) {
          setStageError("接单额度必须在 0 到 1,000,000 之间。");
          return;
        }
      }
      if (stageInput === "TRIAL" && trialOrderLimit === null) {
        setStageError("测品阶段必须填写接单额度。");
        return;
      }
      if (
        stageInput === "ON_SALE" &&
        stageRow.salesStage !== "ON_SALE" &&
        !stageRow.qianyiSkuCode
      ) {
        setStageError("请先绑定千易 SKU 后再调整为正式销售阶段。");
        return;
      }
      setStagePending(true);
      try {
        await adminApi.updateSkuStage(stageRow.skuId, {
          salesStage: stageInput,
          trialOrderLimit,
          expectedArrivalDate: stageEtaInput || null,
        });
        if (!mountedRef.current) return;
        setStageNotice("销售阶段已更新");
        reload();
      } catch (err) {
        if (!mountedRef.current) return;
        setStageError(err instanceof Error ? err.message : "更新失败");
      } finally {
        if (mountedRef.current) setStagePending(false);
      }
    },
    [stageRow, stagePending, trialLimitInput, stageInput, stageEtaInput, reload],
  );

  // --- batch stage dialog ---------------------------------------------------

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchStage, setBatchStage] = useState<SalesStage>("TRIAL");
  const [batchTrialLimitInput, setBatchTrialLimitInput] = useState("");
  const [batchEtaInput, setBatchEtaInput] = useState("");
  const [batchPending, setBatchPending] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<{
    okCount: number;
    failures: { skuId: string; skuCode: string; error: string }[];
  } | null>(null);

  const batchOnSaleBlockedCount = selectedRows.filter(
    (row) => row.salesStage !== "ON_SALE" && !row.qianyiSkuCode,
  ).length;

  const openBatchStage = useCallback(() => {
    setBatchOpen(true);
    setBatchStage("TRIAL");
    setBatchTrialLimitInput("");
    setBatchEtaInput("");
    setBatchPending(false);
    setBatchError(null);
    setBatchResult(null);
  }, []);

  const closeBatchStage = useCallback(() => {
    if (batchPending) return;
    setBatchOpen(false);
    setBatchError(null);
    setBatchResult(null);
  }, [batchPending]);

  const submitBatchStage = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (batchPending || selectedRows.length === 0) return;
      setBatchError(null);
      const rawLimit = batchTrialLimitInput.trim();
      let trialOrderLimit: number | null = null;
      if (rawLimit !== "") {
        if (!INTEGER_RE.test(rawLimit)) {
          setBatchError("接单额度必须是整数。");
          return;
        }
        trialOrderLimit = Number(rawLimit);
        if (trialOrderLimit < 0 || trialOrderLimit > MAX_QTY) {
          setBatchError("接单额度必须在 0 到 1,000,000 之间。");
          return;
        }
      }
      if (batchStage === "TRIAL" && trialOrderLimit === null) {
        setBatchError("测品阶段必须填写接单额度。");
        return;
      }
      const skuIds = selectedRows.map((row) => row.skuId);
      const codeById = new Map(selectedRows.map((row) => [row.skuId, row.skuCode]));
      setBatchPending(true);
      try {
        const results = await adminApi.updateSkuStageBatch(skuIds, {
          salesStage: batchStage,
          trialOrderLimit,
          expectedArrivalDate: batchEtaInput || null,
        });
        if (!mountedRef.current) return;
        const failures = results
          .filter((item): item is Extract<typeof item, { ok: false }> => !item.ok)
          .map((item) => ({
            skuId: item.skuId,
            skuCode: codeById.get(item.skuId) ?? item.skuId,
            error: item.error,
          }));
        const okCount = results.filter((item) => item.ok).length;
        setBatchResult({ okCount, failures });
        setSelectedSkuIds(new Set(failures.map((item) => item.skuId)));
        if (okCount > 0) reload();
      } catch (err) {
        if (!mountedRef.current) return;
        setBatchError(err instanceof Error ? err.message : "批量调整失败");
      } finally {
        if (mountedRef.current) setBatchPending(false);
      }
    },
    [
      batchPending,
      selectedRows,
      batchTrialLimitInput,
      batchStage,
      batchEtaInput,
      reload,
    ],
  );

  // --- plan dialog ----------------------------------------------------------

  const [planDialogSkuId, setPlanDialogSkuId] = useState<string | null>(null);
  const [planKind, setPlanKind] = useState<"PURCHASE" | "REPLENISHMENT">("PURCHASE");
  const [planQtyInput, setPlanQtyInput] = useState("");
  const [planEtaInput, setPlanEtaInput] = useState("");
  const [planNoteInput, setPlanNoteInput] = useState("");
  const [planPending, setPlanPending] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planNotice, setPlanNotice] = useState<string | null>(null);
  const [receivePlanId, setReceivePlanId] = useState<string | null>(null);
  const [receiveQtyInput, setReceiveQtyInput] = useState("");
  const planRow = rows.find((row) => row.skuId === planDialogSkuId) ?? null;

  const openPlan = useCallback((row: SkuRow) => {
    setPlanDialogSkuId(row.skuId);
    setPlanKind(row.salesStage === "RESTOCKING" ? "REPLENISHMENT" : "PURCHASE");
    setPlanQtyInput("");
    setPlanEtaInput("");
    setPlanNoteInput("");
    setPlanPending(false);
    setPlanError(null);
    setPlanNotice(null);
    setReceivePlanId(null);
    setReceiveQtyInput("");
  }, []);

  const closePlan = useCallback(() => {
    if (planPending) return;
    setPlanDialogSkuId(null);
    setPlanError(null);
    setPlanNotice(null);
    setReceivePlanId(null);
  }, [planPending]);

  const submitPlan = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!planRow || planPending) return;
      setPlanError(null);
      const raw = planQtyInput.trim();
      if (!INTEGER_RE.test(raw)) {
        setPlanError("计划数量必须是整数。");
        return;
      }
      const quantity = Number(raw);
      if (quantity < 1 || quantity > MAX_QTY) {
        setPlanError("计划数量必须在 1 到 1,000,000 之间。");
        return;
      }
      setPlanPending(true);
      try {
        await adminApi.createStockPlan(planRow.skuId, {
          kind: planKind,
          quantity,
          expectedArrivalDate: planEtaInput || null,
          note: planNoteInput.trim() || null,
        });
        if (!mountedRef.current) return;
        setPlanQtyInput("");
        setPlanEtaInput("");
        setPlanNoteInput("");
        setPlanNotice("计划已登记");
        reload();
      } catch (err) {
        if (!mountedRef.current) return;
        setPlanError(err instanceof Error ? err.message : "登记失败");
      } finally {
        if (mountedRef.current) setPlanPending(false);
      }
    },
    [planRow, planPending, planQtyInput, planKind, planEtaInput, planNoteInput, reload],
  );

  const receivePlan = useCallback(
    async (planId: string) => {
      if (planPending) return;
      setPlanError(null);
      const raw = receiveQtyInput.trim();
      if (!INTEGER_RE.test(raw) || Number(raw) < 1) {
        setPlanError("到货数量必须是大于 0 的整数。");
        return;
      }
      setPlanPending(true);
      try {
        await adminApi.receiveStockPlan(planId, Number(raw));
        if (!mountedRef.current) return;
        setReceivePlanId(null);
        setReceiveQtyInput("");
        setPlanNotice("已确认到货，优先分配给待货订单");
        reload();
      } catch (err) {
        if (!mountedRef.current) return;
        setPlanError(err instanceof Error ? err.message : "到货确认失败");
      } finally {
        if (mountedRef.current) setPlanPending(false);
      }
    },
    [planPending, receiveQtyInput, reload],
  );

  const cancelPlan = useCallback(
    async (planId: string) => {
      if (planPending) return;
      setPlanError(null);
      setPlanPending(true);
      try {
        await adminApi.cancelStockPlan(planId);
        if (!mountedRef.current) return;
        setPlanNotice("计划已取消");
        reload();
      } catch (err) {
        if (!mountedRef.current) return;
        setPlanError(err instanceof Error ? err.message : "取消失败");
      } finally {
        if (mountedRef.current) setPlanPending(false);
      }
    },
    [planPending, reload],
  );

  // --- render ---------------------------------------------------------------

  return (
    <div className="w-full max-w-none px-4 py-6 md:px-8">
      <PageHeader
        title={t("inventory_title")}
        subtitle={t("inventory_subtitle")}
      />

      {/* Chinese operator guide for the four-stage stock workflow. */}
      <div className="mt-4 rounded-xl border border-border bg-admin-surface-secondary p-4 text-xs leading-relaxed text-ink-secondary">
        <p className="text-sm font-semibold text-ink">库存与接单额度怎么管理（四阶段）</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <span className="font-semibold">测品阶段</span>（新 SKU 默认进入）：点该行
            <span className="font-semibold">「阶段」</span>选「测品」并填写接单额度；不绑定真实库存，下单只占额度。
          </li>
          <li>
            <span className="font-semibold">采购备货阶段</span>：测品通过后点
            <span className="font-semibold">「计划」</span>登记采购数量与预计到货日；系统自动切到采购备货，按「采购数量 − 待履约订单」计算剩余接单额度。
          </li>
          <li>
            <span className="font-semibold">正式销售阶段</span>：采购计划到货时在「计划」里点
            <span className="font-semibold">「到货」</span>，系统优先把在库库存分配给待货订单，剩余恢复正常销售；切换到正式销售前必须先绑定千易 SKU（绑定入口在本页「千易SKU」列）。
          </li>
          <li>
            <span className="font-semibold">缺货补货阶段</span>：可售 ≤ 3 自动预警；点「计划」登记补货数量与预计到货日，补货到货前可继续接受预订订单，到货后同样优先分配待货订单。
          </li>
        </ol>
        <p className="mt-2">
          勾选左侧复选框（表头全选本页，多款式产品行选中该产品全部 SKU），再点上方「批量调整阶段」可一次修改多个 SKU 的销售阶段、测品额度与预计到货日。
        </p>
        <p className="mt-2">
          可售 = 真实可用（在库 − 占用）+ 在途计划 − 待货订单占用；测品阶段可售 = 接单额度 − 已占额度。
          前台只显示是否有货/可预订和预计到货时间，不显示具体库存数量和测品状态。
        </p>
        <p className="mt-1 text-ink-muted">
          「Adjust」仅调整真实库存（入库填正数、盘亏填负数，Reason 必填），不会改变采购/补货计划；到货入库请优先用计划里的「到货」。
        </p>
      </div>

      {/* Filter bar */}
      <div className="mt-4 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
          <div className="md:min-w-[220px] md:flex-1">
            <Field label="Search" htmlFor="inventory-search">
              <TextInput
                id="inventory-search"
                type="search"
                placeholder="Product name — or a SKU code on this page"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </Field>
          </div>
          <div className="md:w-44">
            <Field label="Product status" htmlFor="inventory-status">
              <Select
                id="inventory-status"
                value={status}
                onChange={(e) =>
                  patchParams({ status: e.target.value || null, page: null })
                }
              >
                <option value="">All statuses</option>
                {PRODUCT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button
            variant="secondary"
            size="md"
            onClick={clearFilters}
            disabled={!filtersActive && searchInput === ""}
          >
            Clear filters
          </Button>
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          Product-name search covers the whole catalog; a SKU-code search
          filters the SKUs on the loaded page only.
        </p>
      </div>

      {/* Table / states */}
      <div className="mt-4">
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : permissionDenied ? (
          <EmptyState
            title="You don't have access to the SKU list."
            hint="Inventory viewing in V1 requires catalog access. Ask a Super Admin to assign product management, or open this page from an adjustment link."
          />
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-border bg-card p-6"
          >
            <p className="text-sm font-semibold text-ink">
              Couldn&apos;t load SKUs.
            </p>
            <p className="mt-1 text-sm text-ink-muted">{error}</p>
            <Button
              variant="secondary"
              size="md"
              onClick={reload}
              className="mt-4"
            >
              Retry
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No SKUs found."
            hint={filtersActive ? "Try clearing the filters." : undefined}
            action={
              filtersActive ? (
                <Button variant="secondary" size="md" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {canAdjust && selectedRows.length > 0 ? (
              <div
                data-testid="inventory-batch-bar"
                className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-cta/30 bg-cta/5 px-4 py-3 text-sm"
              >
                <span className="font-semibold text-ink">
                  已选 {selectedRows.length} 个 SKU
                </span>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={openBatchStage}
                >
                  批量调整阶段
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => setSelectedSkuIds(new Set())}
                >
                  清除选择
                </Button>
              </div>
            ) : null}
            <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[1400px] text-sm">
              <caption className="sr-only">SKU inventory</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="w-10 px-3 py-3">
                    {canAdjust ? (
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="全选本页可调整的 SKU"
                        data-testid="select-all-skus"
                        checked={allSelectableSelected}
                        disabled={selectableRows.length === 0}
                        onChange={toggleAllSelection}
                        className="h-4 w-4 rounded border-border accent-cta disabled:cursor-not-allowed disabled:opacity-40"
                      />
                    ) : null}
                  </th>
                  <th scope="col" className="px-4 py-3">Product / Variant</th>
                  <th scope="col" className="px-4 py-3">SKU Code</th>
                  <th scope="col" className="px-4 py-3">Price</th>
                  <th scope="col" className="px-4 py-3">SKU Status</th>
                  <th scope="col" className="px-4 py-3">千易SKU</th>
                  <th scope="col" className="px-4 py-3">阶段</th>
                  <th scope="col" className="px-4 py-3">真实库存</th>
                  <th scope="col" className="px-4 py-3">在途 / 待货</th>
                  <th scope="col" className="px-4 py-3">可售</th>
                  <th scope="col" className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              {groups.map((group) => {
                const { product } = group;
                const singleVariant = group.variantCount === 1;
                const expansionKey = `${queryKey}|${search}|${product.id}`;
                const expanded = expandedProducts[expansionKey] ?? Boolean(search);
                const variantsId = `inventory-variants-${product.id}`;
                const groupSelectableIds = canAdjust
                  ? group.rows.filter((row) => !row.isBundle).map((row) => row.skuId)
                  : [];
                const groupAllSelected =
                  groupSelectableIds.length > 0 &&
                  groupSelectableIds.every((id) => selectedSkuIds.has(id));
                const groupSomeSelected = groupSelectableIds.some((id) =>
                  selectedSkuIds.has(id),
                );
                const nonBundleRows = group.rows.filter((row) => !row.isBundle);
                const boundCount = group.rows.filter((row) => row.qianyiSkuCode).length;
                const priceNumbers = group.rows
                  .map((row) => (row.price === null ? null : Number(row.price)))
                  .filter((value): value is number => value !== null && Number.isFinite(value));
                const minPrice = priceNumbers.length > 0 ? Math.min(...priceNumbers) : null;
                const maxPrice = priceNumbers.length > 0 ? Math.max(...priceNumbers) : null;
                const priceLabel =
                  minPrice === null || maxPrice === null
                    ? "—"
                    : minPrice === maxPrice
                      ? formatAmount(minPrice)
                      : `${formatAmount(minPrice)} – ${formatAmount(maxPrice)}`;
                const stageCounts = (Object.keys(STAGE_LABELS) as SalesStage[])
                  .map((stage) => ({
                    stage,
                    count: group.rows.filter((row) => row.salesStage === stage).length,
                  }))
                  .filter((entry) => entry.count > 0);
                const realAvailableTotal = nonBundleRows.reduce((sum, row) => sum + row.available, 0);
                const openPlanTotal = nonBundleRows.reduce((sum, row) => sum + row.openPlanQuantity, 0);
                const waitingTotal = nonBundleRows.reduce((sum, row) => sum + row.activeQuotaRemaining, 0);
                const sellableTotal = nonBundleRows.reduce((sum, row) => sum + row.sellable, 0);
                const toggleExpanded = () =>
                  setExpandedProducts((previous) => ({
                    ...previous,
                    [expansionKey]: !expanded,
                  }));

                return (
                  <Fragment key={product.id}>
                    {!singleVariant ? (
                      <tbody>
                        <tr className="border-b border-border bg-admin-surface-secondary/60">
                          <td className="w-10 px-3 py-3">
                            {canAdjust && groupSelectableIds.length > 0 ? (
                              <input
                                type="checkbox"
                                aria-label={`选择 ${product.name} 的全部 SKU`}
                                data-testid={`select-product-${product.id}`}
                                checked={groupAllSelected}
                                ref={(el) => {
                                  if (el) {
                                    el.indeterminate =
                                      groupSomeSelected && !groupAllSelected;
                                  }
                                }}
                                onChange={() =>
                                  toggleGroupSelection(groupSelectableIds)
                                }
                                className="h-4 w-4 rounded border-border accent-cta"
                              />
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              aria-label={`${expanded ? "Collapse" : "Expand"} variants for ${product.name}`}
                              aria-expanded={expanded}
                              aria-controls={variantsId}
                              onClick={toggleExpanded}
                              className="flex w-full items-center gap-3 rounded-lg text-left hover:bg-admin-surface-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta"
                            >
                              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className={`h-4 w-4 shrink-0 text-ink-muted ${expanded ? "rotate-90" : ""}`}>
                                <path d="m6 3 5 5-5 5" />
                              </svg>
                              <InventoryThumbnail product={product} />
                              <span className="min-w-0 flex-1">
                                <span className="block font-semibold text-ink">{product.name}</span>
                                <span className="mt-1 block text-xs text-ink-muted">
                                  {group.rows.length < group.variantCount ? `${group.rows.length} of ` : ""}{group.variantCount} variants
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-muted">
                            {group.rows.length} 个 SKU
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs font-medium text-ink-secondary">
                            {priceLabel}
                          </td>
                          <td className="px-4 py-3">
                            <Badge value={product.status} tone={product.status === "ACTIVE" ? "green" : undefined} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs">
                            {boundCount === 0 ? (
                              <a href="/admin/settings/qianyi" className="font-medium text-cta hover:underline">
                                去绑定
                              </a>
                            ) : (
                              <span className="text-ink-secondary">
                                已绑 {boundCount}/{group.rows.length}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1">
                              {stageCounts.map(({ stage, count }) => (
                                <Badge
                                  key={stage}
                                  value={count > 1 ? `${STAGE_LABELS[stage]} ×${count}` : STAGE_LABELS[stage]}
                                  tone={STAGE_TONES[stage]}
                                />
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {nonBundleRows.length === 0 ? (
                              <span className="text-ink-muted">—</span>
                            ) : (
                              <div className="flex items-baseline gap-1.5">
                                <strong className="text-base font-semibold tabular-nums text-ink">
                                  {realAvailableTotal}
                                </strong>
                                <span className="text-xs text-ink-secondary">Available</span>
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-secondary">
                            {nonBundleRows.length === 0 ? (
                              "—"
                            ) : (
                              <>
                                <div>在途 {openPlanTotal}</div>
                                <div>待货订单 {waitingTotal}</div>
                              </>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {nonBundleRows.length === 0 ? (
                              <span className="text-ink-muted">—</span>
                            ) : (
                              <span
                                className={`text-base font-semibold tabular-nums ${
                                  sellableTotal <= 0 ? "text-admin-error" : "text-ink"
                                }`}
                              >
                                {sellableTotal}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <button
                              type="button"
                              onClick={toggleExpanded}
                              className="text-sm font-semibold text-cta hover:underline"
                            >
                              {expanded ? "收起 SKU" : "展开 SKU"}
                            </button>
                          </td>
                        </tr>
                      </tbody>
                    ) : null}
                    <tbody id={variantsId} hidden={!singleVariant && !expanded}>
                      {singleVariant || expanded ? group.rows.map((row) => (
                        <InventorySkuRow
                          key={`${row.variantId}-${row.skuId}`}
                          row={row}
                          product={product}
                          indented={!singleVariant}
                          stock={sessionStock[row.skuId] ?? row}
                          canAdjust={canAdjust}
                          selectable={canAdjust && !row.isBundle}
                          selected={selectedSkuIds.has(row.skuId)}
                          onToggleSelect={toggleSkuSelection}
                          busy={
                            (pending && dialog?.skuId === row.skuId) ||
                            (stagePending && stageDialogSkuId === row.skuId) ||
                            (planPending && planDialogSkuId === row.skuId)
                          }
                          onAdjust={openAdjust}
                          onStage={openStage}
                          onPlan={openPlan}
                        />
                      )) : null}
                    </tbody>
                  </Fragment>
                );
              })}
            </table>
            </div>
          </>
        )}
      </div>

      {!loading && !error && missingSku.length > 0 ? (
        <p
          data-testid="inventory-missing-sku"
          className="mt-4 rounded-lg border border-sale/40 bg-sale/5 px-4 py-3 text-sm text-ink"
        >
          本页有 <strong className="font-semibold">{missingSku.length}</strong>{" "}
          个商品还没有「款式 + SKU」，因此不会出现在下面的库存表里，也<strong className="font-semibold">无法销售</strong>：
          {missingSku.map((p) => p.name).join("、")}。到商品编辑页的「Variants &amp;
          SKUs」加上一个款式并勾选 Has SKU 即可。
        </p>
      ) : null}

      {/* Stock figures come from the products endpoint now; only a row adjusted
          during this session short-circuits to the adjust response. */}
      {!loading && !error && rows.length > 0 ? (
        <p className="mt-3 text-xs text-ink-muted">
          库存数字为实时读取（On hand 在库 / Reserved 被未完成订单占用 / Available
          可售）；刚调整过的行会立刻显示新数字。V1 暂无库存流水视图。
        </p>
      ) : null}

      {data && !loading && !error && !permissionDenied ? (
        <div className="mt-6">
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onChange={(nextPage) =>
              patchParams({ page: nextPage === 1 ? null : String(nextPage) })
            }
          />
        </div>
      ) : null}

      <Dialog
        open={dialog !== null}
        onClose={closeDialog}
        title="Adjust stock"
        width="sm"
      >
        {dialog ? (
          notice ? (
            <div>
              <p className="text-sm text-ink-secondary">
                SKU <span className="font-semibold">{dialog.skuCode}</span>
              </p>
              <p
                role="status"
                className="mt-3 rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-800"
              >
                Updated — on hand {notice.onHand}, reserved {notice.reserved},
                available {notice.available}
              </p>
              <div className="mt-6 flex justify-end">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={closeDialog}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submitAdjust} noValidate>
              <div className="flex flex-col gap-4">
                <Field label="SKU" htmlFor="adjust-sku">
                  <TextInput
                    id="adjust-sku"
                    value={dialog.skuCode}
                    readOnly
                  />
                </Field>
                <StockAdjustmentField
                  label="Quantity"
                  id="adjust-quantity"
                  error={qtyError ?? undefined}
                  hint="填写本次增减数量，不是目标总库存。入库填正数（如补货 5 件填 5）；出库/盘亏填负数（如 -2）。例如在库 6、占用 3，补货 5 件后在库 11、可用 8。必须是整数，不能为 0。"
                >
                  <TextInput
                    id="adjust-quantity"
                    aria-describedby="adjust-quantity-help"
                    type="number"
                    step={1}
                    min={-MAX_QTY}
                    max={MAX_QTY}
                    inputMode="numeric"
                    placeholder="Positive to add, negative to remove"
                    value={qtyInput}
                    disabled={pending}
                    onChange={(e) => {
                      setQtyInput(e.target.value);
                      if (qtyError) setQtyError(null);
                    }}
                  />
                </StockAdjustmentField>
                <StockAdjustmentField
                  label="Reason"
                  id="adjust-reason"
                  error={reasonError ?? undefined}
                  hint="必填，写清调整原因，如：首批入库 50 件 / 盘点破损 -2。"
                >
                  <TextInput
                    id="adjust-reason"
                    aria-describedby="adjust-reason-help"
                    type="text"
                    maxLength={MAX_REASON}
                    placeholder="Why is stock being adjusted?"
                    value={reasonInput}
                    disabled={pending}
                    onChange={(e) => {
                      setReasonInput(e.target.value);
                      if (reasonError) setReasonError(null);
                    }}
                  />
                </StockAdjustmentField>
              </div>

              {confirmationReady && parsedQty !== null ? (
                <p className="mt-4 text-sm text-ink-secondary">
                  Adjust stock for {dialog.skuCode} by {signedQty(parsedQty)}?
                  Reason: {trimmedReason}.
                </p>
              ) : null}

              {serverError ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800"
                >
                  {serverError}
                </p>
              ) : null}

              <div className="mt-6 flex justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={closeDialog}
                  disabled={pending}
                >
                  Back
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={pending}
                >
                  {pending ? "Working…" : "Adjust"}
                </Button>
              </div>
            </form>
          )
        ) : null}
      </Dialog>

      <Dialog
        open={stageDialogSkuId !== null}
        onClose={closeStage}
        title="设置销售阶段"
        width="md"
      >
        {stageRow ? (
          stageNotice ? (
            <div>
              <p className="text-sm text-ink-secondary">
                SKU <span className="font-semibold">{stageRow.skuCode}</span>
              </p>
              <p role="status" className="mt-3 rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-800">
                {stageNotice}
              </p>
              <div className="mt-6 flex justify-end">
                <Button type="button" variant="primary" size="md" onClick={closeStage}>
                  完成
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submitStage} noValidate>
              <div className="flex flex-col gap-4">
                <Field label="SKU" htmlFor="stage-sku">
                  <TextInput id="stage-sku" value={stageRow.skuCode} readOnly />
                </Field>
                <Field
                  label="销售阶段"
                  htmlFor="stage-select"
                  hint="测品：按接单额度销售，不绑定真实库存；采购备货/缺货补货：登记计划后自动切换；正式销售：按真实库存销售，需先绑定千易 SKU。"
                >
                  <Select
                    id="stage-select"
                    value={stageInput}
                    disabled={stagePending}
                    onChange={(e) => setStageInput(e.target.value as SalesStage)}
                  >
                    {(Object.keys(STAGE_LABELS) as SalesStage[]).map((stage) => {
                      const needsBinding =
                        stage === "ON_SALE" &&
                        stageRow.salesStage !== "ON_SALE" &&
                        !stageRow.qianyiSkuCode;
                      return (
                        <option key={stage} value={stage} disabled={needsBinding}>
                          {STAGE_LABELS[stage]}
                          {needsBinding ? "（需先绑定千易 SKU）" : ""}
                        </option>
                      );
                    })}
                  </Select>
                </Field>
                {stageRow.salesStage !== "ON_SALE" && !stageRow.qianyiSkuCode ? (
                  <p
                    data-testid="stage-qianyi-hint"
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    该 SKU 还没有绑定千易 SKU，暂时不能切换到「正式销售」。请先到{" "}
                    <a href="/admin/settings/qianyi" className="font-semibold underline">
                      千易设置
                    </a>{" "}
                    绑定千易 SKU。
                  </p>
                ) : null}
                <Field
                  label="测品接单额度"
                  htmlFor="stage-trial-limit"
                  hint="仅测品阶段使用：最多可接受多少件订单（含已占用的待履约订单）。"
                >
                  <TextInput
                    id="stage-trial-limit"
                    inputMode="numeric"
                    placeholder="例如 20"
                    value={trialLimitInput}
                    disabled={stagePending}
                    onChange={(e) => setTrialLimitInput(e.target.value)}
                  />
                </Field>
                <Field
                  label="预计到货日期（可选）"
                  htmlFor="stage-eta"
                  hint="测品阶段前台预计交付时间使用；采购/补货阶段优先取计划里的预计到货日。"
                >
                  <TextInput
                    id="stage-eta"
                    type="date"
                    value={stageEtaInput}
                    disabled={stagePending}
                    onChange={(e) => setStageEtaInput(e.target.value)}
                  />
                </Field>
              </div>
              {stageError ? (
                <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
                  {stageError}
                </p>
              ) : null}
              <div className="mt-6 flex justify-end gap-3">
                <Button type="button" variant="secondary" size="md" onClick={closeStage} disabled={stagePending}>
                  返回
                </Button>
                <Button type="submit" variant="primary" size="md" disabled={stagePending}>
                  {stagePending ? "保存中…" : "保存阶段"}
                </Button>
              </div>
            </form>
          )
        ) : null}
      </Dialog>

      <Dialog
        open={batchOpen}
        onClose={closeBatchStage}
        title="批量调整销售阶段"
        width="md"
      >
        {batchResult ? (
          <div data-testid="batch-stage-result">
            <p role="status" className="rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-800">
              成功 {batchResult.okCount} 个
              {batchResult.failures.length > 0
                ? `，失败 ${batchResult.failures.length} 个`
                : ""}
            </p>
            {batchResult.failures.length > 0 ? (
              <>
                <p className="mt-3 text-xs text-ink-secondary">
                  以下 SKU 未修改成功，已保留勾选，可处理后重试：
                </p>
                <ul className="mt-2 flex max-h-56 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2 text-xs">
                  {batchResult.failures.map((item) => (
                    <li key={item.skuId} className="text-red-800">
                      <span className="font-semibold">{item.skuCode}</span>：{item.error}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <div className="mt-6 flex justify-end">
              <Button type="button" variant="primary" size="md" onClick={closeBatchStage}>
                完成
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submitBatchStage} noValidate>
            <p className="text-sm text-ink-secondary">
              将给已选的 <span className="font-semibold text-ink">{selectedRows.length}</span>{" "}
              个 SKU 应用同一个销售阶段。
            </p>
            <div className="mt-4 flex flex-col gap-4">
              <Field
                label="销售阶段"
                htmlFor="batch-stage-select"
                hint="测品：按接单额度销售，不绑定真实库存；采购备货/缺货补货：登记计划后自动切换；正式销售：按真实库存销售，需先绑定千易 SKU。"
              >
                <Select
                  id="batch-stage-select"
                  value={batchStage}
                  disabled={batchPending}
                  onChange={(e) => setBatchStage(e.target.value as SalesStage)}
                >
                  {(Object.keys(STAGE_LABELS) as SalesStage[]).map((stage) => (
                    <option key={stage} value={stage}>
                      {STAGE_LABELS[stage]}
                    </option>
                  ))}
                </Select>
              </Field>
              {batchStage === "ON_SALE" && batchOnSaleBlockedCount > 0 ? (
                <p
                  data-testid="batch-on-sale-hint"
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                >
                  已选 SKU 中有 {batchOnSaleBlockedCount} 个未绑定千易 SKU，这些 SKU 切换到「正式销售」会失败（其余会成功）。
                </p>
              ) : null}
              <Field
                label="测品接单额度"
                htmlFor="batch-stage-trial-limit"
                hint="仅测品阶段使用：每个 SKU 最多可接受多少件订单（含已占用的待履约订单）。"
              >
                <TextInput
                  id="batch-stage-trial-limit"
                  inputMode="numeric"
                  placeholder="例如 100"
                  value={batchTrialLimitInput}
                  disabled={batchPending}
                  onChange={(e) => setBatchTrialLimitInput(e.target.value)}
                />
              </Field>
              <Field
                label="预计到货日期（可选）"
                htmlFor="batch-stage-eta"
                hint="测品阶段前台预计交付时间使用；留空则不修改为具体日期（会清空该字段）。"
              >
                <TextInput
                  id="batch-stage-eta"
                  type="date"
                  value={batchEtaInput}
                  disabled={batchPending}
                  onChange={(e) => setBatchEtaInput(e.target.value)}
                />
              </Field>
            </div>
            {batchError ? (
              <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
                {batchError}
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={closeBatchStage}
                disabled={batchPending}
              >
                返回
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={batchPending || selectedRows.length === 0}
              >
                {batchPending ? "保存中…" : `应用到 ${selectedRows.length} 个 SKU`}
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog
        open={planDialogSkuId !== null}
        onClose={closePlan}
        title="采购 / 补货计划"
        width="lg"
      >
        {planRow ? (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-ink-secondary">
              SKU <span className="font-semibold text-ink">{planRow.skuCode}</span> ·
              当前阶段 {STAGE_LABELS[planRow.salesStage]} · 可售 {planRow.sellable} ·
              待货订单 {planRow.activeQuotaRemaining}
            </div>

            {planNotice ? (
              <p role="status" className="rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-800">
                {planNotice}
              </p>
            ) : null}
            {planError ? (
              <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
                {planError}
              </p>
            ) : null}

            <div>
              <p className="text-xs font-semibold text-ink-secondary">已有计划</p>
              {planRow.stockPlans.length === 0 ? (
                <p className="mt-2 text-sm text-ink-muted">暂无计划。</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {planRow.stockPlans.map((plan) => {
                    const open =
                      plan.status === "CONFIRMED" ||
                      plan.status === "PARTIALLY_RECEIVED";
                    return (
                      <li key={plan.id} className="rounded-lg border border-border p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-ink">
                            {PLAN_KIND_LABELS[plan.kind]} {plan.quantity} 件 · 已到 {plan.receivedQuantity} 件
                            {plan.expectedArrivalDate ? ` · 预计 ${plan.expectedArrivalDate}` : ""}
                          </span>
                          <Badge value={PLAN_STATUS_LABELS[plan.status]} />
                        </div>
                        {plan.note ? <p className="mt-1 text-xs text-ink-muted">{plan.note}</p> : null}
                        {open ? (
                          receivePlanId === plan.id ? (
                            <div className="mt-2 flex flex-wrap items-end gap-2">
                              <Field label="本次到货数量" htmlFor={`receive-qty-${plan.id}`}>
                                <TextInput
                                  id={`receive-qty-${plan.id}`}
                                  type="number"
                                  min={1}
                                  max={plan.remainingQuantity}
                                  value={receiveQtyInput}
                                  disabled={planPending}
                                  onChange={(e) => setReceiveQtyInput(e.target.value)}
                                />
                              </Field>
                              <Button
                                type="button"
                                variant="primary"
                                size="md"
                                disabled={planPending}
                                onClick={() => void receivePlan(plan.id)}
                              >
                                {planPending ? "处理中…" : "确认到货"}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="md"
                                disabled={planPending}
                                onClick={() => setReceivePlanId(null)}
                              >
                                取消
                              </Button>
                            </div>
                          ) : (
                            <div className="mt-2 flex gap-3">
                              <button
                                type="button"
                                disabled={planPending}
                                onClick={() => {
                                  setReceivePlanId(plan.id);
                                  setReceiveQtyInput(String(plan.remainingQuantity));
                                }}
                                className="text-sm font-semibold text-cta hover:underline disabled:text-ink-muted"
                              >
                                到货
                              </button>
                              {plan.receivedQuantity === 0 ? (
                                <button
                                  type="button"
                                  disabled={planPending}
                                  onClick={() => void cancelPlan(plan.id)}
                                  className="text-sm font-semibold text-red-700 hover:underline disabled:text-ink-muted"
                                >
                                  取消计划
                                </button>
                              ) : null}
                            </div>
                          )
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <form onSubmit={submitPlan} noValidate className="border-t border-border pt-4">
              <p className="text-xs font-semibold text-ink-secondary">登记新计划</p>
              <div className="mt-2 grid gap-4 sm:grid-cols-2">
                <Field label="计划类型" htmlFor="plan-kind">
                  <Select
                    id="plan-kind"
                    value={planKind}
                    disabled={planPending}
                    onChange={(e) =>
                      setPlanKind(e.target.value as "PURCHASE" | "REPLENISHMENT")
                    }
                  >
                    <option value="PURCHASE">采购（测品通过后首次备货）</option>
                    <option value="REPLENISHMENT">补货（缺货补货）</option>
                  </Select>
                </Field>
                <Field label="计划数量" htmlFor="plan-quantity">
                  <TextInput
                    id="plan-quantity"
                    type="number"
                    min={1}
                    placeholder="例如 100"
                    value={planQtyInput}
                    disabled={planPending}
                    onChange={(e) => setPlanQtyInput(e.target.value)}
                  />
                </Field>
                <Field label="预计到货日期" htmlFor="plan-eta">
                  <TextInput
                    id="plan-eta"
                    type="date"
                    value={planEtaInput}
                    disabled={planPending}
                    onChange={(e) => setPlanEtaInput(e.target.value)}
                  />
                </Field>
                <Field label="备注（可选）" htmlFor="plan-note">
                  <TextInput
                    id="plan-note"
                    value={planNoteInput}
                    disabled={planPending}
                    onChange={(e) => setPlanNoteInput(e.target.value)}
                  />
                </Field>
              </div>
              <div className="mt-4 flex justify-end gap-3">
                <Button type="button" variant="secondary" size="md" onClick={closePlan} disabled={planPending}>
                  关闭
                </Button>
                <Button type="submit" variant="primary" size="md" disabled={planPending}>
                  {planPending ? "保存中…" : "登记计划"}
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export default function AdminInventoryPage() {
  // useSearchParams requires a Suspense boundary for prerender.
  return (
    <Suspense
      fallback={
        <div className="w-full max-w-none px-4 py-6 md:px-8">
          <TableSkeleton rows={6} cols={6} />
        </div>
      }
    >
      <InventoryPageContent />
    </Suspense>
  );
}
