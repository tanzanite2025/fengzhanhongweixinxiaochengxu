import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError, CriticalError } from '../../lib/errors.js';
import { parseNumberArrayJson } from '../../lib/json.js';
import { AuthService } from '../auth/auth.service.js';
import { PricingService } from './pricing.service.js';

const discountItemSchema = z
  .object({
    productId: z.number().int().positive(),
    skuId: z.number().int().positive().nullable().optional(),
    discountType: z.enum(['FIXED_PRICE', 'PERCENT_OFF']),
    discountPriceCents: z.number().int().positive().nullable().optional(),
    discountBps: z.number().int().min(100).max(9900).nullable().optional()
  })
  .superRefine((item, ctx) => {
    if (item.discountType === 'FIXED_PRICE' && !item.discountPriceCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountPriceCents'],
        message: '固定特价活动必须填写活动价格'
      });
    }
    if (item.discountType === 'PERCENT_OFF' && !item.discountBps) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountBps'],
        message: '折扣率活动必须填写有效折扣（例如 8500 表示 8.5 折）'
      });
    }
  });

const discountActivityBody = z
  .object({
    title: z.string().trim().min(1).max(64),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    stackWithMemberPrice: z.boolean().default(false),
    isActive: z.boolean().default(true),
    items: z.array(discountItemSchema).min(1, '请至少配置一个活动商品')
  })
  .superRefine((data, ctx) => {
    if (new Date(data.endAt).getTime() <= new Date(data.startAt).getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endAt'],
        message: '活动截止时间必须晚于开始时间'
      });
    }
  });

const couponTemplateBody = z
  .object({
    title: z.string().trim().min(1).max(64),
    couponKind: z.enum(['GENERAL', 'NEW_CUSTOMER']),
    discountType: z.enum(['AMOUNT_OFF', 'PERCENT_OFF']),
    minOrderCents: z.number().int().min(0).default(0),
    discountAmountCents: z.number().int().positive().nullable().optional(),
    discountBps: z.number().int().min(100).max(9900).nullable().optional(),
    maxDiscountCents: z.number().int().positive().nullable().optional(),
    applicableProductIds: z.array(z.number().int().positive()).default([]),
    totalStock: z.number().int().min(-1),
    perUserLimit: z.number().int().min(1).max(99).default(1),
    receiveStartAt: z.string().datetime(),
    receiveEndAt: z.string().datetime(),
    validType: z.enum(['FIXED_RANGE', 'DAYS_AFTER_CLAIM']),
    validStartAt: z.string().datetime().nullable().optional(),
    validEndAt: z.string().datetime().nullable().optional(),
    validDays: z.number().int().min(1).max(3650).nullable().optional(),
    isActive: z.boolean().default(true)
  })
  .superRefine((data, ctx) => {
    if (new Date(data.receiveEndAt).getTime() <= new Date(data.receiveStartAt).getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['receiveEndAt'],
        message: '领券截止时间必须晚于开始时间'
      });
    }
    if (data.discountType === 'AMOUNT_OFF' && !data.discountAmountCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountAmountCents'],
        message: '满减券必须填写减免金额'
      });
    }
    if (data.discountType === 'PERCENT_OFF' && !data.discountBps) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountBps'],
        message: '折扣券必须填写折扣率（例如 9000 表示 9 折）'
      });
    }
    if (data.validType === 'FIXED_RANGE') {
      if (!data.validStartAt || !data.validEndAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['validEndAt'],
          message: '固定有效期优惠券必须配置起止时间'
        });
      } else if (new Date(data.validEndAt).getTime() <= new Date(data.validStartAt).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['validEndAt'],
          message: '用券截止时间必须晚于开始时间'
        });
      }
    } else if (!data.validDays) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validDays'],
        message: '按领取天数生效的优惠券必须填写有效天数'
      });
    }
  });

/**
 * Register storefront & admin promotion routes: coupons, new-customer coupons,
 * time-windowed product discounts, and member tier pricing.
 */
