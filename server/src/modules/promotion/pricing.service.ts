import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { parseNumberArrayJson, parseStringArrayJson } from '../../lib/json.js';
import {
  type ActiveMemberLevelInfo,
  MemberService,
  type PrismaTx as MemberPrismaTx
} from '../member/member.service.js';

export type PrismaTx = MemberPrismaTx;

export type AppliedPriceRule =
  | 'ORIGINAL'
  | 'MEMBER_PRICE'
  | 'ACTIVITY_DISCOUNT'
  | 'STACKED';

export type ItemVsMemberMode =
  | 'LOWEST_ONLY'
  | 'ACTIVITY_FIRST'
  | 'MEMBER_FIRST'
  | 'STACK_ACTIVITY_FIRST'
  | 'STACK_MEMBER_FIRST';

export type CouponStackPolicy =
  | 'ALLOW_WITH_DISCOUNTS'
  | 'EXCLUDE_ACTIVITY_ITEMS'
  | 'EXCLUSIVE_BEST';

export type DiscountOrderMode = 'PERCENT_THEN_AMOUNT' | 'AMOUNT_THEN_PERCENT';

export interface PricingRuleSettings {
  itemVsMemberMode: ItemVsMemberMode;
  couponStackPolicy: CouponStackPolicy;
  discountOrderMode: DiscountOrderMode;
  couponPriorityOrder: string[];
  minPayRatioBps: number;
}

export const DEFAULT_PRICING_RULE_SETTINGS: PricingRuleSettings = {
  itemVsMemberMode: 'LOWEST_ONLY',
  couponStackPolicy: 'ALLOW_WITH_DISCOUNTS',
  discountOrderMode: 'PERCENT_THEN_AMOUNT',
  couponPriorityOrder: ['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF'],
  minPayRatioBps: 0
};

export interface ResolvedSkuPricing {
  skuId: number;
  originalUnitPriceCents: number;
  finalUnitPriceCents: number;
  memberDiscountPerUnitCents: number;
  activityDiscountPerUnitCents: number;
  hadActivityDiscount: boolean;
  appliedPriceRule: AppliedPriceRule;
  priceLabel: string | null;
  activityTitle: string | null;
  activityEndAt: Date | null;
}

export interface EvaluableSkuInput {
  id: number;
  productId: number;
  priceCents: number;
  costPriceCents?: number | null;
}

export interface CouponTemplateRuleInput {
  id: number;
  title: string;
  couponKind: string;
  discountType: string;
  minOrderCents: number;
  discountAmountCents: number | null;
  discountBps: number | null;
  maxDiscountCents: number | null;
  applicableProductIds?: number[];
}

export interface EvaluatedCouponResult {
  userCouponId: number;
  templateId: number;
  title: string;
  couponKind: string;
  couponDiscountCents: number;
  validUntil: Date;
}

export interface OrderPricingLineInput {
  skuId: number;
  productId?: number;
  quantity: number;
  originalUnitPriceCents: number;
  unitPriceCents: number;
  memberDiscountPerUnitCents: number;
  activityDiscountPerUnitCents: number;
  hadActivityDiscount: boolean;
  appliedPriceRule: AppliedPriceRule;
}

export interface SkuPriceMatrix {
  originalPriceCents: number;
  costPriceCents: number | null;
  guestPriceCents: number;
  guestProfitCents: number | null;
  guestRuleLabel: string;
  memberPreviews: Array<{
    levelId: number;
    levelName: string;
    priceCents: number;
    profitCents: number | null;
    ruleLabel: string;
  }>;
  bestCouponPreview: {
    couponTitle: string;
    couponKind: string;
    finalPriceCents: number;
    profitCents: number | null;
    formulaSummary: string;
  } | null;
}

export interface SimulationCouponEvaluation {
  templateId: number;
  title: string;
  couponKind: string;
  discountType: string;
  applied: boolean;
  chosen: boolean;
  discountCents: number;
  finalPayableCents: number;
  reason: string;
}

export interface PricingSimulationOutput {
  mode: 'REAL_SKU' | 'MANUAL';
  rules: PricingRuleSettings;
  skuSummary: {
    skuId: number;
    productTitle: string;
    specName: string;
    quantity: number;
    unitOriginalPriceCents: number;
    unitPromoPriceCents: number;
    appliedPriceLabel: string | null;
    unitCostCents: number | null;
  } | null;
  originalItemsAmountCents: number;
  itemsAmountCents: number;
  memberDiscountCents: number;
  activityDiscountCents: number;
  couponDiscountCents: number;
  finalPayableCents: number;
  couponApplied: boolean;
  usedOriginalPriceFallback: boolean;
  totalCostCents: number | null;
  grossProfitCents: number | null;
  isLoss: boolean;
  selectedCouponTitle: string | null;
  couponEvaluations: SimulationCouponEvaluation[];
}

interface ActiveActivityCandidate {
  priceCents: number;
  discountType: string;
  discountBps: number | null;
  title: string;
  endAt: Date;
  stackWithMemberPrice: boolean;
}

/**
 * Centralized promotion & member pricing engine.
 * Evaluates PricingRuleConfig priorities (member vs activity, coupon stacking,
 * percent-then-amount vs amount-then-percent order), single-item time windows,
 * member tier pricing, and admin SKU price previews strictly on the server.
 */
