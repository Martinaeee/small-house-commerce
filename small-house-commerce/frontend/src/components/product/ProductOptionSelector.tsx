"use client";

import { useId, useState, type ReactNode } from "react";

import type {
  StorefrontProductOption,
  StorefrontOptionValue,
  StorefrontProductVariant,
  Product,
} from "@/lib/api";
import { emitCommerceEvent, optionSelectEvent } from "@/lib/commerce-events";
import { resolveSkuProductDimensions } from "./pdp-facts";
import { formatCentimeters } from "./pdp-specification-display";
import { usePdpPurchase } from "./PdpPurchaseProvider";
import { optimizedUploadImage } from "@/lib/image-url";
import { OptionImageLightbox } from "./OptionImageLightbox";
import mobileStyles from "./PdpMobile.module.css";

function isSelectable(variant: StorefrontProductVariant): boolean {
  return variant.sku?.status === "ACTIVE" && variant.sku.price !== null;
}

export function isCompatibleValue(
  productOptions: readonly StorefrontProductOption[],
  variants: readonly StorefrontProductVariant[],
  selectedValueIds: Readonly<Record<string, string>>,
  optionId: string,
  valueId: string,
): boolean {
  const selectedOption = productOptions.find(({ id }) => id === optionId);
  return variants.some((variant) => {
    const values = new Set(variant.optionValueIds);
    if (!values.has(valueId)) return false;
    return productOptions.every((option) => {
      if (
        option.id === optionId ||
        !selectedOption ||
        option.position >= selectedOption.position
      ) {
        return true;
      }
      const selected = selectedValueIds[option.id];
      return selected === undefined || values.has(selected);
    });
  });
}

function isOutOfStockOnly(
  productOptions: readonly StorefrontProductOption[],
  variants: readonly StorefrontProductVariant[],
  selectedValueIds: Readonly<Record<string, string>>,
  optionId: string,
  valueId: string,
): boolean {
  const selectedOption = productOptions.find(({ id }) => id === optionId);
  const matches = variants.filter((variant) => {
    const values = new Set(variant.optionValueIds);
    if (!values.has(valueId)) return false;
    return productOptions.every((option) => {
      if (
        option.id === optionId ||
        !selectedOption ||
        option.position >= selectedOption.position
      ) {
        return true;
      }
      const selected = selectedValueIds[option.id];
      return selected === undefined || values.has(selected);
    });
  });
  return (
    matches.length > 0 &&
    matches.every((variant) => (variant.sku?.availableInventory ?? 0) <= 0)
  );
}

function ValueVisual({
  option,
  value,
}: {
  option: StorefrontProductOption;
  value: StorefrontOptionValue;
}) {
  if (option.presentation === "IMAGE" && value.thumbnailUrl) {
    return (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={optimizedUploadImage(value.thumbnailUrl, 96)}
          alt={value.thumbnailAlt ?? value.label}
          className="h-12 w-12 rounded-md object-cover"
        />
        <span>{value.label}</span>
      </>
    );
  }
  if (option.presentation === "SWATCH") {
    return (
      <>
        <span
          aria-hidden="true"
          className="h-5 w-5 rounded-full border border-black/15"
          style={{ backgroundColor: value.swatchHex ?? "transparent" }}
        />
        <span>{value.label}</span>
      </>
    );
  }
  return <span>{value.label}</span>;
}

/** Separate an explicit measurement suffix only when a real size is displayed. */
function sizeCardName(label: string): string {
  return label.replace(/\s*·\s*\d+(?:\.\d+)?\s*(?:cm|mm|in|m)\s*$/i, "").trim();
}

interface SizeCardMeasurement {
  name: string;
  dimension: string | null;
}

