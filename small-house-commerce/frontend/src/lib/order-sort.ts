export type OrderSort = "waiting" | "newest" | "verify";

/**
 * The workbench list opens newest-first. An unknown or missing `sort` URL
 * parameter falls back to that, so an old bookmark never opens the backlog
 * oldest-first by surprise.
 */
export function resolveOrderSort(value: string | null | undefined): OrderSort {
  return value === "waiting" || value === "verify" ? value : "newest";
}
