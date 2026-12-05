import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { saveValidatedUploadedImage } from '../../lib/image-validation.js';
import { parseStringArrayJson } from '../../lib/json.js';
import { AuthService } from '../auth/auth.service.js';
import { PricingService } from '../promotion/pricing.service.js';

const categoryBody = z.object({
  name: z.string().min(1).max(32),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true)
});

const skuInputSchema = z.object({
  id: z.number().int().positive().optional(),
  skuCode: z.string().trim().max(64).optional().default(''),
  specName: z.string().min(1).max(64),
  specImageUrl: z.string().min(1).nullable().optional(),
  priceCents: z.number().int().positive(),
  costPriceCents: z.number().int().min(0).nullable().optional(),
  originalPriceCents: z.number().int().positive().nullable().optional(),
  stock: z.number().int().min(0),
  isActive: z.boolean().default(true)
});

const productBody = z
  .object({
    categoryId: z.number().int().positive(),
    shippingRuleId: z.number().int().positive(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(200).nullable().optional(),
    coverUrl: z.string().min(1),
    galleryUrls: z.array(z.string().min(1)).default([]),
    descriptionHtml: z.string().default(''),
    status: z.enum(['ON_SALE', 'OFF_SALE']).default('ON_SALE'),
    isFeatured: z.boolean().default(false),
    sortOrder: z.number().int().default(0),
    skus: z.array(skuInputSchema).min(1, '至少需要配置一个 SKU 规格')
  })
  .superRefine((data, ctx) => {
    if (data.status === 'ON_SALE' && !data.skus.some((s) => s.isActive)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['skus'],
        message: '上架商品至少需要启用一个 SKU 规格'
      });
    }
  });

function formatProduct(product: {
  id: number;
  categoryId: number;
  shippingRuleId: number;
  title: string;
  subtitle: string | null;
  coverUrl: string;
  galleryUrls: string;
  descriptionHtml: string;
  status: string;
  isFeatured: boolean;
  sortOrder: number;
  salesCount: number;
  createdAt: Date;
  updatedAt: Date;
  category?: { id: number; name: string };
  shippingRule?: {
    id: number;
    name: string;
    baseFeeCents: number;
    extraItemFeeCents: number;
    freeThresholdCents: number | null;
    excludedProvinces: string;
  };
  skus: Array<{
    id: number;
    productId: number;
    skuCode: string;
    specName: string;
    specImageUrl: string | null;
    priceCents: number;
    costPriceCents: number | null;
    originalPriceCents: number | null;
    stock: number;
    isActive: boolean;
  }>;
}) {
  return {
    ...product,
    galleryUrls: parseStringArrayJson(product.galleryUrls, `Product(${product.id}).galleryUrls`),
    shippingRule: product.shippingRule
      ? {
          ...product.shippingRule,
          excludedProvinces: parseStringArrayJson(
            product.shippingRule.excludedProvinces,
            `ShippingRule(${product.shippingRule.id}).excludedProvinces`
          )
        }
      : undefined
  };
}

/**
 * Register storefront & admin category/product/upload routes.
 */
