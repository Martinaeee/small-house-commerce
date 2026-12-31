"use client";

import { useState, type CSSProperties } from "react";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { optimizedUploadImage, optimizedUploadImageSrcSet, PHONE_IMAGE_WIDTHS } from "@/lib/image-url";

const CONTENT_WIDTHS = [384, 640, 750, 1080, 1440] as const;

export function HomepageContentImage({
  src,
  className,
  style,
  sizes = "100vw",
}: {
  src: string;
  className?: string;
  style?: CSSProperties;
  /** Rendered slot width per breakpoint; lets the browser pick a smaller file. */
  sizes?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <PlaceholderImage label="" className={className} />;
  const phoneSrcSet = optimizedUploadImageSrcSet(src, PHONE_IMAGE_WIDTHS);
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={src}
      src={optimizedUploadImage(src, 1440)}
      srcSet={optimizedUploadImageSrcSet(src, CONTENT_WIDTHS)}
      sizes={sizes}
      alt=""
      loading="lazy"
      className={className}
      style={style}
      onError={() => setFailedSrc(src)}
    />
  );
  if (!phoneSrcSet) return img;
  return (
    // `contents` keeps the picture box out of layout so className sizing on
    // the img still resolves against the caller's container.
    <picture className="contents">
      <source media="(max-width: 1023px)" srcSet={phoneSrcSet} sizes={sizes} />
      {img}
    </picture>
  );
}
