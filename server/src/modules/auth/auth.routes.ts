import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError, CriticalError } from '../../lib/errors.js';
import { parseStringArrayJson } from '../../lib/json.js';
import { ALL_ADMIN_PERMISSIONS, AuthService } from './auth.service.js';

const strongPasswordSchema = z
  .string()
  .min(8, '密码长度至少 8 位')
  .max(64, '密码长度不能超过 64 位')
  .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, '密码必须同时包含字母和数字');

const wechatLoginBody = z.object({
  code: z.string().min(1, '登录 code 不能为空')
});

const updateProfileBody = z.object({
  nickname: z.string().min(1).max(32).optional(),
  avatarUrl: z.string().url().optional()
});

const adminLoginBody = z.object({
  username: z.string().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码')
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: strongPasswordSchema
});

const resetPasswordBody = z.object({
  newPassword: strongPasswordSchema
});

const createAdminBody = z.object({
  username: z
    .string()
    .trim()
    .min(3, '账号至少 3 位')
    .max(32, '账号不能超过 32 位')
    .regex(/^[a-zA-Z0-9_.-]+$/, '账号仅支持字母、数字、下划线或点'),
  password: strongPasswordSchema,
  displayName: z.string().trim().min(1, '请输入显示姓名').max(32),
  role: z.enum(['SUPER_ADMIN', 'OPERATOR']),
  permissions: z.array(z.enum(ALL_ADMIN_PERMISSIONS)).min(1, '至少勾选一项权限')
});

const updatePermissionsBody = z.object({
  permissions: z.array(z.enum(ALL_ADMIN_PERMISSIONS)),
  isActive: z.boolean()
});

/**
 * Register authentication and admin RBAC matrix routes.
 */
