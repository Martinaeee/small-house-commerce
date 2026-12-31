/**
 * Shoppers never see exact stock counts. They only see whether a line can be
 * bought now or pre-ordered, and — for pre-orders — the expected arrival date
 * supplied by the sales-stage / incoming-plan data.
 */
export function formatEstimatedArrival(
  date: string | null | undefined,
): string | null {
  if (!date) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function preorderArrivalText(
  estimatedArrivalDate: string | null | undefined,
): string | null {
  const formatted = formatEstimatedArrival(estimatedArrivalDate);
  return formatted ? `Estimated arrival: ${formatted}` : null;
}
