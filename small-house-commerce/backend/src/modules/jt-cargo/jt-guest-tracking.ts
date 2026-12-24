// Match an active stage, not historical/negated text mentioning delivery.
const DELIVERY_STAGE = /^(?:out\s*for\s*delivery|delivering|delivery\s*in\s*progress|(?:正在)?派送(?:中)?)$/i;
// Any stage field naming a terminal or negative outcome vetoes a phone.
const NEGATIVE_STAGE = /\bdelivered\b|\bsigned\b|\breceived by\b|\breturn(?:ed)?\b|\brefus|\bcancel|\bfail|\bnot\s*out\b|\bawaiting\b|\bcomplete(?:d)?\b|签收|已送达|送达|派送完成|派送失败|未派送|拒收|退回|取消/i;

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

// Phone-like structure only: dates, waybills and plain IDs must survive.
function isPhoneLike(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  if (candidate.includes('+')) return digits.length >= 2;
  const hasParentheses = candidate.includes('(') || candidate.includes(')');
  if (hasParentheses) {
    return digits.length >= 7 || digits.startsWith('09') || digits.startsWith('63');
  }
  if (digits.length === 11 && digits.startsWith('09')) return true;
  if ((digits.length === 10 || digits.length === 11) && digits.startsWith('9')) return true;
  return (digits.length === 12 || digits.length === 13) && digits.startsWith('63');
}

function guestText(value: string): string {
  return value.replace(/\+?\(?\d[\d\s()+-]*\d\)?/g, (candidate) =>
    isPhoneLike(candidate) ? '[redacted]' : candidate,
  );
}

export function guestJtTracking(
  events: GuestJtEvent[],
  context: { signedAt?: Date | string | null; includeCourierPhone?: boolean } = {},
) {
  // Qianyi's authoritative signing settles the delivery even if J&T's
  // out-for-delivery scan is the last row that stopped polling.
  const signed = context.signedAt != null;
  const timestamp = (event: GuestJtEvent) => new Date(event.eventTime).getTime();
  const sorted = [...events].sort((a, b) => (timestamp(a) || 0) - (timestamp(b) || 0));
  // A malformed time means we cannot establish which contact is current.
  const chronologyKnown = sorted.every((event) => Number.isFinite(timestamp(event)));
  const latestIndex = sorted.length - 1;
  const uniqueLatest = latestIndex <= 0 ||
    timestamp(sorted[latestIndex - 1]) < timestamp(sorted[latestIndex]);

  return sorted.map((event, index) => {
    const at = new Date(event.eventTime);
    // A positive stage may authorize only when no other field contradicts it.
    const stages = [event.scanType, event.description]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value));
    const isDelivery = (event.source === 'JT_CARGO' || event.source === 'JT_EXPRESS') &&
      stages.some((field) => DELIVERY_STAGE.test(field)) &&
      !stages.some((field) => NEGATIVE_STAGE.test(field));
    const phone = event.staffContact?.trim();

    return {
      description: guestText(event.description ?? event.scanType ?? 'Scan'),
      location: guestText([event.area, event.city, event.province].filter(Boolean).join(', ')) || null,
      at: Number.isNaN(at.getTime()) ? new Date(0).toISOString() : at.toISOString(),
      ...(context.includeCourierPhone !== false &&
      chronologyKnown && uniqueLatest && !signed && index === latestIndex && isDelivery && phone
        ? { courierPhone: phone }
        : {}),
    };
  });
}
