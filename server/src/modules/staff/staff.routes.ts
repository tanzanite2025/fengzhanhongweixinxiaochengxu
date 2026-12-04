import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError, CriticalError } from '../../lib/errors.js';
import { parseStringArrayJson } from '../../lib/json.js';
import { AuthService } from '../auth/auth.service.js';
import type { OrderService } from '../order/order.service.js';
import { EXPRESS_COMPANIES } from '../wechat-shipping/wechat-shipping.service.js';

const shipOrderBody = z.object({
  expressCompanyCode: z.string().trim().min(1, '请选择快递公司'),
  trackingNumber: z
    .string()
    .trim()
    .min(5, '快递单号至少5位')
    .max(64, '快递单号过长')
    .refine((val) => !/\s/.test(val), '快递单号不能包含空格或换行')
});

/**
 * Register Mini Program staff binding, QR web-login authorization,
 * and RBAC-isolated mobile workbench routes.
 */
export function registerStaffRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService,
  orderService: OrderService
): void {
  // Buyer checks whether their WeChat account is bound to an AdminUser
  app.get('/api/staff/profile', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const staff = await prisma.adminUser.findUnique({
      where: { boundUserId: request.authUserId },
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        permissions: true,
        isActive: true,
        boundAt: true
      }
    });

    if (!staff) {
      return { isBound: false, staff: null };
    }
    return {
      isBound: true,
      staff: {
        id: staff.id,
        username: staff.username,
        displayName: staff.displayName,
        role: staff.role,
        isActive: staff.isActive,
        boundAt: staff.boundAt,
        permissions: parseStringArrayJson(staff.permissions, `AdminUser(${staff.id}).permissions`)
      }
    };
  });

  // Mini Program user binds to an AdminUser via one-time BIND token (QR or manual code)
  app.post('/api/staff/bind', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) throw new CriticalError('authUserId missing');
    const userId = request.authUserId;
    const body = z.object({ scene: z.string().trim().min(1, '请输入或扫描绑定码') }).parse(request.body);
    const raw = body.scene.trim().toUpperCase();
    const normalizedScene = raw.startsWith('BIND:') ? raw : `BIND:${raw}`;
    const now = new Date();

    return prisma.$transaction(async (tx) => {
      const claimed = await tx.adminWechatSession.updateMany({
        where: {
          scene: normalizedScene,
          kind: 'BIND',
          status: 'PENDING',
          expiresAt: { gt: now }
        },
        data: { status: 'CONSUMED', confirmedByUserId: userId }
      });
      if (claimed.count !== 1) {
        throw new AppError(400, 'INVALID_BIND_TOKEN', '绑定码无效或已过期，请在后台重新生成');
      }

      const session = await tx.adminWechatSession.findUniqueOrThrow({
        where: { scene: normalizedScene },
        select: { targetAdminId: true }
      });
      if (!session.targetAdminId) {
        throw new CriticalError('BIND session missing targetAdminId');
      }

      const [user, targetAdmin, existingBound] = await Promise.all([
        tx.user.findUnique({
          where: { id: userId },
          select: { id: true, openId: true, nickname: true }
        }),
        tx.adminUser.findUnique({
          where: { id: session.targetAdminId },
          select: { id: true, username: true, displayName: true, isActive: true }
        }),
        tx.adminUser.findUnique({
          where: { boundUserId: userId },
          select: { id: true, displayName: true }
        })
      ]);

      if (!user) throw new AppError(404, 'USER_NOT_FOUND', '微信用户不存在');
      if (!targetAdmin || !targetAdmin.isActive) {
        throw new AppError(400, 'ACCOUNT_DISABLED', '目标操作员账号不存在或已禁用');
      }
      if (existingBound && existingBound.id !== targetAdmin.id) {
        throw new AppError(
          409,
          'WECHAT_ALREADY_BOUND',
          `当前微信已绑定操作员「${existingBound.displayName}」，请先在后台解绑后再绑定新账号`
        );
      }

      const updated = await tx.adminUser.update({
        where: { id: targetAdmin.id },
        data: {
          boundUserId: user.id,
          boundWechatOpenId: user.openId,
          boundWechatNickname: user.nickname ?? null,
          boundAt: now
        },
        select: { id: true, username: true, displayName: true, permissions: true }
      });

      return {
        success: true,
        staff: {
          id: updated.id,
          username: updated.username,
          displayName: updated.displayName,
          permissions: parseStringArrayJson(
            updated.permissions,
            `AdminUser(${updated.id}).permissions`
          )
        }
      };
    });
  });

  // Bound staff inspects a web login QR session before confirming
  app.get(
    '/api/staff/qr-login/inspect',
    { preHandler: authService.requireStaffPermission() },
    async (request) => {
      if (!request.authStaff) throw new CriticalError('authStaff missing');
      const query = z.object({ scene: z.string().trim().min(1) }).parse(request.query);
      const raw = query.scene.trim().toUpperCase();
      const normalizedScene = raw.startsWith('LOGIN:') ? raw : `LOGIN:${raw}`;
      const now = new Date();

      const session = await prisma.adminWechatSession.findUnique({
        where: { scene: normalizedScene }
      });
      if (!session || session.kind !== 'WEB_LOGIN') {
        throw new AppError(404, 'QR_SESSION_NOT_FOUND', '网页登录授权码不存在');
      }
      if (session.status !== 'PENDING' || session.expiresAt.getTime() <= now.getTime()) {
        throw new AppError(400, 'QR_SESSION_EXPIRED', '该登录二维码已过期或已使用，请在电脑端刷新');
      }

      return {
        scene: session.scene,
        expiresAt: session.expiresAt.toISOString(),
        staff: {
          id: request.authStaff.id,
          username: request.authStaff.username,
          displayName: request.authStaff.displayName
        }
      };
    }
  );

  // Bound staff confirms web admin QR login
  app.post(
    '/api/staff/qr-login/confirm',
    { preHandler: authService.requireStaffPermission() },
    async (request) => {
      if (!request.authStaff || !request.authUserId) {
        throw new CriticalError('authStaff or authUserId missing');
      }
      const body = z.object({ scene: z.string().trim().min(1) }).parse(request.body);
      const raw = body.scene.trim().toUpperCase();
      const normalizedScene = raw.startsWith('LOGIN:') ? raw : `LOGIN:${raw}`;
      const now = new Date();

      const updated = await prisma.adminWechatSession.updateMany({
        where: {
          scene: normalizedScene,
          kind: 'WEB_LOGIN',
          status: 'PENDING',
          expiresAt: { gt: now }
        },
        data: {
          status: 'CONFIRMED',
          targetAdminId: request.authStaff.id,
          confirmedByUserId: request.authUserId
        }
      });

      if (updated.count !== 1) {
        throw new AppError(400, 'QR_SESSION_EXPIRED', '二维码已失效或已被使用，请刷新网页端二维码');
      }
      return { success: true };
    }
  );

  // Staff mobile workbench: dashboard (strictly gated by dashboard:view)
  app.get(
    '/api/staff/dashboard',
    { preHandler: authService.requireStaffPermission('dashboard:view') },
    async () => {
      const [
        totalOrders,
        pendingShipmentCount,
        pendingAfterSalesCount,
        shippingSyncFailedCount,
        paidOrders
      ] = await Promise.all([
        prisma.order.count(),
        prisma.order.count({ where: { status: 'PENDING_SHIPMENT' } }),
        prisma.afterSaleOrder.count({ where: { status: 'PENDING_REVIEW' } }),
        prisma.order.count({ where: { wechatShippingSyncStatus: 'FAILED' } }),
        prisma.order.aggregate({
          where: { status: { in: ['PENDING_SHIPMENT', 'SHIPPED', 'COMPLETED'] } },
          _sum: { totalAmountCents: true }
        })
      ]);

      return {
        totalOrders,
        pendingShipmentCount,
        pendingAfterSalesCount,
        shippingSyncFailedCount,
        gmvCents: paidOrders._sum.totalAmountCents ?? 0
      };
    }
  );

  // Staff mobile workbench: orders & shipping (strictly gated by orders:manage)
  app.get(
    '/api/staff/express-companies',
    { preHandler: authService.requireStaffPermission('orders:manage') },
    async () => EXPRESS_COMPANIES
  );

  app.get(
    '/api/staff/orders',
    { preHandler: authService.requireStaffPermission('orders:manage') },
    async (request) => {
      const query = z
        .object({
          status: z.string().default('PENDING_SHIPMENT'),
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(50).default(20)
        })
        .parse(request.query);

      const where = query.status && query.status !== 'ALL' ? { status: query.status } : {};
      const [total, items] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          include: { items: true },
          orderBy: { id: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize
        })
      ]);

      return { total, page: query.page, pageSize: query.pageSize, items };
    }
  );

  app.post(
    '/api/staff/orders/:id/ship',
    { preHandler: authService.requireStaffPermission('orders:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = shipOrderBody.parse(request.body);
      return orderService.shipOrder(params.id, body.expressCompanyCode, body.trackingNumber);
    }
  );

  // Staff mobile workbench: pending after-sales overview (strictly gated by after_sales:manage)
  app.get(
    '/api/staff/after-sales',
    { preHandler: authService.requireStaffPermission('after_sales:manage') },
    async () => {
      return prisma.afterSaleOrder.findMany({
        include: {
          order: { select: { orderNo: true, totalAmountCents: true } }
        },
        orderBy: { id: 'desc' },
        take: 30
      });
    }
  );
}
