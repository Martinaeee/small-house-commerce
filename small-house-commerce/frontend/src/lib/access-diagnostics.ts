import type { AdminAccessErrorRow, AdminAccessReport } from "@/lib/admin-api";

export type RequestKind = "image" | "api" | "page" | "static" | "other";

export interface ParsedRequest {
  kind: RequestKind;
  /** Human-readable resource name derived from the URL, never invented. */
  name: string;
  /** Full URI as logged. */
  uri: string;
  /** The width the image optimizer was asked for, when present. */
  imageWidth: number | null;
  /** The underlying uploaded file name behind `/_next/image?url=...`. */
  sourceFile: string | null;
}

/**
 * Classifies a logged URI. Everything here is derived from the URL alone; we
 * never guess which page a resource belongs to, because the access log does
 * not record a referer we can trust.
 */
export function parseRequest(uri: string): ParsedRequest {
  let pathname = uri;
  let query = "";
  const q = uri.indexOf("?");
  if (q >= 0) {
    pathname = uri.slice(0, q);
    query = uri.slice(q + 1);
  }

  if (pathname === "/_next/image") {
    const params = new URLSearchParams(query);
    const source = params.get("url") ?? "";
    const width = Number(params.get("w"));
    return {
      kind: "image",
      name: source ? source.split("/").pop() || source : "image",
      uri,
      imageWidth: Number.isFinite(width) ? width : null,
      sourceFile: source ? source.split("/").pop() || source : null,
    };
  }

  if (pathname.startsWith("/_next/static/") || pathname.startsWith("/_next/")) {
    return {
      kind: "static",
      name: pathname.split("/").pop() || pathname,
      uri,
      imageWidth: null,
      sourceFile: null,
    };
  }

  if (pathname.startsWith("/api/")) {
    return {
      kind: "api",
      name: pathname.replace(/^\/api\/v\d+/, "") || pathname,
      uri,
      imageWidth: null,
      sourceFile: null,
    };
  }

  return {
    kind: "page",
    name: pathname === "/" ? "/" : pathname,
    uri,
    imageWidth: null,
    sourceFile: null,
  };
}

export type ErrorVerdict = "server" | "client" | "neutral";

export interface ErrorClass {
  code: number;
  verdict: ErrorVerdict;
  count: number;
  /** Share of all requests in the window, 0-100 with one decimal. */
  share: number;
}

/**
 * A 4xx is the client asking for something that is not there or is not
 * allowed; it is not a server failure. Only 5xx means the site is broken.
 */
export function verdictForStatus(code: number): ErrorVerdict {
  if (code >= 500) return "server";
  if (code >= 400) return "client";
  return "neutral";
}

/** Turns the status histogram into a sorted list with real denominators. */
export function errorClasses(
  statusCounts: Record<string, number>,
  totalRequests: number,
): ErrorClass[] {
  const denominator = totalRequests > 0 ? totalRequests : 0;
  return Object.entries(statusCounts)
    .map(([raw, count]) => {
      const code = Number(raw);
      return {
        code,
        verdict: verdictForStatus(code),
        count,
        share: denominator ? Math.round((count / denominator) * 1000) / 10 : 0,
      };
    })
    .filter((entry) => entry.code >= 400)
    .sort((a, b) => {
      // Server failures first, then by count.
      if (a.verdict !== b.verdict) {
        if (a.verdict === "server") return -1;
        if (b.verdict === "server") return 1;
      }
      return b.count - a.count;
    });
}

export type OverallVerdict = "ok" | "attention" | "critical";

export interface OverallStatus {
  verdict: OverallVerdict;
  /** Concrete reasons behind the verdict, already translated by the caller. */
  reasons: ("server_errors" | "cache_state" | "4xx_high")[];
}

/**
 * A low hit rate on its own proves nothing: a deploy just reset the cache, a
 * warm-up may be running, or the warm-up may have died. Separate those cases
 * so the banner can say which one it is instead of guessing "warming".
 */
