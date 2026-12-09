import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { scopeFor, type MarketingAccount } from '../marketing/marketing-access.js';
import { effectiveStatus, type LandingEffectiveStatus } from './landing/landing-page.util.js';

export interface LinkBuilderContext {
  products: {
    id: string;
    name: string;
    productCode: string | null;
    slug: string;
    thumbnailUrl: string | null;
    variants: { id: string; name: string }[];
    landingPages: {
      id: string;
      slug: string;
      title: string;
      ownerUserId: string | null;
      ownerName: string | null;
      aid: string | null;
      effectiveStatus: LandingEffectiveStatus;
    }[];
  }[];
}

@Injectable()
export class LinkBuilderContextService {
  constructor(private readonly prisma: PrismaService) {}

  async getContext(account: MarketingAccount, now: Date = new Date()): Promise<LinkBuilderContext> {
    const scope = scopeFor(account);
    const products = await this.prisma.product.findMany({
      where: { status: 'ACTIVE' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, productCode: true, slug: true,
        images: {
          where: { type: 'IMAGE', variantId: null, optionValueId: null },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          take: 1, select: { url: true },
        },
        variants: {
          where: { sku: { is: { status: 'ACTIVE', price: { not: null } } } },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true },
        },
        // Draft and scheduled pages stay selectable: operators prepare the
        // campaign link before publishing, and the dialog warns instead of
        // silently switching to the product page. Attribution only starts
        // once the page is LIVE (marketing-touch rejects non-LIVE pages).
        landingPages: {
          where: scope.all ? {} : { ownerUserId: scope.ownerUserId },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: {
            id: true, slug: true, name: true, ownerUserId: true,
            status: true, startAt: true, endAt: true,
            owner: { select: { name: true, optimizerProfile: { select: { aid: true, displayName: true } } } },
          },
        },
      },
    });
    return { products: products.map((product) => ({
      id: product.id, name: product.name, productCode: product.productCode,
      slug: product.slug, thumbnailUrl: product.images[0]?.url ?? null,
      variants: product.variants,
      landingPages: product.landingPages.map((page) => ({
        id: page.id, slug: page.slug, title: page.name,
        ownerUserId: page.ownerUserId,
        ownerName: page.owner?.optimizerProfile?.displayName ?? page.owner?.name ?? null,
        aid: page.owner?.optimizerProfile?.aid ?? null,
        effectiveStatus: effectiveStatus(page, now),
      })),
    })) };
  }
}