/** Never guess a SKU while other choices are incomplete or incompatible. */
function sizeCardMeasurements(
  product: Pick<Product, "width" | "depth" | "height">,
  variants: readonly StorefrontProductVariant[],
  option: StorefrontProductOption,
  selectedValueIds: Readonly<Record<string, string>>,
  showDimensions: boolean,
): Map<string, SizeCardMeasurement> {
  const axes = [
    { key: "width", letter: "W" },
    { key: "height", letter: "H" },
    { key: "depth", letter: "D" },
  ] as const;
  const rows = option.values.map((value) => {
    const candidates = variants.filter((candidate) =>
      candidate.optionValueIds.includes(value.id) &&
      Object.entries(selectedValueIds).every(
        ([optionId, valueId]) =>
          optionId === option.id || candidate.optionValueIds.includes(valueId),
      ),
    );
    const dimensions = candidates.map((candidate) =>
      candidate.sku?.specificationSource === "BUNDLE_COMPONENTS"
        ? { width: null, height: null, depth: null }
        : resolveSkuProductDimensions(product, candidate.sku),
    );
    const first = dimensions[0];
    const dims = first && dimensions.every((other) =>
      axes.every(({ key }) => other[key] === first[key]),
    ) ? first : { width: null, height: null, depth: null };
    return { value, dims };
  });
  const varyingAxes = axes.filter(({ key }) =>
    new Set(rows.map(({ dims }) => dims[key])).size > 1,
  );
  const displayedAxes = varyingAxes.length ? varyingAxes : axes;

  return new Map(rows.map(({ value, dims }) => {
    const parts = displayedAxes.flatMap(({ key, letter }) => {
      const cm = dims[key];
      return cm == null ? [] : [
        `${formatCentimeters(cm)}${displayedAxes.length > 1 ? letter : ""}`,
      ];
    });
    const dimension = showDimensions && parts.length ? `${parts.join(" × ")} cm` : null;
    return [value.id, {
      name: dimension ? sizeCardName(value.label) : value.label,
      dimension,
    }];
  }));
}