export class PricingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly memberService: MemberService = new MemberService(prisma)
  ) {}

  /**
   * Load global PricingRuleConfig (singleton id=1), falling back to safe defaults before seed.
   */
  public async getPricingRuleSettings(
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<PricingRuleSettings> {
    const row = await db.pricingRuleConfig.findUnique({ where: { id: 1 } });
    if (!row) {
      return {
        ...DEFAULT_PRICING_RULE_SETTINGS,
        couponPriorityOrder: [...DEFAULT_PRICING_RULE_SETTINGS.couponPriorityOrder]
      };
    }

    return {
      itemVsMemberMode: row.itemVsMemberMode as ItemVsMemberMode,
      couponStackPolicy: row.couponStackPolicy as CouponStackPolicy,
      discountOrderMode: row.discountOrderMode as DiscountOrderMode,
      couponPriorityOrder: parseStringArrayJson(
        row.couponPriorityOrder,
        'PricingRuleConfig.couponPriorityOrder'
      ),
      minPayRatioBps: row.minPayRatioBps
    };
  }

  /**
   * Resolve a buyer's currently active member level via MemberService, returning null if none or expired.
   */
  public async getActiveMemberLevel(
    userId: number,
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<ActiveMemberLevelInfo | null> {
    return this.memberService.getActiveMemberLevel(userId, now, db);
  }

  /**
   * Expose buyer member profile summary for compatibility with storefront promotion endpoints.
   */
  public async getBuyerMemberProfile(userId: number, now: Date = new Date()) {
    return this.memberService.getBuyerMemberProfile(userId, now);
  }

  /**
   * Determine if a buyer qualifies as a new customer (zero non-cancelled orders in history).
   */
  public async isNewCustomer(
    userId: number,
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<boolean> {
    const existingCount = await db.order.count({
      where: {
        userId,
        status: { not: 'CANCELLED' }
      }
    });
    return existingCount === 0;
  }

  /**
   * Batch-resolve live promotional and member prices for a list of SKUs under PricingRuleConfig.
   */
  public async resolveSkuPrices(
    skus: EvaluableSkuInput[],
    userId: number | null,
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<Map<number, ResolvedSkuPricing>> {
    const result = new Map<number, ResolvedSkuPricing>();
    if (skus.length === 0) {
      return result;
    }

    const skuIds = [...new Set(skus.map((s) => s.id))];
    const productIds = [...new Set(skus.map((s) => s.productId))];

    const [rules, activeDiscountItems, memberLevel] = await Promise.all([
      this.getPricingRuleSettings(db),
      db.productDiscountItem.findMany({
        where: {
          OR: [
            { skuId: { in: skuIds } },
            { skuId: null, productId: { in: productIds } }
          ],
          activity: {
            isActive: true,
            startAt: { lte: now },
            endAt: { gte: now }
          }
        },
        include: {
          activity: {
            select: {
              id: true,
              title: true,
              endAt: true,
              stackWithMemberPrice: true
            }
          }
        }
      }),
      userId !== null ? this.getActiveMemberLevel(userId, now, db) : Promise.resolve(null)
    ]);

    const memberPrices =
      memberLevel !== null
        ? await db.productSkuMemberPrice.findMany({
            where: {
              memberLevelId: memberLevel.id,
              skuId: { in: skuIds }
            }
          })
        : [];
    const memberPriceBySku = new Map(memberPrices.map((mp) => [mp.skuId, mp.memberPriceCents]));

    for (const sku of skus) {
      const explicitPrice = memberPriceBySku.get(sku.id);
      const bestActivity = findBestActivityCandidate(sku, activeDiscountItems);
      const resolved = reconcileSkuPricing({
        skuId: sku.id,
        originalCents: sku.priceCents,
        memberLevel,
        explicitMemberPriceCents: explicitPrice,
        bestActivity,
        itemVsMemberMode: rules.itemVsMemberMode
      });
      result.set(sku.id, resolved);
    }

    return result;
  }

  /**
   * Build full SKU price透视矩阵 (guest price, each member tier price, and best coupon outcome)
   * for the Admin Products page using the exact same PricingService logic.
   */
  public async buildAdminSkuPriceMatrix(
    skus: EvaluableSkuInput[],
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<Map<number, SkuPriceMatrix>> {
    const matrix = new Map<number, SkuPriceMatrix>();
    if (skus.length === 0) return matrix;

    const skuIds = [...new Set(skus.map((s) => s.id))];
    const productIds = [...new Set(skus.map((s) => s.productId))];

    const [rules, activeDiscountItems, activeLevels, allExplicitPrices, activeCoupons] =
      await Promise.all([
        this.getPricingRuleSettings(db),
        db.productDiscountItem.findMany({
          where: {
            OR: [
              { skuId: { in: skuIds } },
              { skuId: null, productId: { in: productIds } }
            ],
            activity: {
              isActive: true,
              startAt: { lte: now },
              endAt: { gte: now }
            }
          },
          include: {
            activity: {
              select: {
                id: true,
                title: true,
                endAt: true,
                stackWithMemberPrice: true
              }
            }
          }
        }),
        db.memberLevel.findMany({
          where: { isActive: true },
          orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }]
        }),
        db.productSkuMemberPrice.findMany({
          where: { skuId: { in: skuIds } }
        }),
        db.couponTemplate.findMany({
          where: {
            isActive: true,
            receiveEndAt: { gte: now },
            OR: [{ validType: 'DAYS_AFTER_CLAIM' }, { validEndAt: { gte: now } }]
          }
        })
      ]);

    const explicitMap = new Map<string, number>();
    for (const mp of allExplicitPrices) {
      explicitMap.set(`${mp.skuId}:${mp.memberLevelId}`, mp.memberPriceCents);
    }

    const claimableCoupons = activeCoupons
      .filter((c) => c.totalStock < 0 || c.issuedCount < c.totalStock)
      .sort((a, b) => compareCouponPriority(a, b, rules.couponPriorityOrder));

    for (const sku of skus) {
      const costCents = sku.costPriceCents ?? null;
      const calcProfit = (price: number): number | null =>
        costCents !== null ? price - costCents : null;

      const bestActivity = findBestActivityCandidate(sku, activeDiscountItems);
      const guestPricing = reconcileSkuPricing({
        skuId: sku.id,
        originalCents: sku.priceCents,
        memberLevel: null,
        explicitMemberPriceCents: undefined,
        bestActivity,
        itemVsMemberMode: rules.itemVsMemberMode
      });

      const memberPreviews = activeLevels
        .filter((lvl) => !lvl.isDefault || explicitMap.has(`${sku.id}:${lvl.id}`) || lvl.discountBps < 10000)
        .map((lvl) => {
          const explicit = explicitMap.get(`${sku.id}:${lvl.id}`);
          const resolved = reconcileSkuPricing({
            skuId: sku.id,
            originalCents: sku.priceCents,
            memberLevel: lvl,
            explicitMemberPriceCents: explicit,
            bestActivity,
            itemVsMemberMode: rules.itemVsMemberMode
          });
          return {
            levelId: lvl.id,
            levelName: lvl.name,
            priceCents: resolved.finalUnitPriceCents,
            profitCents: calcProfit(resolved.finalUnitPriceCents),
            ruleLabel: resolved.priceLabel ?? '原价'
          };
        });

      // Evaluate single-unit lowest reachable price across guest + member tiers + active coupons
      let bestCouponPreview: SkuPriceMatrix['bestCouponPreview'] = null;
      const scenarioBases: Array<{ label: string; pricing: ResolvedSkuPricing }> = [
        { label: '普通客户', pricing: guestPricing },
        ...activeLevels.map((lvl) => ({
          label: lvl.name,
          pricing: reconcileSkuPricing({
            skuId: sku.id,
            originalCents: sku.priceCents,
            memberLevel: lvl,
            explicitMemberPriceCents: explicitMap.get(`${sku.id}:${lvl.id}`),
            bestActivity,
            itemVsMemberMode: rules.itemVsMemberMode
          })
        }))
      ];

      for (const coupon of claimableCoupons) {
        const scopedProductIds = parseNumberArrayJson(
          coupon.applicableProductIds,
          `CouponTemplate(${coupon.id}).applicableProductIds`
        );
        if (scopedProductIds.length > 0 && !scopedProductIds.includes(sku.productId)) {
          continue;
        }
        const couponRule: CouponTemplateRuleInput = {
          ...coupon,
          applicableProductIds: scopedProductIds
        };

        for (const scenario of scenarioBases) {
          const evalOutcome = this.calculateOrderMerchandiseWithRules(
            [
              {
                skuId: sku.id,
                productId: sku.productId,
                quantity: 1,
                originalUnitPriceCents: scenario.pricing.originalUnitPriceCents,
                unitPriceCents: scenario.pricing.finalUnitPriceCents,
                memberDiscountPerUnitCents: scenario.pricing.memberDiscountPerUnitCents,
                activityDiscountPerUnitCents: scenario.pricing.activityDiscountPerUnitCents,
                hadActivityDiscount: scenario.pricing.hadActivityDiscount,
                appliedPriceRule: scenario.pricing.appliedPriceRule
              }
            ],
            couponRule,
            rules,
            false
          );
          if (!evalOutcome.couponApplied) continue;
          const payable = evalOutcome.finalMerchandiseCents;
          if (!bestCouponPreview || payable < bestCouponPreview.finalPriceCents) {
            const baseLabel =
              scenario.pricing.priceLabel && scenario.pricing.finalUnitPriceCents < sku.priceCents
                ? `${scenario.label}·${scenario.pricing.priceLabel}(¥${(scenario.pricing.finalUnitPriceCents / 100).toFixed(2)})`
                : `${scenario.label}(原¥${(sku.priceCents / 100).toFixed(2)})`;
            const orderTag =
              rules.discountOrderMode === 'AMOUNT_THEN_PERCENT' ? '先减券后折' : '先折后减券';
            bestCouponPreview = {
              couponTitle: coupon.title,
              couponKind: coupon.couponKind,
              finalPriceCents: payable,
              profitCents: calcProfit(payable),
              formulaSummary: `${baseLabel} + [${coupon.title}] (${orderTag}) → ¥${(payable / 100).toFixed(2)}`
            };
          }
        }
      }

      matrix.set(sku.id, {
        originalPriceCents: sku.priceCents,
        costPriceCents: costCents,
        guestPriceCents: guestPricing.finalUnitPriceCents,
        guestProfitCents: calcProfit(guestPricing.finalUnitPriceCents),
        guestRuleLabel: guestPricing.priceLabel ?? '原价',
        memberPreviews,
        bestCouponPreview
      });
    }

    return matrix;
  }

  /**
   * Compute discount amount in cents for a coupon template against a reference merchandise total.
   */
  public computeCouponDiscountAmount(
    template: {
      discountType: string;
      minOrderCents: number;
      discountAmountCents: number | null;
      discountBps: number | null;
      maxDiscountCents: number | null;
    },
    referenceMerchandiseCents: number
  ): number {
    if (referenceMerchandiseCents < template.minOrderCents) {
      throw new AppError(
        400,
        'COUPON_THRESHOLD_NOT_MET',
        `订单商品金额未达到满 ¥${(template.minOrderCents / 100).toFixed(2)} 的用券门槛`
      );
    }

    let raw = 0;
    if (template.discountType === 'AMOUNT_OFF') {
      raw = template.discountAmountCents ?? 0;
    } else if (template.discountType === 'PERCENT_OFF') {
      const bps = template.discountBps ?? 10000;
      raw = referenceMerchandiseCents - Math.round((referenceMerchandiseCents * bps) / 10000);
      if (template.maxDiscountCents !== null) {
        raw = Math.min(raw, template.maxDiscountCents);
      }
    }

    return Math.max(0, Math.min(raw, referenceMerchandiseCents));
  }

  /**
   * Unified merchandise + coupon calculation obeying PricingRuleConfig:
   * - couponStackPolicy: ALLOW_WITH_DISCOUNTS | EXCLUDE_ACTIVITY_ITEMS | EXCLUSIVE_BEST
   * - discountOrderMode: PERCENT_THEN_AMOUNT | AMOUNT_THEN_PERCENT
   * - minPayRatioBps: minimum payable floor relative to original merchandise subtotal
   */
  public calculateOrderMerchandiseWithRules(
    lines: OrderPricingLineInput[],
    couponTemplate: CouponTemplateRuleInput | null,
    rules: PricingRuleSettings,
    throwOnIneligibleCoupon: boolean
  ): {
    originalItemsAmountCents: number;
    itemsAmountCents: number;
    memberDiscountCents: number;
    activityDiscountCents: number;
    couponDiscountCents: number;
    finalMerchandiseCents: number;
    couponApplied: boolean;
    usedOriginalPriceFallback: boolean;
  } {
    const originalItemsAmountCents = lines.reduce(
      (sum, l) => sum + l.originalUnitPriceCents * l.quantity,
      0
    );
    let itemsAmountCents = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
    let memberDiscountCents = lines.reduce(
      (sum, l) => sum + l.memberDiscountPerUnitCents * l.quantity,
      0
    );
    let activityDiscountCents = lines.reduce(
      (sum, l) => sum + l.activityDiscountPerUnitCents * l.quantity,
      0
    );

    let couponDiscountCents = 0;
    let couponApplied = false;
    let usedOriginalPriceFallback = false;

    if (couponTemplate) {
      const scopedProductIds = couponTemplate.applicableProductIds ?? [];
      const hasProductScope = scopedProductIds.length > 0;
      const eligibleLines = hasProductScope
        ? lines.filter((l) => l.productId !== undefined && scopedProductIds.includes(l.productId))
        : lines;
      const nonEligibleLines = hasProductScope
        ? lines.filter((l) => l.productId === undefined || !scopedProductIds.includes(l.productId))
        : [];

      if (eligibleLines.length === 0) {
        if (throwOnIneligibleCoupon) {
          throw new AppError(
            400,
            'COUPON_NOT_APPLICABLE_TO_PRODUCTS',
            '该优惠券仅限指定商品使用，当前订单商品不可用'
          );
        }
      } else {
        const eligibleOriginalSubtotal = eligibleLines.reduce(
          (sum, l) => sum + l.originalUnitPriceCents * l.quantity,
          0
        );
        const eligibleItemsAmount = eligibleLines.reduce(
          (sum, l) => sum + l.unitPriceCents * l.quantity,
          0
        );
        const eligibleMemberSavings = eligibleLines.reduce(
          (sum, l) => sum + l.memberDiscountPerUnitCents * l.quantity,
          0
        );
        const eligibleActivitySavings = eligibleLines.reduce(
          (sum, l) => sum + l.activityDiscountPerUnitCents * l.quantity,
          0
        );
        const nonEligibleItemsAmount = nonEligibleLines.reduce(
          (sum, l) => sum + l.unitPriceCents * l.quantity,
          0
        );
        const nonEligibleMemberSavings = nonEligibleLines.reduce(
          (sum, l) => sum + l.memberDiscountPerUnitCents * l.quantity,
          0
        );
        const nonEligibleActivitySavings = nonEligibleLines.reduce(
          (sum, l) => sum + l.activityDiscountPerUnitCents * l.quantity,
          0
        );

        const anyActivityItem = eligibleLines.some((l) => l.hadActivityDiscount);
        const nonActivitySubtotal = eligibleLines.reduce(
          (sum, l) => (l.hadActivityDiscount ? sum : sum + l.unitPriceCents * l.quantity),
          0
        );

        if (rules.couponStackPolicy === 'EXCLUDE_ACTIVITY_ITEMS' && anyActivityItem) {
          if (nonActivitySubtotal <= 0) {
            if (throwOnIneligibleCoupon) {
              throw new AppError(
                400,
                'COUPON_EXCLUDED_BY_ACTIVITY',
                '当前核价规则下，单品折扣商品不可叠加使用优惠券'
              );
            }
          } else {
            try {
              couponDiscountCents = this.computeCouponDiscountAmount(
                couponTemplate,
                nonActivitySubtotal
              );
              couponApplied = true;
            } catch (err) {
              if (throwOnIneligibleCoupon) throw err;
            }
          }
        } else if (rules.couponStackPolicy === 'EXCLUSIVE_BEST') {
          try {
            const originalCouponOff = this.computeCouponDiscountAmount(
              couponTemplate,
              eligibleOriginalSubtotal
            );
            const originalMinusCoupon = eligibleOriginalSubtotal - originalCouponOff;
            if (originalMinusCoupon < eligibleItemsAmount) {
              itemsAmountCents = nonEligibleItemsAmount + eligibleOriginalSubtotal;
              memberDiscountCents = nonEligibleMemberSavings;
              activityDiscountCents = nonEligibleActivitySavings;
              couponDiscountCents = originalCouponOff;
              couponApplied = true;
              usedOriginalPriceFallback = nonEligibleLines.length === 0;
            } else if (throwOnIneligibleCoupon) {
              throw new AppError(
                400,
                'COUPON_NOT_BETTER_THAN_PROMO',
                '当前活动/会员优惠已优于所选优惠券，互斥规则下无需使用该券'
              );
            }
          } catch (err) {
            if (throwOnIneligibleCoupon) throw err;
          }
        } else if (
          rules.discountOrderMode === 'AMOUNT_THEN_PERCENT' &&
          couponTemplate.discountType === 'AMOUNT_OFF'
        ) {
          // Subtract fixed coupon amount from eligible original subtotal first, then apply weighted promo discount
          try {
            const amountOff = this.computeCouponDiscountAmount(
              couponTemplate,
              eligibleOriginalSubtotal
            );
            const remainingPreDiscount = Math.max(0, eligibleOriginalSubtotal - amountOff);
            const weightedEligibleMerchandise =
              eligibleOriginalSubtotal > 0
                ? Math.round((remainingPreDiscount * eligibleItemsAmount) / eligibleOriginalSubtotal)
                : 0;
            const postCouponSavings = Math.max(
              0,
              remainingPreDiscount - weightedEligibleMerchandise
            );
            const totalRawEligibleSavings = eligibleMemberSavings + eligibleActivitySavings;

            let nextEligibleMember = 0;
            let nextEligibleActivity = 0;
            if (totalRawEligibleSavings > 0) {
              nextEligibleMember = Math.round(
                (postCouponSavings * eligibleMemberSavings) / totalRawEligibleSavings
              );
              nextEligibleActivity = postCouponSavings - nextEligibleMember;
            }
            memberDiscountCents = nonEligibleMemberSavings + nextEligibleMember;
            activityDiscountCents = nonEligibleActivitySavings + nextEligibleActivity;
            itemsAmountCents = nonEligibleItemsAmount + weightedEligibleMerchandise + amountOff;
            couponDiscountCents = amountOff;
            couponApplied = true;
          } catch (err) {
            if (throwOnIneligibleCoupon) throw err;
          }
        } else {
          // PERCENT_THEN_AMOUNT (or PERCENT_OFF coupon on eligible subtotal)
          try {
            couponDiscountCents = this.computeCouponDiscountAmount(
              couponTemplate,
              eligibleItemsAmount
            );
            couponApplied = true;
          } catch (err) {
            if (throwOnIneligibleCoupon) throw err;
          }
        }
      }
    }

    // Apply minPayRatioBps protective floor against original merchandise value
    let finalMerchandiseCents = Math.max(0, itemsAmountCents - couponDiscountCents);
    if (rules.minPayRatioBps > 0 && originalItemsAmountCents > 0) {
      const floorCents = Math.min(
        originalItemsAmountCents,
        Math.max(1, Math.round((originalItemsAmountCents * rules.minPayRatioBps) / 10000))
      );
      if (finalMerchandiseCents < floorCents) {
        finalMerchandiseCents = floorCents;
        const maxTotalDeduction = Math.max(0, itemsAmountCents - floorCents);
        if (couponDiscountCents > maxTotalDeduction) {
          couponDiscountCents = maxTotalDeduction;
        } else {
          itemsAmountCents = floorCents + couponDiscountCents;
          const totalItemSavings = Math.max(0, originalItemsAmountCents - itemsAmountCents);
          const sumOrigSavings = memberDiscountCents + activityDiscountCents;
          if (sumOrigSavings > totalItemSavings && sumOrigSavings > 0) {
            const nextM = Math.round((totalItemSavings * memberDiscountCents) / sumOrigSavings);
            memberDiscountCents = nextM;
            activityDiscountCents = totalItemSavings - nextM;
          }
        }
      }
    }

    return {
      originalItemsAmountCents,
      itemsAmountCents,
      memberDiscountCents,
      activityDiscountCents,
      couponDiscountCents,
      finalMerchandiseCents,
      couponApplied,
      usedOriginalPriceFallback
    };
  }

  /**
   * Strictly validate a UserCoupon for checkout/order creation and apply PricingRuleConfig.
   */
  public async evaluateUserCouponAndOrderTotals(
    userId: number,
    userCouponId: number | undefined,
    lines: OrderPricingLineInput[],
    shippingFeeCents: number,
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<{
    originalItemsAmountCents: number;
    itemsAmountCents: number;
    memberDiscountCents: number;
    activityDiscountCents: number;
    couponDiscountCents: number;
    totalAmountCents: number;
    usedOriginalPriceFallback: boolean;
    appliedCoupon: EvaluatedCouponResult | null;
  }> {
    const rules = await this.getPricingRuleSettings(db);
    let loadedCoupon: {
      id: number;
      templateId: number;
      status: string;
      validFrom: Date;
      validUntil: Date;
      template: CouponTemplateRuleInput;
    } | null = null;

    if (userCouponId !== undefined) {
      const coupon = await db.userCoupon.findFirst({
        where: { id: userCouponId, userId },
        include: { template: true }
      });

      if (!coupon) {
        throw new AppError(404, 'COUPON_NOT_FOUND', '所选优惠券不存在');
      }
      if (coupon.status !== 'UNUSED') {
        throw new AppError(400, 'COUPON_NOT_AVAILABLE', '该优惠券已使用或已失效');
      }
      if (coupon.validFrom.getTime() > now.getTime()) {
        throw new AppError(400, 'COUPON_NOT_STARTED', '该优惠券尚未到可用日期');
      }
      if (coupon.validUntil.getTime() < now.getTime()) {
        throw new AppError(400, 'COUPON_EXPIRED', '该优惠券已过期');
      }

      if (coupon.template.couponKind === 'NEW_CUSTOMER') {
        const eligible = await this.isNewCustomer(userId, db);
        if (!eligible) {
          throw new AppError(400, 'NEW_CUSTOMER_ONLY', '新客专享优惠券仅限首次下单使用');
        }
      }
      loadedCoupon = {
        ...coupon,
        template: {
          ...coupon.template,
          applicableProductIds: parseNumberArrayJson(
            coupon.template.applicableProductIds,
            `CouponTemplate(${coupon.template.id}).applicableProductIds`
          )
        }
      };
    }

    const calc = this.calculateOrderMerchandiseWithRules(
      lines,
      loadedCoupon ? loadedCoupon.template : null,
      rules,
      true
    );

    // Guarantee WeChat Pay V3 minimum payable totalAmountCents >= 1 cent
    let couponDiscountCents = calc.couponDiscountCents;
    let totalAmountCents = calc.itemsAmountCents - couponDiscountCents + shippingFeeCents;
    if (totalAmountCents < 1) {
      couponDiscountCents = Math.max(0, calc.itemsAmountCents + shippingFeeCents - 1);
      totalAmountCents = Math.max(1, calc.itemsAmountCents - couponDiscountCents + shippingFeeCents);
    }

    return {
      originalItemsAmountCents: calc.originalItemsAmountCents,
      itemsAmountCents: calc.itemsAmountCents,
      memberDiscountCents: calc.memberDiscountCents,
      activityDiscountCents: calc.activityDiscountCents,
      couponDiscountCents,
      totalAmountCents,
      usedOriginalPriceFallback: calc.usedOriginalPriceFallback,
      appliedCoupon:
        loadedCoupon && calc.couponApplied
          ? {
              userCouponId: loadedCoupon.id,
              templateId: loadedCoupon.templateId,
              title: loadedCoupon.template.title,
              couponKind: loadedCoupon.template.couponKind,
              couponDiscountCents,
              validUntil: loadedCoupon.validUntil
            }
          : null
    };
  }

  /**
   * Simulate pricing for either a real SKU + selected coupons + member tier
   * or manual numeric inputs, applying unsaved rulesOverride for instant admin validation
   * including gross profit and loss warnings.
   */
  public async simulatePricing(
    input: {
      skuId?: number;
      quantity?: number;
      memberLevelId?: number | null;
      selectedCouponTemplateIds?: number[];
      isNewCustomer?: boolean;
      originalPriceCents?: number;
      costPriceCents?: number | null;
      activityDiscountBps?: number;
      memberDiscountBps?: number;
      couponAmountOffCents?: number;
      rulesOverride?: Partial<PricingRuleSettings>;
    },
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<PricingSimulationOutput> {
    const saved = await this.getPricingRuleSettings(db);
    const rules: PricingRuleSettings = input.rulesOverride
      ? {
          ...saved,
          ...input.rulesOverride,
          couponPriorityOrder:
            input.rulesOverride.couponPriorityOrder ?? saved.couponPriorityOrder
        }
      : saved;

    const quantity = Math.max(1, input.quantity ?? 1);

    if (input.skuId !== undefined) {
      const sku = await db.productSku.findUnique({
        where: { id: input.skuId },
        include: { product: { select: { id: true, title: true } } }
      });
      if (!sku) {
        throw new AppError(404, 'SKU_NOT_FOUND', '所选商品规格不存在');
      }

      const memberLevel =
        input.memberLevelId !== undefined && input.memberLevelId !== null
          ? await db.memberLevel.findUnique({
              where: { id: input.memberLevelId },
              select: { id: true, name: true, code: true, discountBps: true, isActive: true }
            })
          : null;
      if (input.memberLevelId && !memberLevel) {
        throw new AppError(404, 'MEMBER_LEVEL_NOT_FOUND', '所选会员等级不存在');
      }

      const uniqueCouponIds = [...new Set(input.selectedCouponTemplateIds ?? [])];
      const [activeDiscountItems, explicitMp, couponTemplates] = await Promise.all([
        db.productDiscountItem.findMany({
          where: {
            OR: [{ skuId: sku.id }, { skuId: null, productId: sku.productId }],
            activity: {
              isActive: true,
              startAt: { lte: now },
              endAt: { gte: now }
            }
          },
          include: {
            activity: {
              select: { id: true, title: true, endAt: true, stackWithMemberPrice: true }
            }
          }
        }),
        memberLevel
          ? db.productSkuMemberPrice.findUnique({
              where: {
                skuId_memberLevelId: { skuId: sku.id, memberLevelId: memberLevel.id }
              }
            })
          : Promise.resolve(null),
        uniqueCouponIds.length > 0
          ? db.couponTemplate.findMany({ where: { id: { in: uniqueCouponIds } } })
          : Promise.resolve([])
      ]);

      if (couponTemplates.length !== uniqueCouponIds.length) {
        throw new AppError(404, 'COUPON_TEMPLATE_NOT_FOUND', '部分所选优惠券模板不存在');
      }

      const bestActivity = findBestActivityCandidate(
        { id: sku.id, productId: sku.productId, priceCents: sku.priceCents },
        activeDiscountItems
      );
      const resolvedSku = reconcileSkuPricing({
        skuId: sku.id,
        originalCents: sku.priceCents,
        memberLevel,
        explicitMemberPriceCents: explicitMp?.memberPriceCents,
        bestActivity,
        itemVsMemberMode: rules.itemVsMemberMode
      });

      const line: OrderPricingLineInput = {
        skuId: sku.id,
        productId: sku.productId,
        quantity,
        originalUnitPriceCents: resolvedSku.originalUnitPriceCents,
        unitPriceCents: resolvedSku.finalUnitPriceCents,
        memberDiscountPerUnitCents: resolvedSku.memberDiscountPerUnitCents,
        activityDiscountPerUnitCents: resolvedSku.activityDiscountPerUnitCents,
        hadActivityDiscount: resolvedSku.hadActivityDiscount,
        appliedPriceRule: resolvedSku.appliedPriceRule
      };

      const parsedCoupons: CouponTemplateRuleInput[] = couponTemplates.map((tpl) => ({
        id: tpl.id,
        title: tpl.title,
        couponKind: tpl.couponKind,
        discountType: tpl.discountType,
        minOrderCents: tpl.minOrderCents,
        discountAmountCents: tpl.discountAmountCents,
        discountBps: tpl.discountBps,
        maxDiscountCents: tpl.maxDiscountCents,
        applicableProductIds: parseNumberArrayJson(
          tpl.applicableProductIds,
          `CouponTemplate(${tpl.id}).applicableProductIds`
        )
      }));

      const sortedCoupons = [...parsedCoupons].sort((a, b) =>
        compareCouponPriority(a, b, rules.couponPriorityOrder)
      );

      const isNewCustomer = input.isNewCustomer ?? false;
      let winningTemplate: CouponTemplateRuleInput | null = null;
      const couponEvaluations: SimulationCouponEvaluation[] = [];

      for (const tpl of sortedCoupons) {
        if (tpl.couponKind === 'NEW_CUSTOMER' && !isNewCustomer) {
          couponEvaluations.push({
            templateId: tpl.id,
            title: tpl.title,
            couponKind: tpl.couponKind,
            discountType: tpl.discountType,
            applied: false,
            chosen: false,
            discountCents: 0,
            finalPayableCents: Math.max(1, resolvedSku.finalUnitPriceCents * quantity),
            reason: '仅限新客首单使用（当前模拟身份为老客）'
          });
          continue;
        }

        try {
          const outcome = this.calculateOrderMerchandiseWithRules([line], tpl, rules, true);
          const payable = Math.max(1, outcome.finalMerchandiseCents);
          const chosen = winningTemplate === null && outcome.couponApplied;
          if (chosen) {
            winningTemplate = tpl;
          }
          couponEvaluations.push({
            templateId: tpl.id,
            title: tpl.title,
            couponKind: tpl.couponKind,
            discountType: tpl.discountType,
            applied: outcome.couponApplied,
            chosen,
            discountCents: outcome.couponDiscountCents,
            finalPayableCents: payable,
            reason: chosen
              ? '按当前优先级规则第 1 顺位命中生效'
              : '可用，但同笔仅限用 1 张（顺位靠后未选用）'
          });
        } catch (err) {
          couponEvaluations.push({
            templateId: tpl.id,
            title: tpl.title,
            couponKind: tpl.couponKind,
            discountType: tpl.discountType,
            applied: false,
            chosen: false,
            discountCents: 0,
            finalPayableCents: Math.max(1, resolvedSku.finalUnitPriceCents * quantity),
            reason: err instanceof Error ? err.message : '当前核价规则下不可用'
          });
        }
      }

      const finalCalc = this.calculateOrderMerchandiseWithRules([line], winningTemplate, rules, false);
      const finalPayableCents = Math.max(1, finalCalc.finalMerchandiseCents);
      const unitCostCents = sku.costPriceCents ?? null;
      const totalCostCents = unitCostCents !== null ? unitCostCents * quantity : null;
      const grossProfitCents = totalCostCents !== null ? finalPayableCents - totalCostCents : null;

      return {
        mode: 'REAL_SKU',
        rules,
        skuSummary: {
          skuId: sku.id,
          productTitle: sku.product.title,
          specName: sku.specName,
          quantity,
          unitOriginalPriceCents: sku.priceCents,
          unitPromoPriceCents: resolvedSku.finalUnitPriceCents,
          appliedPriceLabel: resolvedSku.priceLabel,
          unitCostCents
        },
        ...finalCalc,
        finalPayableCents,
        totalCostCents,
        grossProfitCents,
        isLoss: grossProfitCents !== null && grossProfitCents < 0,
        selectedCouponTitle: winningTemplate ? winningTemplate.title : null,
        couponEvaluations
      };
    }

    // Manual numeric fallback mode
    const orig = input.originalPriceCents ?? 10000;
    const actBps = input.activityDiscountBps ?? 10000;
    const memBps = input.memberDiscountBps ?? 10000;
    const couponOff = input.couponAmountOffCents ?? 0;

    const actPrice = actBps < 10000 ? Math.max(1, Math.round((orig * actBps) / 10000)) : orig;
    const memPrice = memBps < 10000 ? Math.max(1, Math.round((orig * memBps) / 10000)) : orig;

    let lineUnitPrice = orig;
    let memberPerUnit = 0;
    let activityPerUnit = 0;
    const hasAct = actPrice < orig;
    const hasMem = memPrice < orig;
    let hadActivityDiscount = false;

    if (hasAct && hasMem) {
      if (rules.itemVsMemberMode === 'STACK_ACTIVITY_FIRST') {
        const stacked = Math.max(1, Math.round((actPrice * memBps) / 10000));
        lineUnitPrice = stacked;
        activityPerUnit = orig - actPrice;
        memberPerUnit = Math.max(0, actPrice - stacked);
        hadActivityDiscount = true;
      } else if (rules.itemVsMemberMode === 'STACK_MEMBER_FIRST') {
        const stacked = Math.max(1, Math.round((memPrice * actBps) / 10000));
        lineUnitPrice = stacked;
        memberPerUnit = orig - memPrice;
        activityPerUnit = Math.max(0, memPrice - stacked);
        hadActivityDiscount = true;
      } else if (rules.itemVsMemberMode === 'ACTIVITY_FIRST') {
        lineUnitPrice = actPrice;
        activityPerUnit = orig - actPrice;
        hadActivityDiscount = true;
      } else if (rules.itemVsMemberMode === 'MEMBER_FIRST') {
        lineUnitPrice = memPrice;
        memberPerUnit = orig - memPrice;
      } else if (memPrice <= actPrice) {
        lineUnitPrice = memPrice;
        memberPerUnit = orig - memPrice;
      } else {
        lineUnitPrice = actPrice;
        activityPerUnit = orig - actPrice;
        hadActivityDiscount = true;
      }
    } else if (hasAct) {
      lineUnitPrice = actPrice;
      activityPerUnit = orig - actPrice;
      hadActivityDiscount = true;
    } else if (hasMem) {
      lineUnitPrice = memPrice;
      memberPerUnit = orig - memPrice;
    }

    const couponTpl: CouponTemplateRuleInput | null =
      couponOff > 0
        ? {
            id: 0,
            title: '模拟立减券',
            couponKind: 'NEW_CUSTOMER',
            discountType: 'AMOUNT_OFF',
            minOrderCents: 0,
            discountAmountCents: couponOff,
            discountBps: null,
            maxDiscountCents: null
          }
        : null;

    const calc = this.calculateOrderMerchandiseWithRules(
      [
        {
          skuId: 0,
          quantity: 1,
          originalUnitPriceCents: orig,
          unitPriceCents: lineUnitPrice,
          memberDiscountPerUnitCents: memberPerUnit,
          activityDiscountPerUnitCents: activityPerUnit,
          hadActivityDiscount,
          appliedPriceRule: hadActivityDiscount ? 'ACTIVITY_DISCOUNT' : 'ORIGINAL'
        }
      ],
      couponTpl,
      rules,
      false
    );

    const finalPayableCents = Math.max(1, calc.finalMerchandiseCents);
    const totalCostCents =
      input.costPriceCents !== undefined && input.costPriceCents !== null
        ? input.costPriceCents
        : null;
    const grossProfitCents = totalCostCents !== null ? finalPayableCents - totalCostCents : null;

    return {
      mode: 'MANUAL',
      rules,
      skuSummary: null,
      ...calc,
      finalPayableCents,
      totalCostCents,
      grossProfitCents,
      isLoss: grossProfitCents !== null && grossProfitCents < 0,
      selectedCouponTitle: calc.couponApplied && couponTpl ? couponTpl.title : null,
      couponEvaluations: []
    };
  }
}

function findBestActivityCandidate(
  sku: EvaluableSkuInput,
  activeDiscountItems: Array<{
    productId: number;
    skuId: number | null;
    discountType: string;
    discountPriceCents: number | null;
    discountBps: number | null;
    activity: { title: string; endAt: Date; stackWithMemberPrice: boolean };
  }>
): ActiveActivityCandidate | null {
  const matching = activeDiscountItems.filter(
    (d) => d.skuId === sku.id || (d.skuId === null && d.productId === sku.productId)
  );
  let best: ActiveActivityCandidate | null = null;
  for (const item of matching) {
    const candidate = computeActivityCandidatePrice(
      sku.priceCents,
      item.discountType,
      item.discountPriceCents,
      item.discountBps
    );
    if (candidate < sku.priceCents && (!best || candidate < best.priceCents)) {
      best = {
        priceCents: candidate,
        discountType: item.discountType,
        discountBps: item.discountBps,
        title: item.activity.title,
        endAt: item.activity.endAt,
        stackWithMemberPrice: item.activity.stackWithMemberPrice
      };
    }
  }
  return best;
}

function reconcileSkuPricing(input: {
  skuId: number;
  originalCents: number;
  memberLevel: ActiveMemberLevelInfo | null;
  explicitMemberPriceCents: number | undefined;
  bestActivity: ActiveActivityCandidate | null;
  itemVsMemberMode: ItemVsMemberMode;
}): ResolvedSkuPricing {
  const { skuId, originalCents, memberLevel, explicitMemberPriceCents, bestActivity, itemVsMemberMode } =
    input;

  let memberCandidatePrice = originalCents;
  if (memberLevel) {
    if (explicitMemberPriceCents !== undefined) {
      memberCandidatePrice = Math.max(1, Math.min(originalCents, explicitMemberPriceCents));
    } else if (memberLevel.discountBps < 10000) {
      memberCandidatePrice = Math.max(
        1,
        Math.round((originalCents * memberLevel.discountBps) / 10000)
      );
    }
  }
  const hasMemberBenefit = memberCandidatePrice < originalCents;

  let finalPrice = originalCents;
  let appliedPriceRule: AppliedPriceRule = 'ORIGINAL';
  let memberSavings = 0;
  let activitySavings = 0;
  let priceLabel: string | null = null;
  let hadActivityDiscount = false;

  if (bestActivity && hasMemberBenefit) {
    const shouldStackActivityFirst =
      itemVsMemberMode === 'STACK_ACTIVITY_FIRST' ||
      (itemVsMemberMode === 'LOWEST_ONLY' && bestActivity.stackWithMemberPrice);
    const shouldStackMemberFirst = itemVsMemberMode === 'STACK_MEMBER_FIRST';

    if (shouldStackActivityFirst) {
      const memberRatio = memberCandidatePrice / originalCents;
      const stacked = Math.max(1, Math.round(bestActivity.priceCents * memberRatio));
      finalPrice = Math.min(memberCandidatePrice, bestActivity.priceCents, stacked);
      activitySavings = originalCents - bestActivity.priceCents;
      memberSavings = Math.max(0, bestActivity.priceCents - finalPrice);
      appliedPriceRule = 'STACKED';
      priceLabel = `${bestActivity.title}+${memberLevel!.name}`;
      hadActivityDiscount = true;
    } else if (shouldStackMemberFirst) {
      const stacked =
        bestActivity.discountType === 'PERCENT_OFF' && bestActivity.discountBps
          ? Math.max(1, Math.round((memberCandidatePrice * bestActivity.discountBps) / 10000))
          : Math.max(1, Math.round(memberCandidatePrice * (bestActivity.priceCents / originalCents)));
      finalPrice = Math.min(memberCandidatePrice, bestActivity.priceCents, stacked);
      memberSavings = originalCents - memberCandidatePrice;
      activitySavings = Math.max(0, memberCandidatePrice - finalPrice);
      appliedPriceRule = 'STACKED';
      priceLabel = `${memberLevel!.name}+${bestActivity.title}`;
      hadActivityDiscount = true;
    } else if (itemVsMemberMode === 'ACTIVITY_FIRST') {
      finalPrice = bestActivity.priceCents;
      activitySavings = originalCents - finalPrice;
      appliedPriceRule = 'ACTIVITY_DISCOUNT';
      priceLabel = bestActivity.title;
      hadActivityDiscount = true;
    } else if (itemVsMemberMode === 'MEMBER_FIRST') {
      finalPrice = memberCandidatePrice;
      memberSavings = originalCents - finalPrice;
      appliedPriceRule = 'MEMBER_PRICE';
      priceLabel = `${memberLevel!.name}专享价`;
    } else if (memberCandidatePrice <= bestActivity.priceCents) {
      finalPrice = memberCandidatePrice;
      memberSavings = originalCents - finalPrice;
      appliedPriceRule = 'MEMBER_PRICE';
      priceLabel = `${memberLevel!.name}专享价`;
    } else {
      finalPrice = bestActivity.priceCents;
      activitySavings = originalCents - finalPrice;
      appliedPriceRule = 'ACTIVITY_DISCOUNT';
      priceLabel = bestActivity.title;
      hadActivityDiscount = true;
    }
  } else if (bestActivity) {
    finalPrice = bestActivity.priceCents;
    activitySavings = originalCents - finalPrice;
    appliedPriceRule = 'ACTIVITY_DISCOUNT';
    priceLabel = bestActivity.title;
    hadActivityDiscount = true;
  } else if (hasMemberBenefit) {
    finalPrice = memberCandidatePrice;
    memberSavings = originalCents - finalPrice;
    appliedPriceRule = 'MEMBER_PRICE';
    priceLabel = `${memberLevel!.name}专享价`;
  }

  return {
    skuId,
    originalUnitPriceCents: originalCents,
    finalUnitPriceCents: finalPrice,
    memberDiscountPerUnitCents: memberSavings,
    activityDiscountPerUnitCents: activitySavings,
    hadActivityDiscount,
    appliedPriceRule,
    priceLabel,
    activityTitle: bestActivity ? bestActivity.title : null,
    activityEndAt: bestActivity ? bestActivity.endAt : null
  };
}

function couponPriorityRank(
  c: { couponKind: string; discountType: string },
  priorityOrder: string[]
): number {
  if (c.couponKind === 'NEW_CUSTOMER') {
    const idx = priorityOrder.indexOf('NEW_CUSTOMER');
    if (idx !== -1) return idx;
  }
  const typeIdx = priorityOrder.indexOf(c.discountType);
  return typeIdx !== -1 ? typeIdx : priorityOrder.length;
}

function compareCouponPriority(
  a: { couponKind: string; discountType: string; id: number },
  b: { couponKind: string; discountType: string; id: number },
  priorityOrder: string[]
): number {
  const rankDiff = couponPriorityRank(a, priorityOrder) - couponPriorityRank(b, priorityOrder);
  return rankDiff !== 0 ? rankDiff : b.id - a.id;
}

function computeActivityCandidatePrice(
  originalCents: number,
  discountType: string,
  discountPriceCents: number | null,
  discountBps: number | null
): number {
  if (discountType === 'FIXED_PRICE' && discountPriceCents !== null) {
    return Math.max(1, Math.min(originalCents, discountPriceCents));
  }
  if (discountType === 'PERCENT_OFF' && discountBps !== null) {
    return Math.max(1, Math.min(originalCents, Math.round((originalCents * discountBps) / 10000)));
  }
  return originalCents;
}

/**
 * Release a USED UserCoupon back to UNUSED (if still valid) or EXPIRED upon order cancellation / unshipped refund.
 */
export async function releaseUserCouponInTx(
  tx: PrismaTx,
  userCouponId: number | null,
  now: Date = new Date()
): Promise<void> {
  if (!userCouponId) return;
  const coupon = await tx.userCoupon.findUnique({ where: { id: userCouponId } });
  if (!coupon || coupon.status !== 'USED') return;

  const stillValid = coupon.validUntil.getTime() > now.getTime();
  await tx.userCoupon.update({
    where: { id: coupon.id },
    data: {
      status: stillValid ? 'UNUSED' : 'EXPIRED',
      orderId: stillValid ? null : coupon.orderId,
      usedAt: stillValid ? null : coupon.usedAt
    }
  });
}
