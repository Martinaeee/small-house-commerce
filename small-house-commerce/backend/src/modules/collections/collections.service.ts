import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CACHE_TAGS, revalidateCache } from '../../common/revalidation.js';
import { ProductsService } from '../catalog/products.service.js';
import { saveHeroStyle, loadHeroStyles } from '../catalog/hero-style.util.js';
import type {
  CollectionQuery,
  CreateCollectionInput,
  UpdateCollectionInput,
} from './dto/collection.dto.js';

/**
 * The seeded "All Products" collection. It is automatic: its product list is
 * every active product, ordered newest first, so it never needs membership
 * upkeep. The slug is the contract the seed and this service share.
 */
export const ALL_PRODUCTS_SLUG = 'all-products';

/**
 * New Arrivals is automatic too: every ACTIVE product whose first publish is
 * inside the rolling window enters, newest first. Membership rows are ignored.
 */
export const NEW_ARRIVALS_SLUG = 'new-arrivals';
export const NEW_ARRIVALS_WINDOW_DAYS = 30;

export const BEST_SELLERS_SLUG = 'best-sellers';

const AUTOMATIC_COLLECTION_SLUGS = new Set([
  ALL_PRODUCTS_SLUG,
  NEW_ARRIVALS_SLUG,
  BEST_SELLERS_SLUG,
]);