export function ProductOptionSelector({
  lineId,
  instanceId,
  preview = false,
  sizeCards = false,
  imageCards = false,
  sizeGuide,
}: {
  lineId: string;
  instanceId?: string;
  preview?: boolean;
  /** PDP-only compact image cards for SIZE options with real thumbnails. */
  sizeCards?: boolean;
  /** Compact, real option-image cards in the mobile PDP drawer. */
  imageCards?: boolean;
  /** Desktop PDP size-guide trigger, placed beside the size/first option. */
  sizeGuide?: ReactNode;
}) {
  const selectorId = useId();
  // Size-option thumbnail opened in the full-screen viewer, if any.
  const [viewerImage, setViewerImage] = useState<{ url: string; alt: string } | null>(null);
  const {
    product,
    orderLines,
    primaryDerived,
    purchaseLocked,
    selectOption,
    changeLineVariant,
  } = usePdpPurchase();
  const line = orderLines.find((candidate) => candidate.clientLineId === lineId);
  if (!line) return null;

  const variants = product.variants.filter(isSelectable);
  if (variants.length === 0 || (variants.length === 1 && primaryDerived.resolvedVariant !== null)) return null;

  const options = [...product.options].sort(
    (left, right) => left.position - right.position || left.id.localeCompare(right.id),
  );
  const sizeGuideOptionId = sizeGuide
    ? (options.find((option) => option.kind === "SIZE")?.id ?? options[0]?.id)
    : undefined;

  return (
    <>
    <div className="flex flex-col gap-4" data-selector-instance={instanceId}>
      {options.map((option) => {
        const selectedValueId = line.selectedValueIds[option.id];
        const selectedLabel = option.values.find(
          ({ id }) => id === selectedValueId,
        )?.label;
        const missing = primaryDerived.missingOptionIds.includes(option.id);
        const sortedValues = [...option.values].sort(
          (left, right) =>
            left.position - right.position || left.id.localeCompare(right.id),
        );
        const asImageCards = imageCards && sortedValues.length > 0 && sortedValues.every(value => value.thumbnailUrl);
        const asSizeCards =
          sizeCards &&
          option.kind === "SIZE" &&
          sortedValues.length > 0 &&
          sortedValues.every((value) => value.thumbnailUrl);
        const measurements = asSizeCards
          ? sizeCardMeasurements(
              product,
              variants,
              option,
              line.selectedValueIds,
              sortedValues.length === 1,
            )
          : null;
        // The legend repeats the size card's display name, so an operator
        // label that carries its own measurement suffix ("Tall · 121.5 cm")
        // cannot contradict the centimetre dimension printed on the card.
        const selectedDisplayName = selectedValueId
          ? measurements?.get(selectedValueId)?.name ?? selectedLabel
          : selectedLabel;
        return (
          <fieldset key={option.id} className={asSizeCards ? "@container flex min-w-0 flex-col gap-2" : "flex flex-col gap-2"}>
            <legend className="text-sm font-medium text-ink-secondary">
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  {option.name}: {selectedDisplayName ?? `Choose ${option.name}`}
                </span>
                {sizeGuide && option.id === sizeGuideOptionId ? sizeGuide : null}
              </span>
            </legend>
            <div
              role="group"
              aria-label={option.name}
              className={
                asImageCards
                  ? mobileStyles.optionCards
                  : asSizeCards
                  ? `grid gap-2 ${
                      sortedValues.length === 1 ? "grid-cols-1" : "grid-cols-1 @min-[21rem]:grid-cols-2"
                    }`
                  : "flex flex-wrap gap-2"
              }
            >
              {sortedValues.map((value) => {
                const compatible = isCompatibleValue(
                  product.options,
                  variants,
                  line.selectedValueIds,
                  option.id,
                  value.id,
                );
                const outOfStock =
                  compatible &&
                  isOutOfStockOnly(
                    product.options,
                    variants,
                    line.selectedValueIds,
                    option.id,
                    value.id,
                  );
                const selected = selectedValueId === value.id;
                const measurement = measurements?.get(value.id);
                const dimensionId = measurement?.dimension
                  ? `${selectorId}-${value.id}-dimension`
                  : undefined;
                const disabled = purchaseLocked || !compatible;
                const title = !compatible
                  ? `${value.label} is unavailable with your current options`
                  : outOfStock
                    ? `${value.label} is out of stock`
                    : undefined;
                const onSelect = () => {
                  // option_select is the engagement event for an actual
                  // option change on the shared purchase island (PDP,
                  // Quick Add, cart Change Options) — never a conversion.
                  if (!preview && selectedValueId !== value.id) {
                    emitCommerceEvent(
                      optionSelectEvent({
                        productId: product.id,
                        optionKind: option.kind,
                        optionValueId: value.id,
                        selectionSource: "USER",
                      }),
                    );
                  }
                  const invalidatesConfirmedPrimary =
                    line === orderLines[0] &&
                    primaryDerived.purchaseConfirmed &&
                    line.selectedValueIds[option.id] !== value.id;
                  selectOption(lineId, option.id, value.id);
                  if (invalidatesConfirmedPrimary) {
                    changeLineVariant(lineId);
                  }
                };
                const openViewer = () =>
                  setViewerImage({
                    url: value.thumbnailUrl!,
                    alt: value.thumbnailAlt ?? value.label,
                  });

                if (asSizeCards && measurement) {
                  return (
                    <div
                      key={value.id}
                      className={`relative flex min-h-[64px] min-w-0 items-center gap-2.5 rounded-xl border-2 p-2 pr-7 transition-colors ${
                        selected
                          ? "border-cta bg-primary-light/40"
                          : "border-border bg-card hover:border-primary"
                      } ${disabled ? "opacity-40" : ""}`}
                    >
                      <button
                        type="button"
                        onClick={openViewer}
                        aria-label={`View ${measurement.name} size image`}
                        title="View size image"
                        className="group relative h-10 w-10 shrink-0 overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cta"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={optimizedUploadImage(value.thumbnailUrl!, 96)}
                          alt={value.thumbnailAlt ?? value.label}
                          loading="lazy"
                          className="h-10 w-10 object-cover"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 flex items-center justify-center bg-ink/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                            <circle cx="11" cy="11" r="6" />
                            <path d="m20 20-4.2-4.2M11 8.5v5M8.5 11h5" strokeLinecap="round" />
                          </svg>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={onSelect}
                        disabled={disabled}
                        aria-pressed={selected}
                        aria-label={measurement.name}
                        aria-describedby={dimensionId}
                        title={title}
                        className="flex min-w-0 flex-1 items-center text-left disabled:cursor-not-allowed"
                      >
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="break-words text-sm font-semibold leading-tight text-ink">
                            {measurement.name}
                          </span>
                          {measurement.dimension ? (
                            <span id={dimensionId} className="text-[13px] text-ink-secondary">
                              {measurement.dimension}
                            </span>
                          ) : null}
                          {outOfStock ? (
                            <span className="text-xs text-sale">Out of stock</span>
                          ) : null}
                        </span>
                      </button>
                      {selected ? (
                        <span
                          aria-hidden="true"
                          data-testid="option-selected-check"
                          className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-cta text-cta-foreground"
                        >
                          <svg
                            viewBox="0 0 16 16"
                            className="h-3 w-3"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2.2}
                          >
                            <path
                              d="m3.5 8.5 3 3 6-6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      ) : null}
                    </div>
                  );
                }

                if (asImageCards && option.kind === "SIZE" && value.thumbnailUrl) {
                  return (
                    <div
                      key={value.id}
                      className={`flex min-w-0 flex-col overflow-hidden rounded-md border text-left ${
                        selected
                          ? "border-cta bg-primary-light/40 text-cta"
                          : "border-border bg-card text-ink"
                      } ${disabled ? "opacity-40" : ""}`}
                    >
                      <button
                        type="button"
                        onClick={openViewer}
                        aria-label={`View ${value.label} size image`}
                        className="relative block w-full"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={optimizedUploadImage(value.thumbnailUrl, 256)}
                          alt={value.thumbnailAlt ?? value.label}
                          className={mobileStyles.optionCardImage}
                        />
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-white/90 text-ink shadow-sm"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <circle cx="11" cy="11" r="6" />
                            <path d="m20 20-4.2-4.2M11 8.5v5M8.5 11h5" strokeLinecap="round" />
                          </svg>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={onSelect}
                        disabled={disabled}
                        aria-pressed={selected}
                        aria-label={value.label}
                        title={title}
                        className="w-full px-1.5 py-1 text-center text-xs leading-snug disabled:cursor-not-allowed"
                      >
                        {value.label}
                        {outOfStock && <span className="block text-sale">Out of stock</span>}
                      </button>
                    </div>
                  );
                }

                return (
                  <button
                    key={value.id}
                    type="button"
                    onClick={onSelect}
                    disabled={disabled}
                    aria-pressed={selected}
                    aria-label={measurement?.name ?? value.label}
                    aria-describedby={dimensionId}
                    title={title}
                    className={
                      asImageCards
                        ? `flex min-w-0 flex-col overflow-hidden rounded-md border text-left disabled:opacity-40 ${selected ? "border-cta bg-primary-light/40 text-cta" : "border-border bg-card text-ink"}`
                        : `inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                            selected
                              ? "border-cta bg-primary-light/40 text-cta"
                              : "border-border bg-card text-ink hover:border-primary"
                          }`
                    }
                  >
                    {asImageCards ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={optimizedUploadImage(value.thumbnailUrl!, 256)} alt={value.thumbnailAlt ?? value.label} className={mobileStyles.optionCardImage} />
                        <span className="w-full px-1.5 py-1 text-center text-xs leading-snug">{value.label}{outOfStock && <span className="block text-sale">Out of stock</span>}</span>
                      </>
                    ) : (
                      <>
                        <ValueVisual option={option} value={value} />
                        {outOfStock && (
                          <span className="text-xs text-sale">Out of stock</span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
            {missing && line.explicitlyTouchedOptionIds.length > 0 && (
              <p className="text-xs text-sale">Choose {option.name}</p>
            )}
          </fieldset>
        );
      })}
    </div>
    {viewerImage ? (
      <OptionImageLightbox
        url={viewerImage.url}
        alt={viewerImage.alt}
        onClose={() => setViewerImage(null)}
      />
    ) : null}
    </>
  );
}
