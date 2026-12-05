import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { saveValidatedUploadedImage } from '../../lib/image-validation.js';
import { AuthService } from '../auth/auth.service.js';
import { StorefrontService } from './storefront.service.js';

const storefrontConfigBody = z.object({
  bannerEnabled: z.boolean(),
  bannerAutoplay: z.boolean(),
  bannerIntervalMs: z.number().int().min(1500).max(20000),
  showcaseEnabled: z.boolean(),
  showcaseTitle: z.string().trim().min(1, '橱窗标题不能为空').max(24),
  showcaseSubtitle: z.string().trim().max(40).default(''),
  showcaseSource: z.enum(['AUTO_FEATURED', 'MANUAL']),
  showcaseProductIds: z.array(z.number().int().positive()).max(30).default([]),
  showcaseColumns: z.union([z.literal(3), z.literal(4)]),
  showcaseLimit: z.number().int().min(4).max(24),
  feedEnabled: z.boolean(),
  feedTitle: z.string().trim().min(1, '商品列表标题不能为空').max(24),
  showSalesCount: z.boolean()
});

const homeBannerBody = z.object({
  title: z.string().trim().min(1, 'Banner 标题不能为空').max(40),
  subtitle: z.string().trim().max(80).nullable().optional(),
  badgeText: z.string().trim().max(16).nullable().optional(),
  imageUrl: z.string().trim().min(1, '请上传或填写 Banner 图片地址'),
  linkType: z.enum(['PRODUCT', 'COUPONS', 'NONE']).default('PRODUCT'),
  linkProductId: z.number().int().positive().nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).default(100),
  isActive: z.boolean().default(true)
});

/**
 * Register isolated Storefront Merchandising & Home Layout endpoints.
 */
export function registerStorefrontRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService,
  storefrontService: StorefrontService,
  config: AppConfig,
  uploadDir: string
): void {
  // Public storefront endpoint consumed by Mini Program Home page
  app.get('/api/home/showcase', async (request) => {
    const userId = authService.tryExtractOptionalUserId(request.headers.authorization);
    return storefrontService.getPublicHomeShowcase(userId);
  });

  // ==========================================
  // Admin Storefront Config & Banners (storefront:manage)
  // ==========================================

  app.get(
    '/api/admin/storefront/config',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async () => storefrontService.getStorefrontConfig()
  );

  app.put(
    '/api/admin/storefront/config',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async (request) => {
      const body = storefrontConfigBody.parse(request.body);
      return storefrontService.updateStorefrontConfig(body);
    }
  );

  app.get(
    '/api/admin/storefront/banners',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async () => storefrontService.listAdminBanners()
  );

  app.post(
    '/api/admin/storefront/banners',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async (request, reply) => {
      const body = homeBannerBody.parse(request.body);
      const created = await storefrontService.createHomeBanner(body);
      return reply.status(201).send(created);
    }
  );

  app.put(
    '/api/admin/storefront/banners/:id',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = homeBannerBody.parse(request.body);
      return storefrontService.updateHomeBanner(params.id, body);
    }
  );

  app.delete(
    '/api/admin/storefront/banners/:id',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      return storefrontService.deleteHomeBanner(params.id);
    }
  );

  // Isolated lightweight product catalog selector for operators who hold storefront:manage
  app.get(
    '/api/admin/storefront/products',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async () => {
      return prisma.product.findMany({
        where: { status: 'ON_SALE', category: { isActive: true } },
        select: {
          id: true,
          title: true,
          subtitle: true,
          coverUrl: true,
          status: true,
          isFeatured: true,
          salesCount: true,
          sortOrder: true,
          skus: {
            where: { isActive: true },
            select: {
              id: true,
              skuCode: true,
              specName: true,
              specImageUrl: true,
              priceCents: true
            },
            orderBy: { priceCents: 'asc' }
          }
        },
        orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'desc' }, { id: 'desc' }]
      });
    }
  );

  // Isolated image upload for banner artwork under storefront:manage
  app.post(
    '/api/admin/storefront/upload',
    { preHandler: authService.requireAdminPermission('storefront:manage') },
    async (request) => {
      const file = await request.file();
      if (!file) {
        throw new AppError(400, 'FILE_REQUIRED', '请上传 Banner 图片文件');
      }
      const buffer = await file.toBuffer();
      return saveValidatedUploadedImage(file.filename, buffer, uploadDir, config.baseUrl);
    }
  );
}
