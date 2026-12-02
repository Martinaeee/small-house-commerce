import { api } from "./api";
import { hasAdsConsent } from "./consent";

export type Attribution = {
  sourceType?: string;
  aid?: string | null;
  campaignId?: string | null;
  adsetId?: string | null;
  adId?: string | null;
  landingPageId?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
};

const VISIT_SESSION_KEY = "sh:lpvisit";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

export const MARKETING_TOUCH_STORAGE_KEY = "sh:marketing-touch";
export const MARKETING_SNAPSHOT_STORAGE_KEY = "sh:marketing-snapshot";
type StoredTouch = { credential: string; expiresAt: string; paid?: boolean };
let memoryTouch: StoredTouch | null = null;

const META_ID = /^\d{6,20}$/;
const FBCLID = /^[A-Za-z0-9_-]{8,512}$/;

function browserCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const prefix = `${name}=`;
    const match = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
    return match ? decodeURIComponent(match.slice(prefix.length)) : null;
  } catch {
    return null;
  }
}

function param(params: URLSearchParams, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = params.get(key);
    if (value !== null && value.trim() !== "") return value.trim();
  }
  return null;
}

function bounded(value: string | null, max: number): string | null {
  return value !== null && value.length <= max ? value : null;
}

/**
 * One parser for every attribution URL shape. Meta IDs stay strings; `adid`
 * wins over the legacy `ad_id`, and a malformed dynamic id is ignored rather
 * than stored.
 */
export function marketingParams(search: string): Parameters<typeof api.marketingTouch>[0] | null {
  const params = new URLSearchParams(search);
  const code = bounded(param(params, "cl"), 64);
  const aid = bounded(param(params, "aid"), 64);
  if (!code && !aid) return null;
  const input: Parameters<typeof api.marketingTouch>[0] = {
    path: typeof window === "undefined" ? "/" : window.location.pathname,
    visitKey: "",
  };
  if (code) input.code = code;
  if (aid) input.aid = aid;
  const adId = [param(params, "adid"), param(params, "ad_id")].find((value) => value !== null && META_ID.test(value));
  if (adId) input.adId = adId;
  const campaignId = bounded(param(params, "campaign_id", "campaignId"), 64);
  if (campaignId) input.campaignId = campaignId;
  const adsetId = bounded(param(params, "adset_id", "ad_set_id"), 64);
  if (adsetId) input.adsetId = adsetId;
  const fbclid = param(params, "fbclid");
  if (fbclid && FBCLID.test(fbclid)) input.fbclid = fbclid;
  const fbc = bounded(param(params, "fbc") ?? browserCookie("_fbc"), 300);
  if (fbc) input.fbc = fbc;
  const fbp = bounded(param(params, "fbp") ?? browserCookie("_fbp"), 200);
  if (fbp) input.fbp = fbp;
  for (const [field, key] of [
    ["utmSource", "utm_source"], ["utmMedium", "utm_medium"], ["utmCampaign", "utm_campaign"],
    ["utmContent", "utm_content"], ["utmTerm", "utm_term"],
  ] as const) {
    const value = bounded(param(params, key), 120);
    if (value) input[field] = value;
  }
  if (typeof document !== "undefined" && document.referrer) input.referrer = document.referrer.slice(0, 1024);
  return input;
}

function validTouch(value: unknown): StoredTouch | null {
  if (!value || typeof value !== "object") return null;
  const touch = value as Partial<StoredTouch>;
  return typeof touch.credential === "string" && touch.credential.length > 0 && touch.credential.length <= 8192 && typeof touch.expiresAt === "string" && Date.parse(touch.expiresAt) > Date.now()
    ? { credential: touch.credential, expiresAt: touch.expiresAt, ...(typeof touch.paid === "boolean" ? { paid: touch.paid } : {}) } : null;
}

function storedTouch(): StoredTouch | null {
  let saved: StoredTouch | null = null;
  try { saved = validTouch(JSON.parse(window.localStorage.getItem(MARKETING_TOUCH_STORAGE_KEY) ?? "null")); } catch {}
  const memory = validTouch(memoryTouch);
  return memory && (!saved || Date.parse(memory.expiresAt) > Date.parse(saved.expiresAt)) ? memory : saved;
}

export function readAttribution(): { marketingCredential?: string } {
  if (typeof window === "undefined") return {};
  const touch = storedTouch();
  return touch ? { marketingCredential: touch.credential } : {};
}

