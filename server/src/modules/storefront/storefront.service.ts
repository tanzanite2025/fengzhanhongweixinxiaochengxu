import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { parseNumberArrayJson, parseStringArrayJson } from '../../lib/json.js';
import { PricingService } from '../promotion/pricing.service.js';

export type ShowcaseSourceMode = 'AUTO_FEATURED' | 'MANUAL';
export type BannerLinkType = 'PRODUCT' | 'COUPONS' | 'NONE';

export interface StorefrontConfigDto {
  bannerEnabled: boolean;
  bannerAutoplay: boolean;
  bannerIntervalMs: number;
  showcaseEnabled: boolean;
  showcaseTitle: string;
  showcaseSubtitle: string;
  showcaseSource: ShowcaseSourceMode;
  showcaseProductIds: number[];
  showcaseColumns: number;
  showcaseLimit: number;
  feedEnabled: boolean;
  feedTitle: string;
  showSalesCount: boolean;
}

export interface UpsertHomeBannerInput {
  title: string;
  subtitle?: string | null;
  badgeText?: string | null;
  imageUrl: string;
  linkType: BannerLinkType;
  linkProductId?: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface HomeBannerDisplayDto {
  id: string | number;
  title: string;
  subtitle: string | null;
  badgeText: string | null;
  imageUrl: string;
  linkType: BannerLinkType;
  linkProductId: number | null;
  priceCents: number | null;
}

const DEFAULT_STOREFRONT_CONFIG: StorefrontConfigDto = {
  bannerEnabled: true,
  bannerAutoplay: true,
  bannerIntervalMs: 4500,
  showcaseEnabled: true,
  showcaseTitle: '热销好物橱窗',
  showcaseSubtitle: '左右滑 / 点箭头',
  showcaseSource: 'AUTO_FEATURED',
  showcaseProductIds: [],
  showcaseColumns: 4,
  showcaseLimit: 12,
  feedEnabled: true,
  feedTitle: '全部精选好物',
  showSalesCount: true
};

/**
 * Storefront Presentation & Home Merchandising Domain Service.
 * Manages home page module configuration (banner carousel, horizontal showcase, product feed),
 * custom banners, and resolved storefront showcase payloads with live member/activity pricing.
 */
export class StorefrontService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly pricingService: PricingService = new PricingService(prisma)
  ) {}

  public async getStorefrontConfig(): Promise<StorefrontConfigDto> {
    const row = await this.prisma.storefrontConfig.findUnique({ where: { id: 1 } });
    if (!row) {
      return {
        ...DEFAULT_STOREFRONT_CONFIG,
        showcaseProductIds: []
      };
    }
    return {
      bannerEnabled: row.bannerEnabled,
      bannerAutoplay: row.bannerAutoplay,
      bannerIntervalMs: row.bannerIntervalMs,
      showcaseEnabled: row.showcaseEnabled,
      showcaseTitle: row.showcaseTitle,
      showcaseSubtitle: row.showcaseSubtitle,
      showcaseSource: row.showcaseSource === 'MANUAL' ? 'MANUAL' : 'AUTO_FEATURED',
      showcaseProductIds: parseNumberArrayJson(
        row.showcaseProductIds,
        'StorefrontConfig.showcaseProductIds'
      ),
      showcaseColumns: row.showcaseColumns === 3 ? 3 : 4,
      showcaseLimit: row.showcaseLimit,
      feedEnabled: row.feedEnabled,
      feedTitle: row.feedTitle,
      showSalesCount: row.showSalesCount
    };
  }

  public async updateStorefrontConfig(input: StorefrontConfigDto): Promise<StorefrontConfigDto> {
    const uniqueProductIds = [...new Set(input.showcaseProductIds)];
    if (input.showcaseSource === 'MANUAL' && uniqueProductIds.length > 0) {
      const found = await this.prisma.product.findMany({
        where: { id: { in: uniqueProductIds } },
        select: { id: true }
      });
      if (found.length !== uniqueProductIds.length) {
        throw new AppError(400, 'SHOWCASE_PRODUCT_NOT_FOUND', '部分指定推荐商品不存在，请刷新后重试');
      }
    }

    await this.prisma.storefrontConfig.upsert({
      where: { id: 1 },
      update: {
        bannerEnabled: input.bannerEnabled,
        bannerAutoplay: input.bannerAutoplay,
        bannerIntervalMs: input.bannerIntervalMs,
        showcaseEnabled: input.showcaseEnabled,
        showcaseTitle: input.showcaseTitle,
        showcaseSubtitle: input.showcaseSubtitle,
        showcaseSource: input.showcaseSource,
        showcaseProductIds: JSON.stringify(uniqueProductIds),
        showcaseColumns: input.showcaseColumns,
        showcaseLimit: input.showcaseLimit,
        feedEnabled: input.feedEnabled,
        feedTitle: input.feedTitle,
        showSalesCount: input.showSalesCount
      },
      create: {
        id: 1,
        bannerEnabled: input.bannerEnabled,
        bannerAutoplay: input.bannerAutoplay,
        bannerIntervalMs: input.bannerIntervalMs,
        showcaseEnabled: input.showcaseEnabled,
        showcaseTitle: input.showcaseTitle,
        showcaseSubtitle: input.showcaseSubtitle,
        showcaseSource: input.showcaseSource,
        showcaseProductIds: JSON.stringify(uniqueProductIds),
        showcaseColumns: input.showcaseColumns,
        showcaseLimit: input.showcaseLimit,
        feedEnabled: input.feedEnabled,
        feedTitle: input.feedTitle,
        showSalesCount: input.showSalesCount
      }
    });

    return this.getStorefrontConfig();
  }

  public async listAdminBanners() {
    return this.prisma.homeBanner.findMany({
      orderBy: [{ sortOrder: 'desc' }, { id: 'desc' }]
    });
  }

  private async assertBannerTargetValid(linkType: BannerLinkType, linkProductId?: number | null) {
    if (linkType === 'PRODUCT') {
      if (!linkProductId) {
        throw new AppError(400, 'BANNER_PRODUCT_REQUIRED', '跳转到商品详情时必须选择一个关联商品');
      }
      const exists = await this.prisma.product.findUnique({
        where: { id: linkProductId },
        select: { id: true }
      });
      if (!exists) {
        throw new AppError(400, 'BANNER_PRODUCT_NOT_FOUND', '所选 Banner 跳转商品不存在');
      }
    }
  }

  public async createHomeBanner(input: UpsertHomeBannerInput) {
    await this.assertBannerTargetValid(input.linkType, input.linkProductId);
    return this.prisma.homeBanner.create({
      data: {
        title: input.title,
        subtitle: input.subtitle ?? null,
        badgeText: input.badgeText ?? null,
        imageUrl: input.imageUrl,
        linkType: input.linkType,
        linkProductId: input.linkType === 'PRODUCT' ? input.linkProductId ?? null : null,
        sortOrder: input.sortOrder,
        isActive: input.isActive
      }
    });
  }

  public async updateHomeBanner(id: number, input: UpsertHomeBannerInput) {
    const exists = await this.prisma.homeBanner.findUnique({ where: { id } });
    if (!exists) {
      throw new AppError(404, 'BANNER_NOT_FOUND', 'Banner 配置不存在');
    }
    await this.assertBannerTargetValid(input.linkType, input.linkProductId);
    return this.prisma.homeBanner.update({
      where: { id },
      data: {
        title: input.title,
        subtitle: input.subtitle ?? null,
        badgeText: input.badgeText ?? null,
        imageUrl: input.imageUrl,
        linkType: input.linkType,
        linkProductId: input.linkType === 'PRODUCT' ? input.linkProductId ?? null : null,
        sortOrder: input.sortOrder,
        isActive: input.isActive
      }
    });
  }

  public async deleteHomeBanner(id: number) {
    const exists = await this.prisma.homeBanner.findUnique({ where: { id } });
    if (!exists) {
      throw new AppError(404, 'BANNER_NOT_FOUND', 'Banner 配置不存在');
    }
    await this.prisma.homeBanner.delete({ where: { id } });
    return { deleted: true, id };
  }

  /**
   * Assemble complete public home showcase payload for Mini Program home page,
   * driven by StorefrontConfig and live PricingService resolution.
   */
  public async getPublicHomeShowcase(userId: number | null) {
    const config = await this.getStorefrontConfig();
    const baseWhere = {
      status: 'ON_SALE',
      category: { isActive: true },
      skus: { some: { isActive: true } }
    };

    const [customBanners, featuredProducts] = await Promise.all([
      config.bannerEnabled
        ? this.prisma.homeBanner.findMany({
            where: { isActive: true },
            orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }],
            take: 8
          })
        : Promise.resolve([]),
      this.prisma.product.findMany({
        where: { ...baseWhere, isFeatured: true },
        include: {
          category: { select: { id: true, name: true } },
          skus: { where: { isActive: true }, orderBy: { priceCents: 'asc' } }
        },
        orderBy: [{ sortOrder: 'desc' }, { salesCount: 'desc' }, { id: 'desc' }],
        take: Math.max(config.showcaseLimit, 12)
      })
    ]);

    let rawShowcaseProducts = featuredProducts;
    let showcaseSourceMode: 'FEATURED' | 'AUTO_BESTSELLERS' | 'MANUAL' =
      featuredProducts.length > 0 ? 'FEATURED' : 'AUTO_BESTSELLERS';

    if (config.showcaseSource === 'MANUAL' && config.showcaseProductIds.length > 0) {
      const manualRows = await this.prisma.product.findMany({
        where: {
          ...baseWhere,
          id: { in: config.showcaseProductIds }
        },
        include: {
          category: { select: { id: true, name: true } },
          skus: { where: { isActive: true }, orderBy: { priceCents: 'asc' } }
        }
      });
      const byId = new Map(manualRows.map((p) => [p.id, p]));
      rawShowcaseProducts = config.showcaseProductIds
        .map((pid) => byId.get(pid))
        .filter((p): p is (typeof manualRows)[number] => Boolean(p))
        .slice(0, config.showcaseLimit);
      showcaseSourceMode = 'MANUAL';
    } else if (featuredProducts.length === 0) {
      rawShowcaseProducts = await this.prisma.product.findMany({
        where: baseWhere,
        include: {
          category: { select: { id: true, name: true } },
          skus: { where: { isActive: true }, orderBy: { priceCents: 'asc' } }
        },
        orderBy: [{ sortOrder: 'desc' }, { salesCount: 'desc' }, { id: 'desc' }],
        take: Math.min(config.showcaseLimit, 8)
      });
      showcaseSourceMode = 'AUTO_BESTSELLERS';
    } else {
      rawShowcaseProducts = featuredProducts.slice(0, config.showcaseLimit);
    }

    // Collect any banner-linked ON_SALE products not already in showcase list for live price lookup
    const bannerProductIds = [
      ...new Set(
        customBanners
          .filter((b) => b.linkType === 'PRODUCT' && b.linkProductId !== null)
          .map((b) => b.linkProductId as number)
      )
    ];
    const showcaseProductIdSet = new Set(rawShowcaseProducts.map((p) => p.id));
    const missingBannerProductIds = bannerProductIds.filter((id) => !showcaseProductIdSet.has(id));
    const extraBannerProducts =
      missingBannerProductIds.length > 0
        ? await this.prisma.product.findMany({
            where: { ...baseWhere, id: { in: missingBannerProductIds } },
            include: {
              category: { select: { id: true, name: true } },
              skus: { where: { isActive: true }, orderBy: { priceCents: 'asc' } }
            }
          })
        : [];

    const allEvaluableProducts = [...rawShowcaseProducts, ...extraBannerProducts];
    const allSkus = allEvaluableProducts.flatMap((p) =>
      p.skus.map((s) => ({ id: s.id, productId: p.id, priceCents: s.priceCents }))
    );
    const priceMap = await this.pricingService.resolveSkuPrices(allSkus, userId);

    const formatWithPricing = (p: (typeof allEvaluableProducts)[number]) => ({
      ...p,
      galleryUrls: parseStringArrayJson(p.galleryUrls, `Product(${p.id}).galleryUrls`),
      skus: p.skus.map((s) => {
        const resolved = priceMap.get(s.id);
        const { costPriceCents: _omitCost, ...publicSku } = s;
        return {
          ...publicSku,
          effectivePriceCents: resolved ? resolved.finalUnitPriceCents : s.priceCents,
          appliedPriceRule: resolved?.appliedPriceRule ?? 'ORIGINAL',
          priceLabel: resolved?.priceLabel ?? null,
          activityEndAt: resolved?.activityEndAt ?? null
        };
      })
    });

    const pricedShowcaseAll = rawShowcaseProducts.map(formatWithPricing);
    const pricedById = new Map(allEvaluableProducts.map((p) => [p.id, formatWithPricing(p)]));

    let banners: HomeBannerDisplayDto[] = [];
    if (config.bannerEnabled) {
      if (customBanners.length > 0) {
        banners = customBanners.map((b) => {
          const linked = b.linkProductId ? pricedById.get(b.linkProductId) : undefined;
          const firstSku = linked?.skus[0];
          return {
            id: b.id,
            title: b.title,
            subtitle: b.subtitle,
            badgeText: b.badgeText ?? firstSku?.priceLabel ?? '精选主推',
            imageUrl: b.imageUrl,
            linkType: (b.linkType as BannerLinkType) ?? 'NONE',
            linkProductId: b.linkProductId,
            priceCents: firstSku ? (firstSku.effectivePriceCents ?? firstSku.priceCents) : null
          };
        });
      } else {
        banners = pricedShowcaseAll.slice(0, 5).map((p) => {
          const firstSku = p.skus[0];
          return {
            id: `auto-${p.id}`,
            title: p.title,
            subtitle: p.subtitle,
            badgeText: firstSku?.priceLabel ?? '精选主推',
            imageUrl: p.coverUrl,
            linkType: 'PRODUCT' as const,
            linkProductId: p.id,
            priceCents: firstSku ? (firstSku.effectivePriceCents ?? firstSku.priceCents) : null
          };
        });
      }
    }

    const showcaseItems = config.showcaseEnabled ? pricedShowcaseAll : [];
    const mode = customBanners.length > 0 ? 'CUSTOM_BANNERS' : showcaseSourceMode;

    return {
      mode,
      config,
      banners,
      items: showcaseItems
    };
  }
}
