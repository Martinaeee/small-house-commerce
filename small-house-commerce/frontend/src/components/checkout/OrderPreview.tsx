"use client";
import Link from "next/link";
import { formatPrice } from "@/components/ui/PriceBox";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { formatOrderOptionsText } from "@/lib/order-options";
import type { CheckoutLine } from "./checkoutItems";
import { optimizedUploadImage } from "@/lib/image-url";
import { videoPlaybackUrl } from "@/lib/video-url";

function PreviewRow({
  line,
  compact = false,
  showFullName = false,
}: {
  line: CheckoutLine;
  compact?: boolean;
  showFullName?: boolean;
}) {
  // Structured option pairs are authoritative on the checkout line; the
  // legacy variant text is the fallback (legacy cart rows, optionless SKUs).
  const optionsText =
    line.options.length > 0 ? formatOrderOptionsText(line.options) : line.variant;
  return (
    <li className={`flex gap-3 py-2 ${compact ? "items-center" : ""}`}>
      <div
        className={`${
          compact ? "h-12 w-12 rounded-md" : "h-14 w-14 rounded-lg"
        } shrink-0 overflow-hidden border border-border`}
      >
        {line.thumbnail ? (
          line.thumbnail.type === "VIDEO" ? (
            <video
              src={videoPlaybackUrl(line.thumbnail.url)}
              muted
              playsInline
              preload="metadata"
              aria-label={line.thumbnail.altText ?? line.name}
              className="h-full w-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={optimizedUploadImage(line.thumbnail.url, 96)}
              alt={line.thumbnail.altText ?? ""}
              className="h-full w-full object-cover"
            />
          )
        ) : (
          <PlaceholderImage label="" className="h-full w-full" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <Link
          href={`/products/${line.slug}`}
          className={`${
            showFullName ? "break-words" : compact ? "line-clamp-1" : "line-clamp-2"
          } text-sm font-medium text-ink hover:text-cta`}
        >
          {line.name}
        </Link>
        <p className="mt-0.5 text-xs text-ink-muted">
          {compact
            ? `Qty ${line.quantity}`
            : `${optionsText ? `${optionsText} · ` : ""}Qty ${line.quantity}`}
        </p>
      </div>
      <div className="shrink-0 text-right">
        {line.unitPrice !== null ? (
          <>
            {line.compareAtPrice != null && line.compareAtPrice > line.unitPrice && (
              <p className="text-xs text-ink-muted line-through">
                {formatPrice(line.compareAtPrice * line.quantity)}
              </p>
            )}
            <p className="text-sm font-semibold text-ink">
              {formatPrice(line.unitPrice * line.quantity)}
            </p>
            {line.quantity > 1 && (
              <p className="text-xs text-ink-muted">{formatPrice(line.unitPrice)} each</p>
            )}
          </>
        ) : (
          <span className="text-sm text-ink-muted">—</span>
        )}
      </div>
    </li>
  );
}

export function OrderPreview({
  lines,
  compact = false,
  showFullName = false,
}: {
  lines: CheckoutLine[];
  compact?: boolean;
  showFullName?: boolean;
}) {
  return (
    <ul
      data-testid={compact ? "order-preview-compact" : undefined}
      className="divide-y divide-border"
    >
      {lines.map((line) => (
        <PreviewRow key={line.key} line={line} compact={compact} showFullName={showFullName} />
      ))}
    </ul>
  );
}