/**
 * The current marketing-touch credential for this browser, or null. Analytics
 * attaches it to every first-party event so the server can resolve which
 * campaign link produced the visit — the same signed credential checkout
 * sends to attribute orders, so both funnels stay on one last-touch contract.
 */
export function currentMarketingCredential(): string | null {
  if (typeof window === "undefined") return null;
  return storedTouch()?.credential ?? null;
}

/** The Meta surface an ad click happened on (mirrors the backend mapping). */
export type AdPlacement = "FACEBOOK" | "INSTAGRAM" | "MESSENGER" | "AUDIENCE_NETWORK";

export function placementFor(
  utmSource: string | null | undefined,
  referrer: string | null | undefined,
): AdPlacement | null {
  const source = (utmSource ?? "").trim().toLowerCase();
  if (source === "fb" || source === "facebook" || source === "facebook.com") return "FACEBOOK";
  if (source === "ig" || source === "instagram" || source === "instagram.com") return "INSTAGRAM";
  if (source === "messenger" || source === "msgr") return "MESSENGER";
  if (source === "an" || source === "audience_network") return "AUDIENCE_NETWORK";
  if (source !== "") return null;
  const ref = (referrer ?? "").toLowerCase();
  if (ref.includes("instagram.com")) return "INSTAGRAM";
  if (ref.includes("messenger.com") || ref.includes("m.me")) return "MESSENGER";
  if (ref.includes("facebook.com")) return "FACEBOOK";
  return null;
}

/**
 * The ad click this browser landed on, frozen for the checkout draft. The
 * draft carries it so an operator conversion can replay the attribution —
 * the signed touch credential alone cannot be read back client-side.
 */
export interface MarketingSnapshot {
  adId: string | null;
  fbclid: string | null;
  linkCode: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  platform: AdPlacement | null;
}

const SNAPSHOT_TTL_MS = 30 * 86_400_000;

function persistMarketingSnapshot(
  parsed: NonNullable<Parameters<typeof api.marketingTouch>[0]>,
  referrer: string,
): void {
  if (typeof window === "undefined") return;
  const next: MarketingSnapshot = {
    adId: parsed.adId ?? null,
    fbclid: parsed.fbclid ?? null,
    linkCode: parsed.code ?? null,
    utmSource: parsed.utmSource ?? null,
    utmMedium: parsed.utmMedium ?? null,
    utmCampaign: parsed.utmCampaign ?? null,
    platform: placementFor(parsed.utmSource ?? null, referrer),
  };
  if (!next.adId && !next.fbclid && !next.linkCode && !next.utmSource) return;
  try {
    const previous = readMarketingSnapshot();
    // Newest click wins per field; landing twice keeps the last click's data.
    const merged: MarketingSnapshot = previous
      ? (Object.fromEntries(
          Object.entries(next).map(([key, value]) => [
            key,
            value ?? previous[key as keyof MarketingSnapshot] ?? null,
          ]),
        ) as unknown as MarketingSnapshot)
      : next;
    window.localStorage.setItem(
      MARKETING_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ value: merged, savedAt: new Date().toISOString() }),
    );
  } catch {}
}

/** The frozen landing click for this browser, or null when it never landed on an ad. */
export function readMarketingSnapshot(): MarketingSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(MARKETING_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { value?: unknown; savedAt?: unknown };
    if (typeof saved.savedAt !== "string" || Date.now() - Date.parse(saved.savedAt) > SNAPSHOT_TTL_MS) return null;
    const value = (saved.value ?? {}) as Partial<MarketingSnapshot>;
    const text = (input: unknown, max: number) =>
      typeof input === "string" && input.trim() !== "" ? input.trim().slice(0, max) : null;
    return {
      adId: text(value.adId, 64),
      fbclid: text(value.fbclid, 512),
      linkCode: text(value.linkCode, 64),
      utmSource: text(value.utmSource, 120),
      utmMedium: text(value.utmMedium, 120),
      utmCampaign: text(value.utmCampaign, 120),
      platform: value.platform ?? null,
    };
  } catch {
    return null;
  }
}

let memoryVisitKey: string | null = null;
let touchSequence = 0;
let acceptedSequence = 0;

