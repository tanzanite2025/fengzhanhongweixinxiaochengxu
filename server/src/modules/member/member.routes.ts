import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError, CriticalError } from '../../lib/errors.js';
import { AuthService } from '../auth/auth.service.js';
import { MemberService } from './member.service.js';

const memberLevelBody = z.object({
  name: z.string().trim().min(1, '等级名称不能为空').max(32),
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_]+$/, '等级编码仅允许大写字母、数字与下划线'),
  discountBps: z.number().int().min(100).max(10000),
  minCompletedOrders: z.number().int().min(0).max(100000).default(1),
  minSpendCents: z.number().int().min(0).max(1_000_000_000).default(0),
  autoUpgradeEnabled: z.boolean().default(true),
  description: z.string().trim().max(120).nullable().optional(),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0)
});

const skuMemberPriceBody = z.object({
  skuId: z.number().int().positive(),
  memberLevelId: z.number().int().positive(),
  memberPriceCents: z.number().int().positive()
});

const assignUserMemberBody = z.object({
  memberLevelId: z.number().int().positive().nullable(),
  memberExpireAt: z.string().datetime().nullable().optional(),
  reason: z.string().trim().max(120).nullable().optional()
});

const memberListQuerySchema = z.object({
  filter: z.enum(['all', 'members', 'non_members', 'expired']).default('all'),
  levelId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/**
 * Register isolated Member Domain endpoints for both storefront buyers and RBAC-protected admins.
 */
export function registerMemberRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService,
  memberService: MemberService
): void {
  // Buyer: fetch live membership identity, trade stats, and next upgrade goal
  app.get('/api/member/me', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    return memberService.getBuyerMemberProfile(request.authUserId, new Date());
  });

  // ==========================================
  // Admin Member Level CRUD (members:manage)
  // ==========================================

  app.get(
    '/api/admin/member-levels',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async () => memberService.listMemberLevels()
  );

  app.post(
    '/api/admin/member-levels',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request, reply) => {
      const body = memberLevelBody.parse(request.body);
      const created = await memberService.createMemberLevel({
        ...body,
        description: body.description ?? null
      });
      return reply.status(201).send(created);
    }
  );

  app.put(
    '/api/admin/member-levels/:id',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = memberLevelBody.parse(request.body);
      return memberService.updateMemberLevel(params.id, {
        ...body,
        description: body.description ?? null
      });
    }
  );

  app.delete(
    '/api/admin/member-levels/:id',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      return memberService.deleteMemberLevel(params.id);
    }
  );

  // ==========================================
  // Admin Explicit SKU Member Price (members:manage)
  // ==========================================

  app.get(
    '/api/admin/member-prices',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async () => {
      return prisma.productSkuMemberPrice.findMany({
        include: {
          memberLevel: { select: { id: true, name: true, code: true } },
          sku: {
            select: {
              id: true,
              skuCode: true,
              specName: true,
              priceCents: true,
              product: { select: { id: true, title: true, coverUrl: true } }
            }
          }
        },
        orderBy: [{ id: 'desc' }]
      });
    }
  );

  app.put(
    '/api/admin/member-prices',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const body = skuMemberPriceBody.parse(request.body);
      const [sku, level] = await Promise.all([
        prisma.productSku.findUnique({ where: { id: body.skuId } }),
        prisma.memberLevel.findUnique({ where: { id: body.memberLevelId } })
      ]);
      if (!sku) throw new AppError(404, 'SKU_NOT_FOUND', '商品规格不存在');
      if (!level) throw new AppError(404, 'MEMBER_LEVEL_NOT_FOUND', '会员等级不存在');
      if (body.memberPriceCents >= sku.priceCents) {
        throw new AppError(400, 'INVALID_MEMBER_PRICE', '会员价必须低于商品规格原价');
      }

      return prisma.productSkuMemberPrice.upsert({
        where: {
          skuId_memberLevelId: { skuId: body.skuId, memberLevelId: body.memberLevelId }
        },
        update: { memberPriceCents: body.memberPriceCents },
        create: {
          skuId: body.skuId,
          memberLevelId: body.memberLevelId,
          memberPriceCents: body.memberPriceCents
        }
      });
    }
  );

  app.delete(
    '/api/admin/member-prices/:id',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const exists = await prisma.productSkuMemberPrice.findUnique({ where: { id: params.id } });
      if (!exists) throw new AppError(404, 'MEMBER_PRICE_NOT_FOUND', '会员专属价记录不存在');
      await prisma.productSkuMemberPrice.delete({ where: { id: params.id } });
      return { deleted: true, id: params.id };
    }
  );

  // Isolated lightweight SKU selector for operators who only hold members:manage
  app.get(
    '/api/admin/members/products',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async () => {
      return prisma.product.findMany({
        select: {
          id: true,
          title: true,
          status: true,
          coverUrl: true,
          skus: {
            select: {
              id: true,
              skuCode: true,
              specName: true,
              specImageUrl: true,
              priceCents: true,
              isActive: true
            },
            orderBy: { id: 'asc' }
          }
        },
        orderBy: [{ sortOrder: 'desc' }, { id: 'desc' }]
      });
    }
  );

  // ==========================================
  // Admin Member Account Ledger & Manual Adjustment
  // ==========================================

  app.get(
    '/api/admin/members',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const query = memberListQuerySchema.parse(request.query);
      return memberService.listMemberAccounts(query, new Date());
    }
  );

  app.put(
    '/api/admin/members/:userId',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      if (!request.authAdmin) throw new CriticalError('authAdmin missing');
      const params = z.object({ userId: z.coerce.number().int().positive() }).parse(request.params);
      const body = assignUserMemberBody.parse(request.body);
      return memberService.assignMemberManually({
        userId: params.userId,
        memberLevelId: body.memberLevelId,
        memberExpireAt: body.memberExpireAt ? new Date(body.memberExpireAt) : null,
        operatorAdminId: request.authAdmin.id,
        reason: body.reason ?? null
      });
    }
  );

  app.get(
    '/api/admin/members/:userId/logs',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      const params = z.object({ userId: z.coerce.number().int().positive() }).parse(request.params);
      return memberService.getUserMemberLogs(params.userId);
    }
  );

  app.post(
    '/api/admin/members/recalculate',
    { preHandler: authService.requireAdminPermission('members:manage') },
    async (request) => {
      if (!request.authAdmin) throw new CriticalError('authAdmin missing');
      return memberService.recalculateAllCompletedBuyers(request.authAdmin.id, new Date());
    }
  );
}