export type CacheState = "normal" | "warming" | "below_target" | "failed" | "unknown";

export function cacheState(report: AdminAccessReport): CacheState {
  // Prefer the rate with our own warm-up traffic removed; falling back to the
  // raw rate keeps old reports readable.
  const rate = report.images.realHitRate ?? report.images.hitRate;
  if (rate === null) return "unknown";
  if (rate >= 90) return "normal";
  // Warm-up requests inside the window mean the cache is actively rebuilding.
  if (report.images.warmupRequests > 0) return "warming";
  // Very low with no warm-up activity: the warm-up did not run or failed.
  if (rate < 50) return "failed";
  return "below_target";
}

/** The three questions the page exists to answer, in one call. */
export function overallStatus(report: AdminAccessReport): OverallStatus {
  const reasons: OverallStatus["reasons"] = [];
  if (report.status5xx > 0) reasons.push("server_errors");

  const cache = cacheState(report);
  if (cache !== "normal" && cache !== "unknown") reasons.push("cache_state");

  const rate4xx =
    report.requests > 0
      ? Math.round((report.status4xx / report.requests) * 1000) / 10
      : 0;
  if (rate4xx >= 5) reasons.push("4xx_high");

  if (reasons.includes("server_errors")) return { verdict: "critical", reasons };
  if (reasons.length > 0) return { verdict: "attention", reasons };
  return { verdict: "ok", reasons };
}

/** Path of the page that asked for a resource, from the Referer header. */
export function refererPath(referer: string): string | null {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.pathname === "/" ? "/" : url.pathname;
  } catch {
    return null;
  }
}

export type ImageKind = "main" | "option" | "variant" | "scene" | "detail";

export function imageKind(kind: string | null): ImageKind | null {
  if (
    kind === "main" ||
    kind === "option" ||
    kind === "variant" ||
    kind === "scene" ||
    kind === "detail"
  ) {
    return kind;
  }
  return null;
}

/**
 * What an error row actually means to the store operator:
 * - `server`: a real 5xx failure to investigate.
 * - `client_cancel`: 499 — the browser/visitor closed the connection before
 *   the response finished (navigated away, closed the tab, or a preview
 *   crawler gave up). Not a server fault.
 * - `bot`: a crawler or scanner probed a path no shopper uses.
 * - `noise`: browser housekeeping paths (favicon, touch icons, meta.json)
 *   that some browsers request with a normal-looking visitor user agent.
 * - `visitor`: a real visitor asking for something missing or forbidden.
 */
export type ErrorRowVerdict = "server" | "visitor" | "client_cancel" | "bot" | "noise";

const NOISE_EXACT_PATHS = new Set(["/favicon.ico", "/meta.json", "/.ds_store"]);

function isBrowserNoisePath(path: string): boolean {
  const lowered = path.toLowerCase();
  if (NOISE_EXACT_PATHS.has(lowered)) return true;
  return lowered.startsWith("/apple-touch-icon");
}

export function errorRowVerdict(
  row: Pick<AdminAccessErrorRow, "code" | "path" | "bot">,
): ErrorRowVerdict {
  if (row.code >= 500) return "server";
  if (row.code === 499) return "client_cancel";
  if (row.bot) return "bot";
  if (isBrowserNoisePath(row.path)) return "noise";
  return "visitor";
}

const VERDICT_ORDER: Record<ErrorRowVerdict, number> = {
  server: 0,
  visitor: 1,
  client_cancel: 2,
  bot: 3,
  noise: 4,
};

/**
 * Server failures stay on top; client cancellations, crawlers and browser
 * noise sink below real visitor 4xx rows so the table reads as a triage list.
 */
export function sortErrorRows(rows: readonly AdminAccessErrorRow[]): AdminAccessErrorRow[] {
  return [...rows].sort((a, b) => {
    const order = VERDICT_ORDER[errorRowVerdict(a)] - VERDICT_ORDER[errorRowVerdict(b)];
    return order !== 0 ? order : b.count - a.count;
  });
}
