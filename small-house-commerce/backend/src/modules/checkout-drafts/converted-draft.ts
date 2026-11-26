import type { Prisma } from '../../generated/prisma/client.js';
import { placementFromSignals, type AdPlacement } from '../marketing/marketing-attribution.js';
import {
  CHECKOUT_DRAFT_MAX_AGE_MS,
  tryHashCheckoutDraftToken,
} from './checkout-draft-token.js';

type DraftTx = Pick<Prisma.TransactionClient, 'checkoutDraft'>;

/**
 * Marks the checkout draft behind this order as CONVERTED inside the order
 * transaction. A draft that never received its first autosave is created as a
 * minimal converted tombstone, so a later save cannot resurrect an OPEN row.
 */
export async function persistConvertedDraft(
  tx: DraftTx,
  args: {
    rawToken: string | null | undefined;
    orderId: string;
    customerName: string;
    customerPhone: string;
    now?: Date;
  },
): Promise<void> {
  const now = args.now ?? new Date();
  const token = tryHashCheckoutDraftToken(args.rawToken, now);
  if (!token) return;

  const expiresAt = new Date(token.issuedAt.getTime() + CHECKOUT_DRAFT_MAX_AGE_MS);
  const contactName = args.customerName.slice(0, 120) || null;
  const contactPhone = args.customerPhone.slice(0, 24) || null;

  const update = await tx.checkoutDraft.updateMany({
    where: { tokenHash: token.hash, status: 'OPEN' },
    data: {
      status: 'CONVERTED',
      hasUserInput: true,
      orderId: args.orderId,
      contactName,
      contactPhone,
      expiresAt,
    },
  });
  if (update.count > 0) return;

  await tx.checkoutDraft.createMany({
    data: [
      {
        tokenHash: token.hash,
        tokenIssuedAt: token.issuedAt,
        status: 'CONVERTED',
        hasUserInput: true,
        clientRevision: 1,
        contactName,
        contactPhone,
        snapshot: {},
        productSnapshot: [],
        orderId: args.orderId,
        createdAt: now,
        // Keep the NOT NULL timestamp explicit rather than relying on ORM
        // timestamp injection in this order-critical createMany path.
        updatedAt: now,
        expiresAt,
      },
    ],
    skipDuplicates: true,
  });
}

const PLATFORMS = new Set(['FACEBOOK', 'INSTAGRAM', 'MESSENGER', 'AUDIENCE_NETWORK']);
const META_AD_ID = /^\d{6,20}$/;

export interface DraftCheckoutAttribution {
  sourceType: 'META_AD' | 'OTHER';
  adId?: string | null;
  fbclid?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  placement?: AdPlacement | null;
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().slice(0, max)
    : null;
}

/**
 * The draft froze the shopper's marketing signals while they were on the ad
 * landing page. An operator conversion replays them, so the resulting order
 * keeps its advertising number and placement instead of reading as organic.
 * Malformed values are dropped rather than stored.
 */
export function draftAttributionToCheckout(raw: unknown): DraftCheckoutAttribution {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const adIdRaw = text(value.adId, 64);
  const adId = adIdRaw && META_AD_ID.test(adIdRaw) ? adIdRaw : null;
  const fbclid = text(value.fbclid, 512);
  const utmSource = text(value.utmSource, 120);
  const utmMedium = text(value.utmMedium, 120);
  const utmCampaign = text(value.utmCampaign, 120);
  const platformRaw = typeof value.platform === 'string' ? value.platform : null;
  const platform = platformRaw && PLATFORMS.has(platformRaw)
    ? (platformRaw as AdPlacement)
    : null;
  const placement = platform ?? placementFromSignals(utmSource, null);
  if (!adId && !fbclid) return { sourceType: 'OTHER' };
  return { sourceType: 'META_AD', adId, fbclid, utmSource, utmMedium, utmCampaign, placement };
}