export function registerProductRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService,
  config: AppConfig,
  uploadDir: string,
  pricingService: PricingService = new PricingService(prisma)
): void {
  const attachPricing = async <T extends ReturnType<typeof formatProduct>>(
    products: T[],
    authHeader: string | undefined
  ) => {
    const userId = authService.tryExtractOptionalUserId(authHeader);
    const allSkus = products.flatMap((p) =>
      p.skus.map((s) => ({ id: s.id, productId: s.productId, priceCents: s.priceCents }))
    );
    const priceMap = await pricingService.resolveSkuPrices(allSkus, userId);

    return products.map((p) => ({
      ...p,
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
    }));
  };

  // Public storefront: categories
  app.get('/api/categories', async () => {
    return prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }]
    });
  });

  // Public storefront: product list
  app.get('/api/products', async (request) => {
    const query = z
      .object({
        categoryId: z.coerce.number().int().positive().optional(),
        keyword: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20)
      })
      .parse(request.query);

    const where = {
      status: 'ON_SALE',
      category: { isActive: true },
      skus: { some: { isActive: true } },
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.keyword && query.keyword.trim().length > 0
        ? {
            OR: [
              { title: { contains: query.keyword.trim() } },
              { subtitle: { contains: query.keyword.trim() } }
            ]
          }
        : {})
    };

    const [total, list] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true } },
          skus: { where: { isActive: true }, orderBy: { priceCents: 'asc' } }
        },
        orderBy: [{ sortOrder: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize
      })
    ]);

    const formatted = await attachPricing(list.map(formatProduct), request.headers.authorization);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: formatted
    };
  });

  // Public storefront: product detail
  app.get('/api/products/:id', async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const product = await prisma.product.findFirst({
      where: {
        id: params.id,
        status: 'ON_SALE',
        category: { isActive: true },
        skus: { some: { isActive: true } }
      },
      include: {
        category: { select: { id: true, name: true } },
        shippingRule: true,
        skus: { where: { isActive: true }, orderBy: { id: 'asc' } }
      }
    });

    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', '商品不存在或已下架');
    }
    const [withPricing] = await attachPricing([formatProduct(product)], request.headers.authorization);
    return withPricing;
  });

  // Admin: categories CRUD
  app.get(
    '/api/admin/categories',
    { preHandler: authService.requireAdminPermission('categories:manage') },
    async () => {
      return prisma.category.findMany({ orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }] });
    }
  );

  app.post(
    '/api/admin/categories',
    { preHandler: authService.requireAdminPermission('categories:manage') },
    async (request, reply) => {
      const body = categoryBody.parse(request.body);
      const exists = await prisma.category.findUnique({ where: { name: body.name } });
      if (exists) {
        throw new AppError(409, 'CATEGORY_EXISTS', '分类名称已存在');
      }
      const created = await prisma.category.create({ data: body });
      return reply.status(201).send(created);
    }
  );

  app.put(
    '/api/admin/categories/:id',
    { preHandler: authService.requireAdminPermission('categories:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = categoryBody.parse(request.body);
      const exists = await prisma.category.findUnique({ where: { id: params.id } });
      if (!exists) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', '分类不存在');
      }
      return prisma.category.update({ where: { id: params.id }, data: body });
    }
  );

  app.delete(
    '/api/admin/categories/:id',
    { preHandler: authService.requireAdminPermission('categories:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const count = await prisma.product.count({ where: { categoryId: params.id } });
      if (count > 0) {
        throw new AppError(400, 'CATEGORY_IN_USE', '该分类下仍有商品，不能删除');
      }
      await prisma.category.delete({ where: { id: params.id } });
      return { success: true };
    }
  );

  // Admin: products metadata options (decoupled from shipping:manage / categories:manage permissions)
  app.get(
    '/api/admin/products/meta',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async () => {
      const [categories, shippingRules] = await Promise.all([
        prisma.category.findMany({ orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }] }),
        prisma.shippingRule.findMany({ orderBy: { id: 'asc' } })
      ]);
      return {
        categories,
        shippingRules: shippingRules.map((r) => ({
          ...r,
          excludedProvinces: parseStringArrayJson(
            r.excludedProvinces,
            `ShippingRule(${r.id}).excludedProvinces`
          )
        }))
      };
    }
  );

  // Admin: products CRUD (with computed SKU priceMatrix from PricingService)
  app.get(
    '/api/admin/products',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async () => {
      const list = await prisma.product.findMany({
        include: {
          category: { select: { id: true, name: true } },
          shippingRule: true,
          skus: { orderBy: { id: 'asc' } }
        },
        orderBy: [{ sortOrder: 'desc' }, { id: 'desc' }]
      });

      const allSkus = list.flatMap((p) =>
        p.skus.map((s) => ({
          id: s.id,
          productId: s.productId,
          priceCents: s.priceCents,
          costPriceCents: s.costPriceCents
        }))
      );
      const matrixMap = await pricingService.buildAdminSkuPriceMatrix(allSkus);

      return list.map((p) => {
        const base = formatProduct(p);
        return {
          ...base,
          skus: base.skus.map((s) => ({
            ...s,
            priceMatrix: matrixMap.get(s.id) ?? null
          }))
        };
      });
    }
  );

  const assertRefsExist = async (categoryId: number, shippingRuleId: number) => {
    const [category, shippingRule] = await Promise.all([
      prisma.category.findUnique({ where: { id: categoryId } }),
      prisma.shippingRule.findUnique({ where: { id: shippingRuleId } })
    ]);
    if (!category) throw new AppError(400, 'CATEGORY_NOT_FOUND', '所选商品分类不存在');
    if (!shippingRule) throw new AppError(400, 'SHIPPING_RULE_NOT_FOUND', '所选运费模板不存在');
  };

  type ProductTx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

  const generateUniqueSkuCode = async (
    tx: ProductTx,
    productId: number,
    startSeq: number,
    reserved: Set<string>,
    excludeSkuId?: number
  ): Promise<string> => {
    let seq = Math.max(1, startSeq);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const candidate = `P${productId}-S${String(seq).padStart(2, '0')}`;
      if (!reserved.has(candidate)) {
        const hit = await tx.productSku.findUnique({
          where: { skuCode: candidate },
          select: { id: true }
        });
        if (!hit || hit.id === excludeSkuId) {
          reserved.add(candidate);
          return candidate;
        }
      }
      seq += 1;
    }
    const fallback = `P${productId}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    reserved.add(fallback);
    return fallback;
  };

  const resolveAndAssertUniqueSkuCodes = async (
    tx: ProductTx,
    productId: number,
    skus: Array<z.infer<typeof skuInputSchema>>
  ): Promise<string[]> => {
    const seen = new Set<string>();
    const nonEmpty: Array<{ id?: number; code: string }> = [];

    for (const s of skus) {
      const code = s.skuCode.trim();
      if (!code) continue;
      if (seen.has(code)) {
        throw new AppError(
          400,
          'DUPLICATE_SKU_CODE',
          `当前商品中存在重复的 SKU 编码「${code}」，请修改后重试`
        );
      }
      seen.add(code);
      nonEmpty.push({ id: s.id, code });
    }

    if (nonEmpty.length > 0) {
      const conflicts = await tx.productSku.findMany({
        where: { skuCode: { in: nonEmpty.map((x) => x.code) } },
        select: {
          id: true,
          skuCode: true,
          specName: true,
          product: { select: { title: true } }
        }
      });
      const conflictByCode = new Map(conflicts.map((c) => [c.skuCode, c]));
      for (const item of nonEmpty) {
        const hit = conflictByCode.get(item.code);
        if (hit && hit.id !== item.id) {
          throw new AppError(
            409,
            'SKU_CODE_EXISTS',
            `SKU 编码「${item.code}」已被商品「${hit.product.title} (${hit.specName})」占用，请更换其他编码`
          );
        }
      }
    }

    const reserved = new Set<string>(seen);
    const resolved: string[] = [];
    for (let i = 0; i < skus.length; i += 1) {
      const code = skus[i]!.skuCode.trim();
      if (code) {
        resolved.push(code);
      } else {
        resolved.push(await generateUniqueSkuCode(tx, productId, i + 1, reserved, skus[i]!.id));
      }
    }
    return resolved;
  };

  app.post(
    '/api/admin/products',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async (request, reply) => {
      const body = productBody.parse(request.body);
      await assertRefsExist(body.categoryId, body.shippingRuleId);

      const created = await prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            categoryId: body.categoryId,
            shippingRuleId: body.shippingRuleId,
            title: body.title,
            subtitle: body.subtitle ?? null,
            coverUrl: body.coverUrl,
            galleryUrls: JSON.stringify(body.galleryUrls),
            descriptionHtml: body.descriptionHtml,
            status: body.status,
            isFeatured: body.isFeatured,
            sortOrder: body.sortOrder
          }
        });

        const resolvedCodes = await resolveAndAssertUniqueSkuCodes(tx, product.id, body.skus);
        for (let i = 0; i < body.skus.length; i += 1) {
          const sku = body.skus[i]!;
          await tx.productSku.create({
            data: {
              productId: product.id,
              skuCode: resolvedCodes[i]!,
              specName: sku.specName,
              specImageUrl: sku.specImageUrl ?? null,
              priceCents: sku.priceCents,
              costPriceCents: sku.costPriceCents ?? null,
              originalPriceCents: sku.originalPriceCents ?? null,
              stock: sku.stock,
              isActive: sku.isActive
            }
          });
        }

        return tx.product.findUniqueOrThrow({
          where: { id: product.id },
          include: {
            category: { select: { id: true, name: true } },
            shippingRule: true,
            skus: { orderBy: { id: 'asc' } }
          }
        });
      });

      return reply.status(201).send(formatProduct(created));
    }
  );

  app.put(
    '/api/admin/products/:id',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = productBody.parse(request.body);

      const existing = await prisma.product.findUnique({
        where: { id: params.id },
        include: { skus: true }
      });
      if (!existing) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', '商品不存在');
      }
      await assertRefsExist(body.categoryId, body.shippingRuleId);

      const existingSkuIds = new Set(existing.skus.map((s) => s.id));
      for (const sku of body.skus) {
        if (sku.id !== undefined && !existingSkuIds.has(sku.id)) {
          throw new AppError(
            400,
            'INVALID_SKU_ID',
            `SKU #${sku.id} 不属于当前商品，拒绝跨商品修改`
          );
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: params.id },
          data: {
            categoryId: body.categoryId,
            shippingRuleId: body.shippingRuleId,
            title: body.title,
            subtitle: body.subtitle ?? null,
            coverUrl: body.coverUrl,
            galleryUrls: JSON.stringify(body.galleryUrls),
            descriptionHtml: body.descriptionHtml,
            status: body.status,
            isFeatured: body.isFeatured,
            sortOrder: body.sortOrder
          }
        });

        const resolvedCodes = await resolveAndAssertUniqueSkuCodes(tx, params.id, body.skus);

        const incomingIds = new Set(body.skus.filter((s) => s.id).map((s) => s.id as number));
        for (const oldSku of existing.skus) {
          if (!incomingIds.has(oldSku.id)) {
            await tx.productSku.update({
              where: { id: oldSku.id },
              data: { isActive: false }
            });
          }
        }

        for (let i = 0; i < body.skus.length; i += 1) {
          const sku = body.skus[i]!;
          const skuCode = resolvedCodes[i]!;
          if (sku.id) {
            await tx.productSku.update({
              where: { id: sku.id },
              data: {
                skuCode,
                specName: sku.specName,
                specImageUrl: sku.specImageUrl ?? null,
                priceCents: sku.priceCents,
                costPriceCents: sku.costPriceCents ?? null,
                originalPriceCents: sku.originalPriceCents ?? null,
                stock: sku.stock,
                isActive: sku.isActive
              }
            });
          } else {
            await tx.productSku.create({
              data: {
                productId: params.id,
                skuCode,
                specName: sku.specName,
                specImageUrl: sku.specImageUrl ?? null,
                priceCents: sku.priceCents,
                costPriceCents: sku.costPriceCents ?? null,
                originalPriceCents: sku.originalPriceCents ?? null,
                stock: sku.stock,
                isActive: sku.isActive
              }
            });
          }
        }

        return tx.product.findUniqueOrThrow({
          where: { id: params.id },
          include: {
            category: { select: { id: true, name: true } },
            shippingRule: true,
            skus: { orderBy: { id: 'asc' } }
          }
        });
      });

      return formatProduct(updated);
    }
  );

  // Admin: quickly toggle whether a product appears in home Banner showcase
  app.put(
    '/api/admin/products/:id/featured',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = z.object({ isFeatured: z.boolean() }).parse(request.body);
      const exists = await prisma.product.findUnique({ where: { id: params.id } });
      if (!exists) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', '商品不存在');
      }
      const updated = await prisma.product.update({
        where: { id: params.id },
        data: { isFeatured: body.isFeatured },
        select: { id: true, isFeatured: true }
      });
      return updated;
    }
  );

  // Admin: inline quick-update single SKU code (auto-generates unique code if blank)
  app.patch(
    '/api/admin/products/skus/:skuId/code',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async (request) => {
      const params = z.object({ skuId: z.coerce.number().int().positive() }).parse(request.params);
      const body = z
        .object({ skuCode: z.string().trim().max(64).optional().default('') })
        .parse(request.body ?? {});

      return prisma.$transaction(async (tx) => {
        const target = await tx.productSku.findUnique({
          where: { id: params.skuId },
          select: { id: true, productId: true, specName: true }
        });
        if (!target) {
          throw new AppError(404, 'SKU_NOT_FOUND', '商品规格不存在');
        }

        let nextCode = body.skuCode;
        if (!nextCode) {
          const siblingCount = await tx.productSku.count({
            where: { productId: target.productId }
          });
          nextCode = await generateUniqueSkuCode(
            tx,
            target.productId,
            siblingCount,
            new Set(),
            target.id
          );
        } else {
          const conflict = await tx.productSku.findUnique({
            where: { skuCode: nextCode },
            select: {
              id: true,
              specName: true,
              product: { select: { title: true } }
            }
          });
          if (conflict && conflict.id !== target.id) {
            throw new AppError(
              409,
              'SKU_CODE_EXISTS',
              `SKU 编码「${nextCode}」已被商品「${conflict.product.title} (${conflict.specName})」占用，请更换其他编码`
            );
          }
        }

        return tx.productSku.update({
          where: { id: target.id },
          data: { skuCode: nextCode }
        });
      });
    }
  );

  // Admin: upload product image
  app.post(
    '/api/admin/upload',
    { preHandler: authService.requireAdminPermission('products:manage') },
    async (request) => {
      const file = await request.file();
      if (!file) {
        throw new AppError(400, 'FILE_REQUIRED', '请上传图片文件');
      }

      const buffer = await file.toBuffer();
      return saveValidatedUploadedImage(file.filename, buffer, uploadDir, config.baseUrl);
    }
  );
}
