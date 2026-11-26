import type { TKey } from "@/lib/admin-i18n";

/**
 * Human label for the Meta surface a click came from. The API stores the
 * stable enum (FACEBOOK/INSTAGRAM/…); the UI translates it, and an unknown
 * or missing value renders as null so callers can show their own dash.
 */
export function placementLabel(
  t: (key: TKey) => string,
  placement: string | null | undefined,
): string | null {
  switch (placement) {
    case "FACEBOOK":
      return t("placement_facebook");
    case "INSTAGRAM":
      return t("placement_instagram");
    case "MESSENGER":
      return t("placement_messenger");
    case "AUDIENCE_NETWORK":
      return t("placement_audience_network");
    default:
      return null;
  }
}