function tabVisitKey(): string {
  if (memoryVisitKey) return memoryVisitKey;
  try {
    const stored = window.sessionStorage.getItem(VISIT_SESSION_KEY);
    if (stored && stored.length <= 128 && /^[A-Za-z0-9_-]+$/.test(stored)) memoryVisitKey = stored;
  } catch {}
  memoryVisitKey ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  try { window.sessionStorage.setItem(VISIT_SESSION_KEY, memoryVisitKey); } catch {}
  return memoryVisitKey;
}

export async function recordMarketingTouch(context: { path: string; search: string; landingPageId?: string }): Promise<void> {
  if (typeof window === "undefined" || context.path === "/admin" || context.path.startsWith("/admin/")) return;
  const parsed = marketingParams(context.search);
  if (!context.landingPageId && !parsed) return;
  // Freeze the landing click for checkout drafts before the async touch call,
  // so a failed touch still leaves the draft with its ad number and surface.
  if (parsed) persistMarketingSnapshot(parsed, typeof document !== "undefined" ? document.referrer : "");
  const sequence = ++touchSequence;
  const input: Parameters<typeof api.marketingTouch>[0] = {
    ...(parsed ?? { path: context.path, visitKey: "" }),
    path: context.path,
    visitKey: tabVisitKey(),
    ...(context.landingPageId ? { landingPageId: context.landingPageId } : {}),
  };
  try {
    const result = validTouch(await api.marketingTouch(input));
    if (!result) return;
    const previous = storedTouch();
    // The browser copy backs analytics; a paid touch outranks a later organic
    // page view so navigation between channels cannot erase paid attribution.
    if (previous && previous.paid !== false && result.paid === false) return;
    if (previous && (Date.parse(previous.expiresAt) > Date.parse(result.expiresAt) || (previous.expiresAt === result.expiresAt && sequence < acceptedSequence))) return;
    memoryTouch = result; acceptedSequence = sequence;
    try { window.localStorage.setItem(MARKETING_TOUCH_STORAGE_KEY, JSON.stringify(result)); } catch {}
  } catch {}
}


/** The command object fbevents.js expects to find on `window._fbq`. */
type FbqCommand = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  push: FbqCommand;
  loaded: boolean;
  version: string;
  queue: unknown[][];
};

/** Extra Pixel arguments. `eventID` is how Meta dedupes Pixel vs CAPI. */
export type MetaTrackOptions = { eventID?: string };

/** Loads the Meta Pixel base script once. Safe to call on every page. */
export function initMetaPixel(): void {
  if (typeof window === "undefined" || !PIXEL_ID || window.fbq) return;
  // Optional advertising measurement runs only after an explicit opt-in.
  if (!hasAdsConsent()) return;

  // This mirrors the official snippet exactly. The loader replays `_fbq.queue`
  // and reads `version`/`loaded`; handing it a bare array (or a function
  // without those properties) makes fbevents.js throw and no event is ever
  // sent.
  function fbq(...args: unknown[]): void {
    const self = fbq as unknown as FbqCommand;
    if (self.callMethod) self.callMethod(...args);
    else self.queue.push(args);
  }
  const command = fbq as unknown as FbqCommand;
  command.push = command;
  command.loaded = true;
  command.version = "2.0";
  command.queue = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  w.fbq = command;
  if (!w._fbq) w._fbq = command;

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);

  w.fbq("init", PIXEL_ID);
  w.fbq("track", "PageView");
}

/**
 * Fires a Meta Pixel event when a pixel id is configured and ads consent was
 * granted; no-op otherwise.
 *
 * The bootstrap is ensured first: React runs child effects before the layout's
 * MetaPixelInit, so a product page can emit ViewContent before the pixel
 * exists. The stub queues the command and fbevents.js replays it on load.
 */
export function track(
  event: string,
  data?: Record<string, unknown>,
  options?: MetaTrackOptions,
): void {
  if (typeof window === "undefined" || !PIXEL_ID || !hasAdsConsent()) return;
  initMetaPixel();
  if (options) window.fbq?.("track", event, data, options);
  else window.fbq?.("track", event, data);
}

/** Fires a custom Meta Pixel event (homepage funnel), same guards as track(). */
export function trackCustom(
  event: string,
  data?: Record<string, unknown>,
  options?: MetaTrackOptions,
): void {
  if (typeof window === "undefined" || !PIXEL_ID || !hasAdsConsent()) return;
  initMetaPixel();
  if (options) window.fbq?.("trackCustom", event, data, options);
  else window.fbq?.("trackCustom", event, data);
}
