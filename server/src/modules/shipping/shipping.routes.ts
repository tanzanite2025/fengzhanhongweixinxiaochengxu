import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { parseStringArrayJson } from '../../lib/json.js';
import { AuthService } from '../auth/auth.service.js';

const shippingRuleBody = z.object({
  name: z.string().min(1).max(64),
  isDefault: z.boolean().default(false),
  baseFeeCents: z.number().int().min(0),
  extraItemFeeCents: z.number().int().min(0),
  freeThresholdCents: z.number().int().min(0).nullable(),
  excludedProvinces: z.array(z.string().trim().min(1)).default([])
});

function sanitizeExcludedRegions(list: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of list) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Register shipping rule management routes.
 */
export function registerShippingRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  authService: AuthService
): void {
  app.get(
    '/api/admin/shipping-rules',
    { preHandler: authService.requireAdminPermission('shipping:manage') },
    async () => {
      const rules = await prisma.shippingRule.findMany({ orderBy: { id: 'asc' } });
      return rules.map((r) => ({
        ...r,
        excludedProvinces: parseStringArrayJson(
          r.excludedProvinces,
          `ShippingRule(${r.id}).excludedProvinces`
        )
      }));
    }
  );

  app.post(
    '/api/admin/shipping-rules',
    { preHandler: authService.requireAdminPermission('shipping:manage') },
    async (request, reply) => {
      const body = shippingRuleBody.parse(request.body);
      const excluded = sanitizeExcludedRegions(body.excludedProvinces);
      const created = await prisma.$transaction(async (tx) => {
        if (body.isDefault) {
          await tx.shippingRule.updateMany({ data: { isDefault: false } });
        }
        return tx.shippingRule.create({
          data: {
            name: body.name,
            isDefault: body.isDefault,
            baseFeeCents: body.baseFeeCents,
            extraItemFeeCents: body.extraItemFeeCents,
            freeThresholdCents: body.freeThresholdCents,
            excludedProvinces: JSON.stringify(excluded)
          }
        });
      });

      return reply.status(201).send({
        ...created,
        excludedProvinces: parseStringArrayJson(
          created.excludedProvinces,
          `ShippingRule(${created.id}).excludedProvinces`
        )
      });
    }
  );

  app.put(
    '/api/admin/shipping-rules/:id',
    { preHandler: authService.requireAdminPermission('shipping:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const body = shippingRuleBody.parse(request.body);
      const excluded = sanitizeExcludedRegions(body.excludedProvinces);

      const exists = await prisma.shippingRule.findUnique({ where: { id: params.id } });
      if (!exists) {
        throw new AppError(404, 'SHIPPING_RULE_NOT_FOUND', '运费模板不存在');
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (body.isDefault) {
          await tx.shippingRule.updateMany({ data: { isDefault: false } });
        }
        return tx.shippingRule.update({
          where: { id: params.id },
          data: {
            name: body.name,
            isDefault: body.isDefault,
            baseFeeCents: body.baseFeeCents,
            extraItemFeeCents: body.extraItemFeeCents,
            freeThresholdCents: body.freeThresholdCents,
            excludedProvinces: JSON.stringify(excluded)
          }
        });
      });

      return {
        ...updated,
        excludedProvinces: parseStringArrayJson(
          updated.excludedProvinces,
          `ShippingRule(${updated.id}).excludedProvinces`
        )
      };
    }
  );

  app.delete(
    '/api/admin/shipping-rules/:id',
    { preHandler: authService.requireAdminPermission('shipping:manage') },
    async (request) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
      const rule = await prisma.shippingRule.findUnique({ where: { id: params.id } });
      if (!rule) {
        throw new AppError(404, 'SHIPPING_RULE_NOT_FOUND', '运费模板不存在');
      }
      if (rule.isDefault) {
        throw new AppError(
          400,
          'CANNOT_DELETE_DEFAULT_RULE',
          '不能直接删除默认运费模板，请先将其他模板设为默认'
        );
      }
      const inUseCount = await prisma.product.count({ where: { shippingRuleId: params.id } });
      if (inUseCount > 0) {
        throw new AppError(400, 'SHIPPING_RULE_IN_USE', '该运费模板正在被商品使用，无法删除');
      }
      await prisma.shippingRule.delete({ where: { id: params.id } });
      return { success: true };
    }
  );
}