/** These two derive straight from Product status / firstPublishedAt. */
const STATUS_DERIVED_COLLECTION_SLUGS = new Set([
  ALL_PRODUCTS_SLUG,
  NEW_ARRIVALS_SLUG,
]);

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
  ) {}
  // --- storefront -----------------------------------------------------------

  private newArrivalsCutoff(): Date {
    return new Date(
      Date.now() - NEW_ARRIVALS_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );
  }

  /** Navigation/landing collections for the header and homepage. */
  async storefrontList(query: { type?: string; page?: number; pageSize?: number }) {
    const where: Prisma.CollectionWhereInput = { status: 'ACTIVE' };
    if (query.type) where.type = query.type as never;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.collection.findMany({
        where,
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          description: true,
          heroImage: true,
          sortOrder: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        take: query.pageSize ?? 50,
        skip: ((query.page ?? 1) - 1) * (query.pageSize ?? 50),
      }),
      this.prisma.collection.count({ where }),
    ]);

    return { items, total };
  }

  /** Collection detail with its enabled CMS sections. */
  async storefrontGetBySlug(slug: string) {
    const collection = await this.prisma.collection.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        description: true,
        heroImage: true,
        seoTitle: true,
        seoDescription: true,
        sections: {
          where: { enabled: true },
          orderBy: { sortOrder: 'asc' },
          select: { sectionType: true, contentJson: true, sortOrder: true },
        },
      },
    });

    if (!collection) {
      throw new NotFoundException('Collection not found');
    }

    // HeroStyle carries no relation (it is polymorphic across owners), so it
    // is fetched alongside rather than through `select`.
    const heroStyle = await this.prisma.heroStyle.findUnique({
      where: {
        ownerType_ownerId: { ownerType: 'COLLECTION', ownerId: collection.id },
      },
    });

    return { ...collection, heroStyle };
  }

  /**
   * Products in a collection, in membership order, with per-SKU
   * availableInventory so cards can render stock state without extra calls.
   * Optional filters (COLLECTION_SPEC §12): room / solution / price band.
   */
  async storefrontProducts(
    slug: string,
    query: { page?: number; pageSize?: number; room?: string; solution?: string; minPrice?: number; maxPrice?: number },
  ) {
    const collection = await this.prisma.collection.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: { id: true, slug: true },
    });
    if (!collection) {
      throw new NotFoundException('Collection not found');
    }

    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 24, 48);

    const productWhere: Prisma.ProductWhereInput = { status: 'ACTIVE' };
    if (query.room) productWhere.room = query.room as never;
    if (query.solution) productWhere.solutions = { has: query.solution as never };
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      productWhere.variants = {
        some: {
          sku: { price: { gte: query.minPrice, lte: query.maxPrice } },
        },
      };
    }

    // Best Sellers reads the daily snapshot. If the snapshot has not been
    // built yet, fall through to the legacy manual membership so the page is
    // never empty during the rollout.
    if (collection.slug === BEST_SELLERS_SLUG) {
      const ranked = await this.prisma.productOrderRanking.count();
      if (ranked > 0) {
        const rankingWhere: Prisma.ProductOrderRankingWhereInput = {
          product: productWhere,
        };
        const [rows, total] = await this.prisma.$transaction([
          this.prisma.productOrderRanking.findMany({
            where: rankingWhere,
            select: { productId: true },
            orderBy: { rank: 'asc' },
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
          this.prisma.productOrderRanking.count({ where: rankingWhere }),
        ]);
        const items = await this.products.storefrontByIds(
          rows.map(({ productId }) => productId),
        );
        return { items, total, page, pageSize };
      }
    }

    // All Products and New Arrivals are automatic: their product lists are
    // derived from product status/publish time, so membership rows are ignored
    // and new products appear without upkeep.
    if (STATUS_DERIVED_COLLECTION_SLUGS.has(collection.slug)) {
      const automaticWhere: Prisma.ProductWhereInput = { ...productWhere };
      const orderBy: Prisma.ProductOrderByWithRelationInput[] =
        collection.slug === NEW_ARRIVALS_SLUG
          ? [{ firstPublishedAt: 'desc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }];
      if (collection.slug === NEW_ARRIVALS_SLUG) {
        automaticWhere.firstPublishedAt = { gte: this.newArrivalsCutoff() };
      }

      const [rows, total] = await this.prisma.$transaction([
        this.prisma.product.findMany({
          where: automaticWhere,
          select: { id: true },
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.product.count({ where: automaticWhere }),
      ]);
      const items = await this.products.storefrontByIds(
        rows.map(({ id }) => id),
      );
      return { items, total, page, pageSize };
    }

    const membershipWhere: Prisma.CollectionProductWhereInput = {
      collectionId: collection.id,
      product: productWhere,
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.collectionProduct.findMany({
        where: membershipWhere,
        select: {
          product: {
            select: { id: true },
          },
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.collectionProduct.count({ where: membershipWhere }),
    ]);

    const productIds = rows.map(({ product }) => product.id);
    const items = await this.products.storefrontByIds(productIds);

    return { items, total, page, pageSize };
  }

  // --- admin ----------------------------------------------------------------

  async list(query: CollectionQuery) {
    const where: Prisma.CollectionWhereInput = {};
    if (query.type) where.type = query.type as never;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.collection.findMany({
        where,
        include: { _count: { select: { products: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.collection.count({ where }),
    ]);

    // HeroStyle has no relation to its owner, so it is merged in by hand.
    const styles = await loadHeroStyles(
      this.prisma,
      'COLLECTION',
      items.map((item) => item.id),
    );
    const automaticCounts = await this.automaticCollectionCounts(items);

    return {
      items: items.map((item) => ({
        ...item,
        _count: automaticCounts.has(item.slug)
          ? { products: automaticCounts.get(item.slug)! }
          : item._count,
        heroStyle: styles.get(item.id) ?? null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The table's 商品数 column should reflect the automatic rule, not stale
   * membership rows, for the collections the storefront derives.
   */
  private async automaticCollectionCounts(
    items: ReadonlyArray<{ slug: string }>,
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    const jobs: Promise<void>[] = [];

    if (items.some((item) => item.slug === ALL_PRODUCTS_SLUG)) {
      jobs.push(
        this.prisma.product
          .count({ where: { status: 'ACTIVE' } })
          .then((count) => {
            counts.set(ALL_PRODUCTS_SLUG, count);
          }),
      );
    }
    if (items.some((item) => item.slug === NEW_ARRIVALS_SLUG)) {
      jobs.push(
        this.prisma.product
          .count({
            where: {
              status: 'ACTIVE',
              firstPublishedAt: { gte: this.newArrivalsCutoff() },
            },
          })
          .then((count) => {
            counts.set(NEW_ARRIVALS_SLUG, count);
          }),
      );
    }
    if (items.some((item) => item.slug === BEST_SELLERS_SLUG)) {
      jobs.push(
        this.prisma.productOrderRanking
          .count({ where: { product: { status: 'ACTIVE' } } })
          .then((count) => {
            counts.set(BEST_SELLERS_SLUG, count);
          }),
      );
    }

    await Promise.all(jobs);
    return counts;
  }

  async create(input: CreateCollectionInput) {
    const { productIds, heroStyle, ...data } = input;

    const existing = await this.prisma.collection.findUnique({ where: { slug: data.slug } });
    if (existing) {
      throw new BadRequestException('A collection with this slug already exists');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const collection = await tx.collection.create({
        data: {
          ...data,
          products: {
            create: productIds.map((productId, index) => ({
              productId,
              sortOrder: index,
            })),
          },
        },
        include: { _count: { select: { products: true } } },
      });
      await saveHeroStyle(tx, 'COLLECTION', collection.id, heroStyle);
      return collection;
    });
    await revalidateCache([CACHE_TAGS.STOREFRONT]);
    return result;
  }

  async update(id: string, input: UpdateCollectionInput) {
    const { productIds, heroStyle, ...data } = input;
    const existing = await this.prisma.collection.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Collection not found');
    }
    const automatic = AUTOMATIC_COLLECTION_SLUGS.has(existing.slug);
    if (data.slug && automatic && data.slug !== existing.slug) {
      throw new BadRequestException(
        'Automatic collections keep their slug because the storefront links to it',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (data.slug) {
        const clash = await tx.collection.findUnique({ where: { slug: data.slug } });
        if (clash && clash.id !== id) {
          throw new BadRequestException('A collection with this slug already exists');
        }
      }

      const collection = await tx.collection.update({
        where: { id },
        data,
      });

      // The storefront ignores the membership list for automatic collections;
      // keep their rows untouched instead of rewriting a list nothing reads.
      if (productIds && !automatic) {
        await tx.collectionProduct.deleteMany({ where: { collectionId: id } });
        await tx.collectionProduct.createMany({
          data: productIds.map((productId, index) => ({
            collectionId: id,
            productId,
            sortOrder: index,
          })),
        });
      }

      await saveHeroStyle(tx, 'COLLECTION', id, heroStyle);
      return collection;
    });
    await revalidateCache([CACHE_TAGS.STOREFRONT]);
    return result;
  }

  async remove(id: string) {
    const existing = await this.prisma.collection.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Collection not found');
    }
    await this.prisma.collection.delete({ where: { id } });
    await revalidateCache([CACHE_TAGS.STOREFRONT]);
    return { id };
  }
}
