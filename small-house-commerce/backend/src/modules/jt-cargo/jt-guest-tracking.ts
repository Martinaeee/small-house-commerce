// Match an active stage, not historical/negated text mentioning delivery.
const DELIVERY_STAGE = /^(?:out\s*for\s*delivery|delivering|delivery\s*in\s*progress|(?:正在)?派送(?:中)?)$/i;

export type GuestJtEvent = {
  source?: string;
  description?: string | null;
  scanType?: string | null;
  province?: string | null;
  city?: string | null;
  area?: string | null;
  staffContact?: string | null;
  eventTime: Date | string;
};

export function guestJtTracking(events: GuestJtEvent[]) {
  const timestamp = (event: GuestJtEvent) => new Date(event.eventTime).getTime();
  const sorted = [...events].sort((a, b) => (timestamp(a) || 0) - (timestamp(b) || 0));
  // A malformed time means we cannot establish which contact is current.
  const chronologyKnown = sorted.every((event) => Number.isFinite(timestamp(event)));
  const latestIndex = sorted.length - 1;
  const uniqueLatest = latestIndex <= 0 ||
    timestamp(sorted[latestIndex - 1]) < timestamp(sorted[latestIndex]);

  return sorted.map((event, index) => {
    const at = new Date(event.eventTime);
    // An explicit scan type takes precedence over potentially stale prose.
    const stage = event.scanType?.trim() || event.description?.trim() || '';
    const isDelivery = event.source === 'JT_CARGO' && DELIVERY_STAGE.test(stage);
    const phone = event.staffContact?.trim();

    return {
      description: event.description ?? event.scanType ?? 'Scan',
      location: [event.area, event.city, event.province].filter(Boolean).join(', ') || null,
      at: Number.isNaN(at.getTime()) ? new Date(0).toISOString() : at.toISOString(),
      ...(chronologyKnown && uniqueLatest && index === latestIndex && isDelivery && phone
        ? { courierPhone: phone }
        : {}),
    };
  });
}
