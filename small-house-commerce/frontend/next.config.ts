import type { NextConfig } from "next";

const API_TARGET = process.env.API_TARGET || "http://localhost:3000";

// Object-storage/CDN base for uploaded media. When set, the optimizer may
// fetch absolute media URLs from this host (remotePatterns below) and
// image-url.ts routes them through /_next/image.
const MEDIA_BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? "").trim();
const mediaRemotePattern = (() => {
  if (!MEDIA_BASE) return null;
  try {
    const url = new URL(MEDIA_BASE);
    return {
      protocol: url.protocol.replace(":", "") as "http" | "https",
      hostname: url.hostname,
      pathname: "/**",
    };
  } catch {
    return null;
  }
})();

const nextConfig: NextConfig = {
  // Minimal self-contained server output for the production Docker image
  // (Task 3). `next dev` is unaffected; rewrites below still apply.
  output: "standalone",

  // Uploaded originals are 1–2.6MB PNGs served raw by the backend, and the
  // bundled /about photography is ~2.8MB of JPEGs; only those two trees are
  // eligible for the built-in optimizer (localPatterns gates every other
  // local path), which resizes and re-encodes to WebP on demand. AVIF
  // encoding is too slow on the container CPU — WebP only.
  images: {
    localPatterns: [{ pathname: "/uploads/**", search: "" }, { pathname: "/about/**", search: "" }],
    ...(mediaRemotePattern ? { remotePatterns: [mediaRemotePattern] } : {}),
    formats: ["image/webp"],
    // Uploaded files are immutable (UUID filenames), so a long TTL is safe and
    // stops returning visitors from re-downloading galleries after four hours.
    // Replacing an image uploads a new file under a new URL.
    minimumCacheTTL: 2592000,
    // Cap the optimizer's on-disk cache. On every fresh frontend process the
    // first /_next/image request triggers ImageOptimizerCache's disk-LRU
    // rebuild, which sequentially reads EVERY cached file before answering —
    // and every other image request waits on it. Uncapped (Next defaults to
    // 50% of free disk) the volume grew to ~8700 files / ~880MB, so on a cold
    // page cache right after a container rebuild the scan took 12-14s. Meta's
    // link-preview crawler gives up at ~7.5s (499s after deploys); real
    // visitors' images stalled for the same window. 200MB keeps the recent
    // working set (~48h of real traffic is ~150-170MB) and bounds the scan to
    // roughly 3s; Next evicts the oldest entries once the cache is over cap.
    maximumDiskCacheSize: 200 * 1024 * 1024,
    // The optimizer rejects any width outside these allowlists; storefront
    // components request 96 (thumbnails), 640 (cards), 1280 (gallery) and
    // 1440/2560/3200 (heroes/content). The 2560/3200 rungs exist for Retina
    // desktops: a 1680 CSS-px screen at DPR 2 needs ~3360 device pixels, and
    // 1440 was being enlarged 2.3x. 96 is already in the default imageSizes.
    deviceSizes: [640, 750, 828, 1080, 1200, 1280, 1440, 1920, 2048, 2560, 3200],
  },

  // Draft preview routes are operator-only (spec §5.2): never cached by
  // shared caches, and `no-referrer` keeps the token-bearing URL out of
  // outbound Referer headers. Next applies these before rendering and its own
  // dynamic-page Cache-Control respects an already-set value (see
  // server/send-payload.js), so `private, no-store` is what ships.
  async headers() {
    return [
      {
        source: "/admin/marketing/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/preview/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // The receipt cookie already keeps the capability out of the URL; the
        // header is defence in depth so no outbound navigation can leak the
        // page (and its order number) through Referer.
        source: "/order-success/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },

  // Proxy the storefront API to the backend so the browser never hits CORS.
  // All API calls from the frontend use relative /api/v1 paths.
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${API_TARGET}/api/v1/:path*`,
      },
      // Local-disk uploaded images are served by the backend (dev convenience:
      // prod Caddy routes /uploads straight to the backend).
      {
        source: "/uploads/:path*",
        destination: `${API_TARGET}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