export function registerAuthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService
): void {
  app.post('/api/auth/wechat-login', async (request) => {
    const body = wechatLoginBody.parse(request.body);
    return authService.wechatLogin(body.code);
  });

  app.get('/api/auth/me', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) {
      throw new CriticalError('authUserId missing after requireUserAuth');
    }
    const user = await prisma.user.findUnique({
      where: { id: request.authUserId },
      select: { id: true, nickname: true, avatarUrl: true, phone: true, createdAt: true }
    });
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
    }
    return user;
  });

  app.put('/api/auth/me', { preHandler: authService.requireUserAuth }, async (request) => {
    if (!request.authUserId) {
      throw new CriticalError('authUserId missing after requireUserAuth');
    }
    const body = updateProfileBody.parse(request.body);
    return prisma.user.update({
      where: { id: request.authUserId },
      data: {
        ...(body.nickname !== undefined ? { nickname: body.nickname } : {}),
        ...(body.avatarUrl !== undefined ? { avatarUrl: body.avatarUrl } : {})
      },
      select: { id: true, nickname: true, avatarUrl: true, phone: true }
    });
  });

  app.post('/api/admin/auth/login', async (request) => {
    const body = adminLoginBody.parse(request.body);
    return authService.adminLogin(body.username, body.password);
  });

  // Web admin QR login: initiate temporary 5-minute session
  app.post('/api/admin/auth/qr-login/init', async (_request, reply) => {
    const scene = `LOGIN:${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await prisma.adminWechatSession.create({
      data: {
        scene,
        kind: 'WEB_LOGIN',
        status: 'PENDING',
        expiresAt
      }
    });
    return reply.status(201).send({ scene, expiresAt: expiresAt.toISOString() });
  });

  // Web admin QR login: poll status without exposing user data
  app.get('/api/admin/auth/qr-login/status', async (request) => {
    const query = z.object({ scene: z.string().trim().min(1) }).parse(request.query);
    const session = await prisma.adminWechatSession.findUnique({
      where: { scene: query.scene }
    });
    if (!session || session.kind !== 'WEB_LOGIN') {
      throw new AppError(404, 'QR_SESSION_NOT_FOUND', '扫码会话不存在');
    }
    const now = new Date();
    if (session.status === 'PENDING' && session.expiresAt.getTime() <= now.getTime()) {
      await prisma.adminWechatSession.update({
        where: { id: session.id },
        data: { status: 'EXPIRED' }
      });
      return { status: 'EXPIRED', expiresAt: session.expiresAt.toISOString() };
    }
    return { status: session.status, expiresAt: session.expiresAt.toISOString() };
  });

  // Web admin QR login: exchange confirmed session for ADMIN JWT (returns only { token, adminId })
  app.post('/api/admin/auth/qr-login/exchange', async (request) => {
    const body = z.object({ scene: z.string().trim().min(1) }).parse(request.body);
    const now = new Date();

    const admin = await prisma.$transaction(async (tx) => {
      const claimed = await tx.adminWechatSession.updateMany({
        where: {
          scene: body.scene,
          kind: 'WEB_LOGIN',
          status: 'CONFIRMED',
          expiresAt: { gt: now }
        },
        data: { status: 'CONSUMED' }
      });
      if (claimed.count !== 1) {
        throw new AppError(400, 'QR_SESSION_INVALID', '二维码未授权、已失效或已被使用，请刷新重试');
      }

      const session = await tx.adminWechatSession.findUniqueOrThrow({
        where: { scene: body.scene },
        select: { targetAdminId: true, confirmedByUserId: true }
      });
      if (!session.targetAdminId || !session.confirmedByUserId) {
        throw new AppError(400, 'QR_SESSION_INVALID', '扫码授权信息不完整');
      }

      const target = await tx.adminUser.findUnique({
        where: { id: session.targetAdminId },
        select: { id: true, passwordHash: true, isActive: true, boundUserId: true }
      });
      if (!target || !target.isActive) {
        throw new AppError(403, 'ACCOUNT_DISABLED', '该操作员账号已被禁用或不存在');
      }
      if (target.boundUserId !== session.confirmedByUserId) {
        throw new AppError(403, 'STAFF_BINDING_CHANGED', '微信绑定关系已变更，请重新扫码授权');
      }
      return target;
    });

    return authService.issueAdminToken(admin);
  });

  app.get(
    '/api/admin/auth/me',
    { preHandler: authService.requireAdminPermission() },
    async (request) => {
      if (!request.authAdmin) {
        throw new CriticalError('authAdmin missing after requireAdminPermission');
      }
      return {
        ...request.authAdmin,
        allPermissions: ALL_ADMIN_PERMISSIONS
      };
    }
  );

  app.post(
    '/api/admin/auth/change-password',
    { preHandler: authService.requireAdminPermission() },
    async (request) => {
      if (!request.authAdmin) {
        throw new CriticalError('authAdmin missing after requireAdminPermission');
      }
      const body = changePasswordBody.parse(request.body);
      if (body.currentPassword === body.newPassword) {
        throw new AppError(400, 'SAME_PASSWORD', '新密码不能与当前密码相同');
      }

      const admin = await prisma.adminUser.findUnique({
        where: { id: request.authAdmin.id },
        select: { id: true, passwordHash: true }
      });
      if (!admin) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', '管理员账号不存在');
      }

      const valid = await bcrypt.compare(body.currentPassword, admin.passwordHash);
      if (!valid) {
        throw new AppError(400, 'INVALID_CURRENT_PASSWORD', '当前密码不正确');
      }

      const nextHash = await bcrypt.hash(body.newPassword, 10);
      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { passwordHash: nextHash }
      });

      return { success: true };
    }
  );

  app.get(
    '/api/admin/users',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async () => {
      const admins = await prisma.adminUser.findMany({
        orderBy: { id: 'asc' },
        select: {
          id: true,
          username: true,
          displayName: true,
          role: true,
          permissions: true,
          isActive: true,
          boundUserId: true,
          boundWechatOpenId: true,
          boundWechatNickname: true,
          boundAt: true,
          createdAt: true
        }
      });
      return admins.map((a) => ({
        ...a,
        permissions: parseStringArrayJson(a.permissions, `AdminUser(${a.id}).permissions`)
      }));
    }
  );

  app.post(
    '/api/admin/users',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async (request, reply) => {
      const body = createAdminBody.parse(request.body);
      const exists = await prisma.adminUser.findUnique({ where: { username: body.username } });
      if (exists) {
        throw new AppError(409, 'USERNAME_EXISTS', '该管理员账号已存在');
      }
      const passwordHash = await bcrypt.hash(body.password, 10);
      const created = await prisma.adminUser.create({
        data: {
          username: body.username,
          passwordHash,
          displayName: body.displayName,
          role: body.role,
          permissions: JSON.stringify(body.permissions),
          isActive: true
        },
        select: {
          id: true,
          username: true,
          displayName: true,
          role: true,
          permissions: true,
          isActive: true,
          boundUserId: true,
          boundWechatOpenId: true,
          boundWechatNickname: true,
          boundAt: true
        }
      });
      return reply.status(201).send({
        ...created,
        permissions: parseStringArrayJson(created.permissions, `AdminUser(${created.id}).permissions`)
      });
    }
  );

  // Admin: reset operator password (invalidates previous tokens immediately via passwordFingerprint)
  app.put(
    '/api/admin/users/:id/reset-password',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = resetPasswordBody.parse(request.body);
      const target = await prisma.adminUser.findUnique({ where: { id: params.id } });
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', '管理员不存在');
      }
      const nextHash = await bcrypt.hash(body.newPassword, 10);
      await prisma.adminUser.update({
        where: { id: params.id },
        data: { passwordHash: nextHash }
      });
      return { success: true };
    }
  );

  // Admin: generate one-time 5-minute WeChat Mini Program binding token for an operator
  app.post(
    '/api/admin/users/:id/wechat-bind-token',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async (request, reply) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const target = await prisma.adminUser.findUnique({
        where: { id: params.id },
        select: { id: true, username: true, displayName: true, isActive: true }
      });
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', '管理员不存在');
      }
      if (!target.isActive) {
        throw new AppError(400, 'ACCOUNT_DISABLED', '已禁用的操作员不可生成微信绑定码');
      }

      const scene = `BIND:${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      const expiresAt = new Date(Date.now() + 5 * 60_000);

      await prisma.$transaction(async (tx) => {
        await tx.adminWechatSession.updateMany({
          where: { kind: 'BIND', targetAdminId: target.id, status: 'PENDING' },
          data: { status: 'CANCELLED' }
        });
        await tx.adminWechatSession.create({
          data: {
            scene,
            kind: 'BIND',
            status: 'PENDING',
            targetAdminId: target.id,
            expiresAt
          }
        });
      });

      return reply.status(201).send({
        scene,
        expiresAt: expiresAt.toISOString(),
        targetAdmin: { id: target.id, username: target.username, displayName: target.displayName }
      });
    }
  );

  // Admin: unbind WeChat from an operator
  app.delete(
    '/api/admin/users/:id/wechat-bind',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const target = await prisma.adminUser.findUnique({ where: { id: params.id } });
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', '管理员不存在');
      }

      await prisma.$transaction(async (tx) => {
        await tx.adminUser.update({
          where: { id: params.id },
          data: {
            boundUserId: null,
            boundWechatOpenId: null,
            boundWechatNickname: null,
            boundAt: null
          }
        });
        await tx.adminWechatSession.updateMany({
          where: { targetAdminId: params.id, status: { in: ['PENDING', 'CONFIRMED'] } },
          data: { status: 'CANCELLED' }
        });
      });

      return { success: true };
    }
  );

  app.put(
    '/api/admin/users/:id/permissions',
    { preHandler: authService.requireAdminPermission('admin_users:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = updatePermissionsBody.parse(request.body);
      const target = await prisma.adminUser.findUnique({ where: { id: params.id } });
      if (!target) {
        throw new AppError(404, 'ADMIN_NOT_FOUND', '管理员不存在');
      }
      if (request.authAdmin?.id === params.id && !body.isActive) {
        throw new AppError(400, 'CANNOT_DISABLE_SELF', '不能禁用当前登录账号');
      }
      if (
        request.authAdmin?.id === params.id &&
        !body.permissions.includes('admin_users:manage')
      ) {
        throw new AppError(400, 'CANNOT_REVOKE_OWN_ADMIN_PERM', '不能取消当前登录账号的角色权限矩阵权限');
      }

      const willRemainMatrixAdmin = body.isActive && body.permissions.includes('admin_users:manage');
      if (!willRemainMatrixAdmin) {
        const otherActiveAdmins = await prisma.adminUser.findMany({
          where: { isActive: true, id: { not: params.id } },
          select: { id: true, permissions: true }
        });
        const hasOtherMatrixAdmin = otherActiveAdmins.some((a) =>
          parseStringArrayJson(a.permissions, `AdminUser(${a.id}).permissions`).includes(
            'admin_users:manage'
          )
        );
        if (!hasOtherMatrixAdmin) {
          throw new AppError(
            400,
            'LAST_MATRIX_ADMIN_REQUIRED',
            '系统必须保留至少一个活跃的权限矩阵管理员'
          );
        }
      }

      const updated = await prisma.adminUser.update({
        where: { id: params.id },
        data: {
          permissions: JSON.stringify(body.permissions),
          isActive: body.isActive
        },
        select: {
          id: true,
          username: true,
          displayName: true,
          role: true,
          permissions: true,
          isActive: true
        }
      });

      return {
        ...updated,
        permissions: parseStringArrayJson(updated.permissions, `AdminUser(${updated.id}).permissions`)
      };
    }
  );
}