export function registerPromotionRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService,
  pricingService: PricingService
): void {
  const formatCouponTemplate = <T extends { id: number; applicableProductIds: string }>(t: T) => ({
    ...t,
    applicableProductIds: parseNumberArrayJson(
      t.applicableProductIds,
      `CouponTemplate(${t.id}).applicableProductIds`
    )
  });

  const assertCouponProductsExist = async (productIds: number[]): Promise<number[]> => {
    const unique = [...new Set(productIds)];
    if (unique.length === 0) return [];
    const found = await prisma.product.findMany({
      where: { id: { in: unique } },
      select: { id: true }
    });
    if (found.length !== unique.length) {
      throw new AppError(400, 'COUPON_PRODUCT_NOT_FOUND', '部分指定的适用商品不存在，请刷新后重试');
    }
    return unique;
  };
  // ==========================================
  // Storefront Buyer Endpoints
  // ==========================================

  // Buyer: profile summary including current member level, trade stats & new-customer flag
  app.get('/api/promotions/me', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const now = new Date();
    const [memberProfile, isNewCustomer] = await Promise.all([
      pricingService.getBuyerMemberProfile(request.authUserId, now),
      pricingService.isNewCustomer(request.authUserId)
    ]);
    return {
      ...memberProfile,
      isNewCustomer
    };
  });

  // Buyer: list claimable coupons currently within receive window
  app.get('/api/coupons/available', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const now = new Date();
    const [templates, userClaims, isNewCustomer] = await Promise.all([
      prisma.couponTemplate.findMany({
        where: {
          isActive: true,
          receiveStartAt: { lte: now },
          receiveEndAt: { gte: now }
        },
        orderBy: [{ couponKind: 'desc' }, { id: 'desc' }]
      }),
      prisma.userCoupon.findMany({
        where: { userId: request.authUserId },
        select: { templateId: true }
      }),
      pricingService.isNewCustomer(request.authUserId)
    ]);

    const claimedByTemplate = new Map<number, number>();
    for (const c of userClaims) {
      claimedByTemplate.set(c.templateId, (claimedByTemplate.get(c.templateId) ?? 0) + 1);
    }

    return templates.map((t) => {
      const claimedCount = claimedByTemplate.get(t.id) ?? 0;
      const stockRemaining = t.totalStock < 0 ? null : Math.max(0, t.totalStock - t.issuedCount);
      const canClaim =
        claimedCount < t.perUserLimit &&
        (stockRemaining === null || stockRemaining > 0) &&
        (t.couponKind !== 'NEW_CUSTOMER' || isNewCustomer);

      return {
        ...formatCouponTemplate(t),
        claimedCount,
        stockRemaining,
        isNewCustomerEligible: isNewCustomer,
        canClaim
      };
    });
  });

  // Buyer: claim a coupon atomically (enforces stock, perUserLimit, window, and NEW_CUSTOMER rule)
  app.post('/api/coupons/:id/claim', { preHandler: authService.requireUserAuth }, async (request, reply) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const userId = request.authUserId;
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const now = new Date();

    const claimed = await prisma.$transaction(async (tx) => {
      const template = await tx.couponTemplate.findUnique({ where: { id: params.id } });
      if (!template || !template.isActive) {
        throw new AppError(404, 'COUPON_TEMPLATE_NOT_FOUND', '优惠券活动不存在或已下线');
      }
      if (template.receiveStartAt.getTime() > now.getTime()) {
        throw new AppError(400, 'COUPON_RECEIVE_NOT_STARTED', '尚未到达领券开始时间');
      }
      if (template.receiveEndAt.getTime() < now.getTime()) {
        throw new AppError(400, 'COUPON_RECEIVE_ENDED', '该领券活动已截止');
      }

      if (template.couponKind === 'NEW_CUSTOMER') {
        const eligible = await pricingService.isNewCustomer(userId, tx);
        if (!eligible) {
          throw new AppError(400, 'NEW_CUSTOMER_ONLY', '该优惠券为新客专享，仅限未下过单的新客户领取');
        }
      }

      const existingCount = await tx.userCoupon.count({
        where: { userId, templateId: template.id }
      });
      if (existingCount >= template.perUserLimit) {
        throw new AppError(400, 'COUPON_LIMIT_REACHED', `每位用户限领 ${template.perUserLimit} 张`);
      }

      if (template.totalStock >= 0) {
        const dec = await tx.couponTemplate.updateMany({
          where: {
            id: template.id,
            isActive: true,
            issuedCount: { lt: template.totalStock }
          },
          data: { issuedCount: { increment: 1 } }
        });
        if (dec.count !== 1) {
          throw new AppError(409, 'COUPON_OUT_OF_STOCK', '优惠券已被领完');
        }
      } else {
        await tx.couponTemplate.update({
          where: { id: template.id },
          data: { issuedCount: { increment: 1 } }
        });
      }

      const validFrom =
        template.validType === 'FIXED_RANGE' && template.validStartAt
          ? template.validStartAt
          : now;
      const validUntil =
        template.validType === 'FIXED_RANGE' && template.validEndAt
          ? template.validEndAt
          : new Date(now.getTime() + (template.validDays ?? 7) * 86_400_000);

      return tx.userCoupon.create({
        data: {
          userId,
          templateId: template.id,
          status: 'UNUSED',
          claimedAt: now,
          validFrom,
          validUntil
        },
        include: { template: true }
      });
    });

    return reply.status(201).send({
      ...claimed,
      template: formatCouponTemplate(claimed.template)
    });
  });

  // Buyer: list claimed coupons (optionally filtered by status, order subtotal, or cart product IDs)
  app.get('/api/coupons/mine', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const query = z
      .object({
        status: z.string().optional(),
        itemsAmountCents: z.coerce.number().int().min(0).optional(),
        productIds: z.string().optional()
      })
      .parse(request.query);

    const cartProductIds = query.productIds
      ? query.productIds
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      : null;

    const now = new Date();
    const list = await prisma.userCoupon.findMany({
      where: {
        userId: request.authUserId,
        ...(query.status && query.status !== 'ALL' ? { status: query.status } : {})
      },
      include: { template: true },
      orderBy: [{ status: 'asc' }, { validUntil: 'asc' }]
    });

    const isNewCustomer = await pricingService.isNewCustomer(request.authUserId);

    return list.map((c) => {
      const formattedTemplate = formatCouponTemplate(c.template);
      const timeValid = c.validFrom.getTime() <= now.getTime() && c.validUntil.getTime() >= now.getTime();
      const newCustomerOk = formattedTemplate.couponKind !== 'NEW_CUSTOMER' || isNewCustomer;
      const thresholdOk =
        query.itemsAmountCents === undefined ||
        query.itemsAmountCents >= formattedTemplate.minOrderCents;
      const productMatchOk =
        cartProductIds === null ||
        formattedTemplate.applicableProductIds.length === 0 ||
        formattedTemplate.applicableProductIds.some((pid) => cartProductIds.includes(pid));
      const usableForOrder =
        c.status === 'UNUSED' && timeValid && newCustomerOk && thresholdOk && productMatchOk;

      return {
        ...c,
        template: formattedTemplate,
        isExpired: c.validUntil.getTime() < now.getTime(),
        usableForOrder
      };
    });
  });

  // ==========================================
  // Read-only Member Level Options for Promotions Simulator (promotions:manage)
  // Full member CRUD & buyer account ledger live in member.routes.ts (members:manage).
  // ==========================================

  app.get(
    '/api/admin/promotions/member-levels',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async () => {
      return prisma.memberLevel.findMany({
        select: {
          id: true,
          name: true,
          code: true,
          discountBps: true,
          isActive: true,
          sortOrder: true
        },
        orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }]
      });
    }
  );

  // Admin: lightweight product & SKU options under promotions:manage (RBAC isolation)
  app.get(
    '/api/admin/promotions/products',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async () => {
      return prisma.product.findMany({
        select: {
          id: true,
          title: true,
          coverUrl: true,
          status: true,
          skus: {
            select: {
              id: true,
              skuCode: true,
              specName: true,
              specImageUrl: true,
              priceCents: true,
              costPriceCents: true,
              isActive: true
            },
            orderBy: { id: 'asc' }
          }
        },
        orderBy: { id: 'desc' }
      });
    }
  );

  // ==========================================
  // Admin Product Discount Activity Endpoints
  // ==========================================

  app.get(
    '/api/admin/discount-activities',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async () => {
      return prisma.productDiscountActivity.findMany({
        include: {
          items: {
            include: {
              product: { select: { id: true, title: true, coverUrl: true } },
              sku: { select: { id: true, specName: true, specImageUrl: true, priceCents: true } }
            }
          }
        },
        orderBy: { id: 'desc' }
      });
    }
  );

  app.post(
    '/api/admin/discount-activities',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request, reply) => {
      const body = discountActivityBody.parse(request.body);
      const created = await prisma.productDiscountActivity.create({
        data: {
          title: body.title,
          startAt: new Date(body.startAt),
          endAt: new Date(body.endAt),
          stackWithMemberPrice: body.stackWithMemberPrice,
          isActive: body.isActive,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              skuId: item.skuId ?? null,
              discountType: item.discountType,
              discountPriceCents: item.discountPriceCents ?? null,
              discountBps: item.discountBps ?? null
            }))
          }
        },
        include: { items: true }
      });
      return reply.status(201).send(created);
    }
  );

  app.put(
    '/api/admin/discount-activities/:id',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = discountActivityBody.parse(request.body);

      const exists = await prisma.productDiscountActivity.findUnique({
        where: { id: params.id },
        select: { id: true }
      });
      if (!exists) {
        throw new AppError(404, 'DISCOUNT_ACTIVITY_NOT_FOUND', '单品折扣活动不存在');
      }

      return prisma.$transaction(async (tx) => {
        await tx.productDiscountItem.deleteMany({ where: { activityId: params.id } });
        return tx.productDiscountActivity.update({
          where: { id: params.id },
          data: {
            title: body.title,
            startAt: new Date(body.startAt),
            endAt: new Date(body.endAt),
            stackWithMemberPrice: body.stackWithMemberPrice,
            isActive: body.isActive,
            items: {
              create: body.items.map((item) => ({
                productId: item.productId,
                skuId: item.skuId ?? null,
                discountType: item.discountType,
                discountPriceCents: item.discountPriceCents ?? null,
                discountBps: item.discountBps ?? null
              }))
            }
          },
          include: {
            items: {
              include: {
                product: { select: { id: true, title: true, coverUrl: true } },
                sku: { select: { id: true, specName: true, specImageUrl: true, priceCents: true } }
              }
            }
          }
        });
      });
    }
  );

  app.put(
    '/api/admin/discount-activities/:id/toggle',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = z.object({ isActive: z.boolean() }).parse(request.body);
      return prisma.productDiscountActivity.update({
        where: { id: params.id },
        data: { isActive: body.isActive }
      });
    }
  );

  app.delete(
    '/api/admin/discount-activities/:id',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      await prisma.productDiscountActivity.delete({ where: { id: params.id } });
      return { success: true };
    }
  );

  // ==========================================
  // Admin Coupon & New-Customer Coupon Endpoints
  // ==========================================

  app.get(
    '/api/admin/coupons',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async () => {
      const rows = await prisma.couponTemplate.findMany({
        include: { _count: { select: { userCoupons: true } } },
        orderBy: { id: 'desc' }
      });
      return rows.map(formatCouponTemplate);
    }
  );

  app.post(
    '/api/admin/coupons',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request, reply) => {
      const body = couponTemplateBody.parse(request.body);
      const validProductIds = await assertCouponProductsExist(body.applicableProductIds);
      const created = await prisma.couponTemplate.create({
        data: {
          title: body.title,
          couponKind: body.couponKind,
          discountType: body.discountType,
          minOrderCents: body.minOrderCents,
          discountAmountCents: body.discountAmountCents ?? null,
          discountBps: body.discountBps ?? null,
          maxDiscountCents: body.maxDiscountCents ?? null,
          applicableProductIds: JSON.stringify(validProductIds),
          totalStock: body.totalStock,
          perUserLimit: body.perUserLimit,
          receiveStartAt: new Date(body.receiveStartAt),
          receiveEndAt: new Date(body.receiveEndAt),
          validType: body.validType,
          validStartAt: body.validStartAt ? new Date(body.validStartAt) : null,
          validEndAt: body.validEndAt ? new Date(body.validEndAt) : null,
          validDays: body.validDays ?? null,
          isActive: body.isActive
        }
      });
      return reply.status(201).send(formatCouponTemplate(created));
    }
  );

  app.put(
    '/api/admin/coupons/:id',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = couponTemplateBody.parse(request.body);
      const existing = await prisma.couponTemplate.findUnique({ where: { id: params.id } });
      if (!existing) {
        throw new AppError(404, 'COUPON_TEMPLATE_NOT_FOUND', '优惠券活动不存在');
      }
      if (body.totalStock >= 0 && body.totalStock < existing.issuedCount) {
        throw new AppError(
          400,
          'INVALID_COUPON_STOCK',
          `发放总量不能小于已领取数量 (${existing.issuedCount})`
        );
      }
      const validProductIds = await assertCouponProductsExist(body.applicableProductIds);

      const updated = await prisma.couponTemplate.update({
        where: { id: params.id },
        data: {
          title: body.title,
          couponKind: body.couponKind,
          discountType: body.discountType,
          minOrderCents: body.minOrderCents,
          discountAmountCents: body.discountAmountCents ?? null,
          discountBps: body.discountBps ?? null,
          maxDiscountCents: body.maxDiscountCents ?? null,
          applicableProductIds: JSON.stringify(validProductIds),
          totalStock: body.totalStock,
          perUserLimit: body.perUserLimit,
          receiveStartAt: new Date(body.receiveStartAt),
          receiveEndAt: new Date(body.receiveEndAt),
          validType: body.validType,
          validStartAt: body.validStartAt ? new Date(body.validStartAt) : null,
          validEndAt: body.validEndAt ? new Date(body.validEndAt) : null,
          validDays: body.validDays ?? null,
          isActive: body.isActive
        },
        include: { _count: { select: { userCoupons: true } } }
      });
      return formatCouponTemplate(updated);
    }
  );

  app.put(
    '/api/admin/coupons/:id/toggle',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = z.object({ isActive: z.boolean() }).parse(request.body);
      const updated = await prisma.couponTemplate.update({
        where: { id: params.id },
        data: { isActive: body.isActive }
      });
      return formatCouponTemplate(updated);
    }
  );

  app.delete(
    '/api/admin/coupons/:id',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const existing = await prisma.couponTemplate.findUnique({ where: { id: params.id } });
      if (!existing) {
        throw new AppError(404, 'COUPON_TEMPLATE_NOT_FOUND', '优惠券活动不存在');
      }
      const claimedCount = await prisma.userCoupon.count({ where: { templateId: params.id } });
      if (claimedCount > 0) {
        throw new AppError(
          400,
          'COUPON_ALREADY_CLAIMED',
          `该优惠券已有 ${claimedCount} 张被用户领取，为保障买家卡包记录不可直接删除，请改用「停用活动」`
        );
      }
      await prisma.couponTemplate.delete({ where: { id: params.id } });
      return { success: true };
    }
  );

  // ==========================================
  // Admin Global Pricing Rules & Formula Simulator
  // ==========================================

  app.get(
    '/api/admin/promotions/pricing-rules',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async () => {
      return pricingService.getPricingRuleSettings();
    }
  );

  app.put(
    '/api/admin/promotions/pricing-rules',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const body = z
        .object({
          itemVsMemberMode: z.enum([
            'LOWEST_ONLY',
            'ACTIVITY_FIRST',
            'MEMBER_FIRST',
            'STACK_ACTIVITY_FIRST',
            'STACK_MEMBER_FIRST'
          ]),
          couponStackPolicy: z.enum([
            'ALLOW_WITH_DISCOUNTS',
            'EXCLUDE_ACTIVITY_ITEMS',
            'EXCLUSIVE_BEST'
          ]),
          discountOrderMode: z.enum(['PERCENT_THEN_AMOUNT', 'AMOUNT_THEN_PERCENT']),
          couponPriorityOrder: z
            .array(z.enum(['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF']))
            .length(3),
          minPayRatioBps: z.number().int().min(0).max(9900)
        })
        .parse(request.body);

      await prisma.pricingRuleConfig.upsert({
        where: { id: 1 },
        update: {
          itemVsMemberMode: body.itemVsMemberMode,
          couponStackPolicy: body.couponStackPolicy,
          discountOrderMode: body.discountOrderMode,
          couponPriorityOrder: JSON.stringify(body.couponPriorityOrder),
          minPayRatioBps: body.minPayRatioBps
        },
        create: {
          id: 1,
          itemVsMemberMode: body.itemVsMemberMode,
          couponStackPolicy: body.couponStackPolicy,
          discountOrderMode: body.discountOrderMode,
          couponPriorityOrder: JSON.stringify(body.couponPriorityOrder),
          minPayRatioBps: body.minPayRatioBps
        }
      });

      return pricingService.getPricingRuleSettings();
    }
  );

  app.post(
    '/api/admin/promotions/simulate',
    { preHandler: authService.requireAdminPermission('promotions:manage') },
    async (request) => {
      const body = z
        .object({
          skuId: z.number().int().positive().optional(),
          quantity: z.number().int().min(1).max(999).default(1),
          memberLevelId: z.number().int().positive().nullable().optional(),
          selectedCouponTemplateIds: z.array(z.number().int().positive()).max(50).optional(),
          isNewCustomer: z.boolean().default(false),
          originalPriceCents: z.number().int().positive().optional(),
          costPriceCents: z.number().int().min(0).nullable().optional(),
          activityDiscountBps: z.number().int().min(100).max(10000).default(10000),
          memberDiscountBps: z.number().int().min(100).max(10000).default(10000),
          couponAmountOffCents: z.number().int().min(0).default(0),
          rulesOverride: z
            .object({
              itemVsMemberMode: z.enum([
                'LOWEST_ONLY',
                'ACTIVITY_FIRST',
                'MEMBER_FIRST',
                'STACK_ACTIVITY_FIRST',
                'STACK_MEMBER_FIRST'
              ]),
              couponStackPolicy: z.enum([
                'ALLOW_WITH_DISCOUNTS',
                'EXCLUDE_ACTIVITY_ITEMS',
                'EXCLUSIVE_BEST'
              ]),
              discountOrderMode: z.enum(['PERCENT_THEN_AMOUNT', 'AMOUNT_THEN_PERCENT']),
              couponPriorityOrder: z
                .array(z.enum(['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF']))
                .length(3)
                .optional(),
              minPayRatioBps: z.number().int().min(0).max(9900)
            })
            .optional()
        })
        .superRefine((data, ctx) => {
          if (data.skuId === undefined && data.originalPriceCents === undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['originalPriceCents'],
              message: '未选择真实商品规格时，必须填写模拟原价'
            });
          }
        })
        .parse(request.body);

      return pricingService.simulatePricing(body);
    }
  );
}
