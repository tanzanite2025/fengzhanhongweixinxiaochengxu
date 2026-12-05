import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { configureSqliteConcurrency, createPrismaClient } from '../src/lib/prisma.js';
import { ALL_ADMIN_PERMISSIONS } from '../src/modules/auth/auth.service.js';
import type { OrderService } from '../src/modules/order/order.service.js';

const testDbPath = path.resolve(process.cwd(), 'prisma', 'test-suite.db');
const testDbUrl = `file:${testDbPath.replace(/\\/g, '/')}`;

function cleanupTestDbFiles(): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${testDbPath}${suffix}`;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
}

describe('Physical Goods E-Commerce Core Flow', () => {
  const prisma = createPrismaClient(testDbUrl);
  let app: FastifyInstance;
  let orderService: OrderService;
  let userToken = '';
  let adminToken = '';
  let restrictedAdminToken = '';
  let skuId = 0;
  let deliverableAddressId = 0;
  let excludedAddressId = 0;

  beforeAll(async () => {
    cleanupTestDbFiles();

    execSync('npx prisma db push --skip-generate', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: testDbUrl },
      stdio: 'pipe'
    });

    await prisma.$connect();
    await configureSqliteConcurrency(prisma, testDbUrl);

    const config: AppConfig = {
      nodeEnv: 'test',
      port: 3099,
      host: '127.0.0.1',
      baseUrl: 'http://127.0.0.1:3099',
      databaseUrl: testDbUrl,
      jwtSecret: 'test-suite-jwt-secret-at-least-32-chars',
      jwtExpiresIn: '1d',
      orderExpireMinutes: 15,
      wechatMode: 'sandbox_mock',
      wechat: null
    };

    const built = await buildApp({ prisma, config });
    app = built.app;
    orderService = built.orderService;

    const hash = await bcrypt.hash('Pass1234!', 8);
    await prisma.adminUser.create({
      data: {
        username: 'superadmin',
        passwordHash: hash,
        displayName: '主管理员',
        role: 'SUPER_ADMIN',
        permissions: JSON.stringify([...ALL_ADMIN_PERMISSIONS]),
        isActive: true
      }
    });

    await prisma.adminUser.create({
      data: {
        username: 'viewer',
        passwordHash: hash,
        displayName: '只读客服',
        role: 'OPERATOR',
        permissions: JSON.stringify(['dashboard:view']),
        isActive: true
      }
    });

    const rule = await prisma.shippingRule.create({
      data: {
        name: '标准运费（满100包邮）',
        isDefault: true,
        baseFeeCents: 1000,
        extraItemFeeCents: 300,
        freeThresholdCents: 10000,
        excludedProvinces: JSON.stringify(['西藏'])
      }
    });

    const cat = await prisma.category.create({
      data: { name: '茶叶', sortOrder: 1, isActive: true }
    });

    const product = await prisma.product.create({
      data: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '测试乌龙茶',
        coverUrl: 'https://example.com/tea.jpg',
        galleryUrls: '[]',
        descriptionHtml: '<p>好茶</p>',
        status: 'ON_SALE',
        skus: {
          create: {
            skuCode: 'TEST-SKU-1',
            specName: '200g 罐装',
            priceCents: 6000,
            stock: 2,
            isActive: true
          }
        }
      },
      include: { skus: true }
    });
    skuId = product.skus[0]!.id;

    // Buyer login (verifies token + userId only)
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/wechat-login',
      payload: { code: 'buyer_001' }
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json();
    expect(Object.keys(loginBody).sort()).toEqual(['token', 'userId']);
    userToken = loginBody.token;

    // Admin login
    const adminLoginRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'superadmin', password: 'Pass1234!' }
    });
    expect(adminLoginRes.statusCode).toBe(200);
    expect(Object.keys(adminLoginRes.json()).sort()).toEqual(['adminId', 'token']);
    adminToken = adminLoginRes.json().token;

    const viewerLoginRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'viewer', password: 'Pass1234!' }
    });
    restrictedAdminToken = viewerLoginRes.json().token;

    // Create addresses
    const addr1 = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        receiverName: '张三',
        receiverPhone: '13800138000',
        province: '广东省',
        city: '深圳市',
        district: '南山区',
        detailAddress: '科技园路1号',
        isDefault: true
      }
    });
    deliverableAddressId = addr1.json().id;

    const addr2 = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        receiverName: '李四',
        receiverPhone: '13900139000',
        province: '西藏自治区',
        city: '拉萨市',
        district: '城关区',
        detailAddress: '北京中路2号',
        isDefault: false
      }
    });
    excludedAddressId = addr2.json().id;
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    cleanupTestDbFiles();
  });

  it('enforces Role Permission Matrix strictly on admin routes', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/orders',
      headers: { authorization: `Bearer ${restrictedAdminToken}` }
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');
  });

  it('rejects orders to excluded provinces and calculates shipping accurately', async () => {
    const excludedRes = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        addressId: excludedAddressId,
        items: [{ skuId, quantity: 1 }]
      }
    });
    expect(excludedRes.statusCode).toBe(400);
    expect(excludedRes.json().code).toBe('REGION_NOT_DELIVERABLE');

    // 1 item = 6000 cents < 10000 threshold -> base fee 1000 cents
    const singlePreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        addressId: deliverableAddressId,
        items: [{ skuId, quantity: 1 }]
      }
    });
    expect(singlePreview.statusCode).toBe(200);
    expect(singlePreview.json().shippingFeeCents).toBe(1000);
    expect(singlePreview.json().totalAmountCents).toBe(7000);

    // 2 items = 12000 cents >= 10000 threshold -> free shipping (0)
    const freePreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        addressId: deliverableAddressId,
        items: [{ skuId, quantity: 2 }]
      }
    });
    expect(freePreview.statusCode).toBe(200);
    expect(freePreview.json().shippingFeeCents).toBe(0);
    expect(freePreview.json().totalAmountCents).toBe(12000);
  });

  it('prevents overselling under concurrent order creation and restores stock on expiry', async () => {
    const [res1, res2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${userToken}` },
        payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 2 }] }
      }),
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${userToken}` },
        payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 2 }] }
      })
    ]);

    const codes = [res1.statusCode, res2.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const skuAfter = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    expect(skuAfter.stock).toBe(0);

    const createdOrder = res1.statusCode === 201 ? res1.json() : res2.json();
    // Simulate order expiration in the past
    await prisma.order.update({
      where: { id: createdOrder.id },
      data: { expireAt: new Date(Date.now() - 10_000) }
    });

    const cancelledCount = await orderService.cancelExpiredOrders();
    expect(cancelledCount).toBe(1);

    const skuRestored = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    expect(skuRestored.stock).toBe(2);
  });

  it('completes pay -> idempotent notify -> ship -> wechat sync -> refund -> stock restore', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json();

    const payInitRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/pay`,
      headers: { authorization: `Bearer ${userToken}` }
    });
    expect(payInitRes.statusCode).toBe(200);
    expect(payInitRes.json().payParams.package).toContain('prepay_id=');

    // Mock pay notify twice to verify idempotency
    const notify1 = await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order.orderNo }
    });
    expect(notify1.statusCode).toBe(200);
    expect(notify1.json().status).toBe('PENDING_SHIPMENT');

    const notify2 = await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order.orderNo }
    });
    expect(notify2.statusCode).toBe(200);

    const productAfterPay = await prisma.product.findFirstOrThrow();
    expect(productAfterPay.salesCount).toBe(1);

    // Admin ships order & syncs WeChat Shipping Service
    const shipRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/ship`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'SF', trackingNumber: 'SF1234567890' }
    });
    expect(shipRes.statusCode).toBe(200);
    expect(shipRes.json().status).toBe('SHIPPED');
    expect(shipRes.json().wechatShippingSyncStatus).toBe('SYNCED');

    // Buyer requests return & refund
    const asRes = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        orderId: order.id,
        type: 'RETURN_AND_REFUND',
        reason: '规格拍错了'
      }
    });
    expect(asRes.statusCode).toBe(201);
    const afterSale = asRes.json();

    // Admin approves refund -> WeChat refund & stock restore
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/admin/after-sales/${afterSale.id}/approve`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().status).toBe('REFUNDED');

    const skuFinal = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    expect(skuFinal.stock).toBe(2);
    const orderFinal = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderFinal.status).toBe('REFUNDED');
  });

  it('normalizes phone numbers, maps duplicate SKU codes to 409, and handles paid-after-cancel', async () => {
    // 1. Phone normalization (+86 and hyphens)
    const addrRes = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        receiverName: '王五',
        receiverPhone: '+86 138-0013-8001',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        detailAddress: '文三路10号',
        isDefault: false
      }
    });
    expect(addrRes.statusCode).toBe(201);
    expect(addrRes.json().receiverPhone).toBe('13800138001');

    // 2. Duplicate SKU code maps Prisma P2002 cleanly to 409
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '重复编码测试商品',
        coverUrl: 'https://example.com/p.jpg',
        skus: [
          {
            skuCode: 'TEST-SKU-1',
            specName: '默认',
            priceCents: 1000,
            stock: 5,
            isActive: true
          }
        ]
      }
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().code).toBe('SKU_CODE_EXISTS');
    expect(dupRes.json().message).toContain('测试乌龙茶');

    // 3. Empty JSON body POST (cancel order) + paid-after-cancel auto refund reconciliation
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json();

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/cancel`,
      headers: {
        authorization: `Bearer ${userToken}`,
        'content-type': 'application/json'
      }
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().status).toBe('CANCELLED');

    const abnormalOrder = await orderService.markOrderPaid(
      order.orderNo,
      'MOCK_LATE_TX_1',
      order.totalAmountCents,
      JSON.stringify({ late: true })
    );
    expect(abnormalOrder.abnormalPayStatus).toBe('AUTO_REFUNDED');

    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.json().abnormalPaidOrdersCount).toBe(1);
    expect(dashRes.json().manualRefundRequiredCount).toBe(0);
  });

  it('allows admin to change own password and enforces current password validation', async () => {
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/change-password',
      headers: { authorization: `Bearer ${restrictedAdminToken}` },
      payload: { currentPassword: 'WrongPassword', newPassword: 'NewPassword@2026' }
    });
    expect(badRes.statusCode).toBe(400);

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/change-password',
      headers: { authorization: `Bearer ${restrictedAdminToken}` },
      payload: { currentPassword: 'Pass1234!', newPassword: 'NewPassword@2026' }
    });
    expect(okRes.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'viewer', password: 'Pass1234!' }
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'viewer', password: 'NewPassword@2026' }
    });
    expect(newLogin.statusCode).toBe(200);

    // Pre-change JWT must be invalidated immediately after password change
    const staleTokenRes = await app.inject({
      method: 'GET',
      url: '/api/admin/auth/me',
      headers: { authorization: `Bearer ${restrictedAdminToken}` }
    });
    expect(staleTokenRes.statusCode).toBe(401);
    expect(staleTokenRes.json().code).toBe('TOKEN_REVOKED');
  });

  it('blocks cross-product SKU IDOR, prevents concurrent after-sale double approval, and paginates orders', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();

    const prod2Res = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '第二件测试商品',
        coverUrl: 'https://example.com/p2.jpg',
        skus: [
          {
            skuCode: 'PROD2-SKU-1',
            specName: '默认',
            priceCents: 3000,
            stock: 10,
            isActive: true
          }
        ]
      }
    });
    expect(prod2Res.statusCode).toBe(201);
    const prod2 = prod2Res.json();

    // Attempt to update SKU of product 1 inside product 2's PUT payload -> must block!
    const idorRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/products/${prod2.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '第二件测试商品',
        coverUrl: 'https://example.com/p2.jpg',
        skus: [
          {
            id: skuId,
            skuCode: 'HIJACKED',
            specName: '篡改',
            priceCents: 1,
            stock: 999,
            isActive: true
          }
        ]
      }
    });
    expect(idorRes.statusCode).toBe(400);
    expect(idorRes.json().code).toBe('INVALID_SKU_ID');

    // Verify paginated order endpoints
    const buyerOrdersRes = await app.inject({
      method: 'GET',
      url: '/api/orders?page=1&pageSize=2',
      headers: { authorization: `Bearer ${userToken}` }
    });
    expect(buyerOrdersRes.statusCode).toBe(200);
    expect(Array.isArray(buyerOrdersRes.json().items)).toBe(true);
    expect(typeof buyerOrdersRes.json().total).toBe('number');

    const adminOrdersRes = await app.inject({
      method: 'GET',
      url: '/api/admin/orders?page=1&pageSize=2',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminOrdersRes.statusCode).toBe(200);
    expect(Array.isArray(adminOrdersRes.json().items)).toBe(true);

    // Concurrent after-sale approval race lock
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId: prod2.skus[0].id, quantity: 1 }] }
    });
    const order = orderRes.json();
    await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order.orderNo }
    });
    const asRes = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderId: order.id, type: 'REFUND_ONLY', reason: '并发测试退款' }
    });
    const afterSaleId = asRes.json().id;

    const [a1, a2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/admin/after-sales/${afterSaleId}/approve`,
        headers: { authorization: `Bearer ${adminToken}` }
      }),
      app.inject({
        method: 'POST',
        url: `/api/admin/after-sales/${afterSaleId}/approve`,
        headers: { authorization: `Bearer ${adminToken}` }
      })
    ]);
    const statuses = [a1.statusCode, a2.statusCode].sort();
    expect(statuses[0]).toBe(200);
    expect([400, 409]).toContain(statuses[1]);
  });

  it('supports custom partial refund amount on approval and rejects exceeding order total', async () => {
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json(); // items 6000 + shipping 1000 = 7000 cents

    await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order.orderNo }
    });

    await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/ship`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'SF', trackingNumber: 'SF9988776655' }
    });

    const asRes = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        orderId: order.id,
        type: 'RETURN_AND_REFUND',
        reason: '七天无理由退货（扣首程运费）'
      }
    });
    const afterSaleId = asRes.json().id;

    // Exceeding order total (7001 > 7000) must fail
    const overRes = await app.inject({
      method: 'POST',
      url: `/api/admin/after-sales/${afterSaleId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { refundAmountCents: order.totalAmountCents + 1 }
    });
    expect(overRes.statusCode).toBe(400);
    expect(overRes.json().code).toBe('INVALID_REFUND_AMOUNT');

    // Partial refund deducting shipping (6000 cents) must succeed
    const partialRes = await app.inject({
      method: 'POST',
      url: `/api/admin/after-sales/${afterSaleId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { refundAmountCents: 6000 }
    });
    expect(partialRes.statusCode).toBe(200);
    expect(partialRes.json().status).toBe('REFUNDED');
    expect(partialRes.json().refundAmountCents).toBe(6000);
  });

  it('rejects ON_SALE products that have zero active SKUs', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '无可用SKU的上架商品',
        coverUrl: 'https://example.com/p3.jpg',
        status: 'ON_SALE',
        skus: [
          {
            skuCode: 'DISABLED-ONLY-SKU',
            specName: '停用规格',
            priceCents: 1000,
            stock: 10,
            isActive: false
          }
        ]
      }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('reconciles concurrent cancel-vs-pay race safely and supports admin sync-refund', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json();

    // Race cancelOrderAndRestoreStock and markOrderPaid concurrently
    await Promise.allSettled([
      orderService.cancelOrderAndRestoreStock(order.id, '并发关单测试', order.userId),
      orderService.markOrderPaid(
        order.orderNo,
        `TX_RACE_${order.orderNo}`,
        order.totalAmountCents,
        JSON.stringify({ race: true })
      )
    ]);

    const finalOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    // Either markOrderPaid won cleanly (PENDING_SHIPMENT), OR cancel won and auto-refund reconciled (AUTO_REFUNDED)
    if (finalOrder.status === 'CANCELLED') {
      expect(finalOrder.abnormalPayStatus).toBe('AUTO_REFUNDED');
    } else {
      expect(finalOrder.status).toBe('PENDING_SHIPMENT');
    }

    // Test sync-refund endpoint on an APPROVED_REFUNDING after-sale order
    const order2Res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    const order2 = order2Res.json();
    await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order2.orderNo }
    });
    const as2Res = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderId: order2.id, type: 'REFUND_ONLY', reason: '同步退款进度测试' }
    });
    const as2 = as2Res.json();

    // Simulate async PROCESSING state awaiting callback/sync
    await prisma.afterSaleOrder.update({
      where: { id: as2.id },
      data: { status: 'APPROVED_REFUNDING' }
    });

    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/admin/after-sales/${as2.id}/sync-refund`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().status).toBe('REFUNDED');

    const order2After = await prisma.order.findUniqueOrThrow({ where: { id: order2.id } });
    expect(order2After.status).toBe('REFUNDED');
  });

  it('handles after-sale cancel, REFUND_FAILED retry with rotated outRefundNo, and partial shipped compensation without stock inflation', async () => {
    const skuBefore = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json();

    await app.inject({
      method: 'POST',
      url: '/api/dev/mock-pay-notify',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderNo: order.orderNo }
    });

    // Reject whitespace trackingNumber and test ship -> update-shipping
    const badShipRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/ship`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'SF', trackingNumber: 'SF 12345' }
    });
    expect(badShipRes.statusCode).toBe(400);

    const shipRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/ship`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'SF', trackingNumber: 'SF10000001' }
    });
    expect(shipRes.statusCode).toBe(200);

    const updateShipRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/update-shipping`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'ZTO', trackingNumber: 'ZTO90000009' }
    });
    expect(updateShipRes.statusCode).toBe(200);
    expect(updateShipRes.json().expressCompanyCode).toBe('ZTO');
    expect(updateShipRes.json().trackingNumber).toBe('ZTO90000009');

    // Buyer creates after-sale then cancels it while PENDING_REVIEW
    const asCancelCreate = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderId: order.id, type: 'REFUND_ONLY', reason: '误点申请售后' }
    });
    expect(asCancelCreate.statusCode).toBe(201);
    const cancelAsId = asCancelCreate.json().id;

    // Duplicate concurrent submit must be blocked
    const dupAsRes = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderId: order.id, type: 'REFUND_ONLY', reason: '重复提交' }
    });
    expect([400, 409]).toContain(dupAsRes.statusCode);

    const withdrawRes = await app.inject({
      method: 'POST',
      url: `/api/after-sales/${cancelAsId}/cancel`,
      headers: { authorization: `Bearer ${userToken}` }
    });
    expect(withdrawRes.statusCode).toBe(200);
    expect(withdrawRes.json().status).toBe('CANCELLED');
    const restoredOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(restoredOrder.status).toBe('SHIPPED');

    // Re-apply REFUND_ONLY partial compensation (e.g. 500 cents price difference), simulate REFUND_FAILED, then retry
    const as2Res = await app.inject({
      method: 'POST',
      url: '/api/after-sales',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { orderId: order.id, type: 'REFUND_ONLY', reason: '协商退差价5元' }
    });
    expect(as2Res.statusCode).toBe(201);
    const as2 = as2Res.json();

    await prisma.afterSaleOrder.update({
      where: { id: as2.id },
      data: { status: 'REFUND_FAILED', rejectReason: '模拟银行卡异常关闭' }
    });

    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/admin/after-sales/${as2.id}/retry-refund`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { refundAmountCents: 500 }
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().status).toBe('REFUNDED');
    expect(retryRes.json().outRefundNo).not.toBe(as2.outRefundNo);

    // Goods were shipped and buyer kept them (partial REFUND_ONLY): SKU stock must NOT be inflated back!
    const skuAfterPartial = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    expect(skuAfterPartial.stock).toBe(skuBefore.stock - 1);
  });

  it('supports abnormal refund retry, blocks deleting default shipping rule, and normalizes excluded province matching', async () => {
    await prisma.productSku.update({ where: { id: skuId }, data: { stock: 5 } });

    // 1. Admin retry-abnormal-refund for MANUAL_REFUND_REQUIRED order
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: deliverableAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json();
    await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/cancel`,
      headers: { authorization: `Bearer ${userToken}` }
    });
    await prisma.order.update({
      where: { id: order.id },
      data: {
        abnormalPayStatus: 'MANUAL_REFUND_REQUIRED',
        abnormalPayNote: '首次自动退款失败'
      }
    });

    const retryAbnRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${order.id}/retry-abnormal-refund`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(retryAbnRes.statusCode).toBe(200);
    expect(retryAbnRes.json().abnormalPayStatus).toBe('AUTO_REFUNDED');

    // 2. Blocking deletion of default shipping rule
    const defaultRule = await prisma.shippingRule.findFirstOrThrow({ where: { isDefault: true } });
    const delRuleRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/shipping-rules/${defaultRule.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(delRuleRes.statusCode).toBe(400);
    expect(delRuleRes.json().code).toBe('CANNOT_DELETE_DEFAULT_RULE');

    // 3. Province normalization blocks "中国西藏" even without standard "自治区" suffix
    const trickyAddrRes = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        receiverName: '扎西',
        receiverPhone: '13900139001',
        province: '中国西藏',
        city: '拉萨市',
        district: '城关区',
        detailAddress: '宇拓路5号',
        isDefault: false
      }
    });
    expect(trickyAddrRes.statusCode).toBe(201);
    const blockedPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: trickyAddrRes.json().id, items: [{ skuId, quantity: 1 }] }
    });
    expect(blockedPreview.statusCode).toBe(400);
    expect(blockedPreview.json().code).toBe('REGION_NOT_DELIVERABLE');
  });

  it('decouples products:manage metadata, guards admin matrix self-lockout, hides inactive category products, and caps cart quantity at 99', async () => {
    // 1. Create product-only operator and verify /api/admin/products/meta works without shipping:manage
    const createOpRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'prodonly',
        password: 'ProdPassword@1',
        displayName: '商品专员',
        role: 'OPERATOR',
        permissions: ['products:manage']
      }
    });
    expect(createOpRes.statusCode).toBe(201);

    const opLoginRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'prodonly', password: 'ProdPassword@1' }
    });
    const opToken = opLoginRes.json().token;

    const metaRes = await app.inject({
      method: 'GET',
      url: '/api/admin/products/meta',
      headers: { authorization: `Bearer ${opToken}` }
    });
    expect(metaRes.statusCode).toBe(200);
    expect(Array.isArray(metaRes.json().categories)).toBe(true);
    expect(Array.isArray(metaRes.json().shippingRules)).toBe(true);

    const shipPermRes = await app.inject({
      method: 'GET',
      url: '/api/admin/shipping-rules',
      headers: { authorization: `Bearer ${opToken}` }
    });
    expect(shipPermRes.statusCode).toBe(403);

    // 2. Superadmin cannot revoke own admin_users:manage permission
    const superAdmin = await prisma.adminUser.findUniqueOrThrow({ where: { username: 'superadmin' } });
    const selfRevokeRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/users/${superAdmin.id}/permissions`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        permissions: ['dashboard:view'],
        isActive: true
      }
    });
    expect(selfRevokeRes.statusCode).toBe(400);
    expect(selfRevokeRes.json().code).toBe('CANNOT_REVOKE_OWN_ADMIN_PERM');

    // 3. Inactive category hides ON_SALE product from storefront list & detail, and PUT validates refs
    const inactiveCat = await prisma.category.create({
      data: { name: '停用测试分类', sortOrder: 0, isActive: false }
    });
    const rule = await prisma.shippingRule.findFirstOrThrow();
    const hiddenProdRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        categoryId: inactiveCat.id,
        shippingRuleId: rule.id,
        title: '停用分类下商品',
        coverUrl: 'https://example.com/hidden.jpg',
        status: 'ON_SALE',
        skus: [
          {
            skuCode: 'HIDDEN-CAT-SKU',
            specName: '默认',
            priceCents: 2500,
            stock: 150,
            isActive: true
          }
        ]
      }
    });
    expect(hiddenProdRes.statusCode).toBe(201);
    const hiddenProd = hiddenProdRes.json();

    const detailHiddenRes = await app.inject({
      method: 'GET',
      url: `/api/products/${hiddenProd.id}`
    });
    expect(detailHiddenRes.statusCode).toBe(404);

    // 4. Cart quantity cap <= 99 across accumulated POST /api/cart requests
    const hiddenSkuId = hiddenProd.skus[0].id;
    const cart1 = await app.inject({
      method: 'POST',
      url: '/api/cart',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { skuId: hiddenSkuId, quantity: 60 }
    });
    expect(cart1.statusCode).toBe(201);

    const cartOverflow = await app.inject({
      method: 'POST',
      url: '/api/cart',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { skuId: hiddenSkuId, quantity: 40 }
    });
    expect(cartOverflow.statusCode).toBe(400);
    expect(cartOverflow.json().code).toBe('MAX_CART_QUANTITY');
  });

  it('enforces promotions:manage RBAC, member pricing, single-item discount windows, new-customer coupons, 1-cent floor, and coupon release on cancel', async () => {
    await prisma.productSku.update({ where: { id: skuId }, data: { stock: 20 } });
    const nowMs = Date.now();
    const hourAgo = new Date(nowMs - 3_600_000).toISOString();
    const hourLater = new Date(nowMs + 3_600_000).toISOString();
    const pastEnd = new Date(nowMs - 1_800_000).toISOString();

    // 1. Fresh buyer login (guaranteed 0 orders -> eligible for NEW_CUSTOMER)
    const freshLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/wechat-login',
      payload: { code: 'fresh_promo_buyer' }
    });
    const freshToken = freshLogin.json().token as string;
    const freshUserId = freshLogin.json().userId as number;

    const freshAddrRes = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        receiverName: '新客',
        receiverPhone: '13800138999',
        province: '广东省',
        city: '广州市',
        district: '天河区',
        detailAddress: '体育西路88号',
        isDefault: true
      }
    });
    const freshAddressId = freshAddrRes.json().id as number;

    // 2. RBAC: prodonly operator (without promotions:manage) must get 403
    const opLoginRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'prodonly', password: 'ProdPassword@1' }
    });
    const opForbidden = await app.inject({
      method: 'GET',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${opLoginRes.json().token}` }
    });
    expect(opForbidden.statusCode).toBe(403);

    // 3. Create VIP member level (9000 bps = 9折 -> 6000*0.9 = 5400) & assign to fresh buyer
    const vipLevelRes = await app.inject({
      method: 'POST',
      url: '/api/admin/member-levels',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: '黄金会员',
        code: 'GOLD_VIP',
        discountBps: 9000,
        isDefault: false,
        isActive: true
      }
    });
    expect(vipLevelRes.statusCode).toBe(201);
    const vipLevelId = vipLevelRes.json().id as number;

    const assignVipRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/members/${freshUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { memberLevelId: vipLevelId }
    });
    expect(assignVipRes.statusCode).toBe(200);

    // 4. Create expired single-item discount (must be ignored) and active 8.0-fold discount (4800 < 5400)
    const skuRow = await prisma.productSku.findUniqueOrThrow({ where: { id: skuId } });
    await app.inject({
      method: 'POST',
      url: '/api/admin/discount-activities',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '已过期活动',
        startAt: new Date(nowMs - 7_200_000).toISOString(),
        endAt: pastEnd,
        stackWithMemberPrice: false,
        items: [{ productId: skuRow.productId, skuId, discountType: 'FIXED_PRICE', discountPriceCents: 100 }]
      }
    });

    const activeActRes = await app.inject({
      method: 'POST',
      url: '/api/admin/discount-activities',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '限时8折特惠',
        startAt: hourAgo,
        endAt: hourLater,
        stackWithMemberPrice: false,
        items: [{ productId: skuRow.productId, skuId, discountType: 'PERCENT_OFF', discountBps: 8000 }]
      }
    });
    expect(activeActRes.statusCode).toBe(201);

    // Public catalog with buyer auth shows effectivePriceCents = 4320 (automatic cascade: 6000 * 0.9 member * 0.8 activity)
    const prodDetailRes = await app.inject({
      method: 'GET',
      url: `/api/products/${skuRow.productId}`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    expect(prodDetailRes.statusCode).toBe(200);
    const pricedSku = prodDetailRes.json().skus.find((s: { id: number }) => s.id === skuId);
    expect(pricedSku.effectivePriceCents).toBe(4320);
    expect(pricedSku.appliedPriceRule).toBe('STACKED');

    // 5. Create NEW_CUSTOMER coupon (minOrder 4000, amount off 1500)
    const newCouponTplRes = await app.inject({
      method: 'POST',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '新客首单立减15元',
        couponKind: 'NEW_CUSTOMER',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 4000,
        discountAmountCents: 1500,
        totalStock: 10,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    expect(newCouponTplRes.statusCode).toBe(201);
    const newCouponTplId = newCouponTplRes.json().id as number;

    // Existing buyer (userToken already has orders) must be rejected from claiming NEW_CUSTOMER coupon
    const oldBuyerClaim = await app.inject({
      method: 'POST',
      url: `/api/coupons/${newCouponTplId}/claim`,
      headers: { authorization: `Bearer ${userToken}` }
    });
    expect(oldBuyerClaim.statusCode).toBe(400);
    expect(oldBuyerClaim.json().code).toBe('NEW_CUSTOMER_ONLY');

    // Fresh buyer claims NEW_CUSTOMER coupon once; second claim hits perUserLimit
    const claim1 = await app.inject({
      method: 'POST',
      url: `/api/coupons/${newCouponTplId}/claim`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    expect(claim1.statusCode).toBe(201);
    const userCouponId = claim1.json().id as number;

    const claim2 = await app.inject({
      method: 'POST',
      url: `/api/coupons/${newCouponTplId}/claim`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    expect(claim2.statusCode).toBe(400);
    expect(claim2.json().code).toBe('COUPON_LIMIT_REACHED');

    // 6. Preview & create order with coupon: 4320 items - 1500 coupon + 1000 shipping = 3820 total
    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: { addressId: freshAddressId, items: [{ skuId, quantity: 1 }], userCouponId }
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().itemsAmountCents).toBe(4320);
    expect(previewRes.json().couponDiscountCents).toBe(1500);
    expect(previewRes.json().totalAmountCents).toBe(3820);

    const orderCreateRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: { addressId: freshAddressId, items: [{ skuId, quantity: 1 }], userCouponId }
    });
    expect(orderCreateRes.statusCode).toBe(201);
    const createdOrderId = orderCreateRes.json().id as number;
    expect(orderCreateRes.json().totalAmountCents).toBe(3820);

    const usedCoupon = await prisma.userCoupon.findUniqueOrThrow({ where: { id: userCouponId } });
    expect(usedCoupon.status).toBe('USED');

    // Cancelling unpaid order must automatically restore valid coupon back to UNUSED
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${createdOrderId}/cancel`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    expect(cancelRes.statusCode).toBe(200);
    const releasedCoupon = await prisma.userCoupon.findUniqueOrThrow({ where: { id: userCouponId } });
    expect(releasedCoupon.status).toBe('UNUSED');

    // 7. Re-order with coupon and complete payment -> fresh buyer is no longer NEW_CUSTOMER for additional NEW_CUSTOMER coupons
    const order2Res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: { addressId: freshAddressId, items: [{ skuId, quantity: 1 }], userCouponId }
    });
    expect(order2Res.statusCode).toBe(201);

    // Assign explicit SKU member price 5000 -> automatic cascade computes 5000 * 0.8 = 4000
    await app.inject({
      method: 'PUT',
      url: '/api/admin/member-prices',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { skuId, memberLevelId: vipLevelId, memberPriceCents: 5000 }
    });
    const stackedPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: { addressId: freshAddressId, items: [{ skuId, quantity: 1 }] }
    });
    expect(stackedPreview.statusCode).toBe(200);
    expect(stackedPreview.json().itemsAmountCents).toBe(4000);
    expect(stackedPreview.json().memberDiscountCents).toBe(1000);
    expect(stackedPreview.json().activityDiscountCents).toBe(1000);

    // 8. Enforce coupon discount cap on goods + WeChat Pay minimum 1 cent floor on free-shipping order
    const hugeTplRes = await app.inject({
      method: 'POST',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '全场超大额立减999元',
        couponKind: 'GENERAL',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 0,
        discountAmountCents: 99900,
        totalStock: 1,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    const hugeClaim = await app.inject({
      method: 'POST',
      url: `/api/coupons/${hugeTplRes.json().id}/claim`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    // Quantity 1 (items=4000, shipping=1000): coupon caps at items (4000), leaving freight 1000
    const freightOnlyPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        addressId: freshAddressId,
        items: [{ skuId, quantity: 1 }],
        userCouponId: hugeClaim.json().id
      }
    });
    expect(freightOnlyPreview.statusCode).toBe(200);
    expect(freightOnlyPreview.json().couponDiscountCents).toBe(4000);
    expect(freightOnlyPreview.json().totalAmountCents).toBe(1000);

    // Quantity 3 (items=12000 >= 10000 free shipping, shipping=0): 1-cent WeChat Pay floor enforced
    const floorPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        addressId: freshAddressId,
        items: [{ skuId, quantity: 3 }],
        userCouponId: hugeClaim.json().id
      }
    });
    expect(floorPreview.statusCode).toBe(200);
    expect(floorPreview.json().shippingFeeCents).toBe(0);
    expect(floorPreview.json().couponDiscountCents).toBe(11999);
    expect(floorPreview.json().totalAmountCents).toBe(1);
  });

  it('applies unified automatic cascade (member base -> item discount -> coupon -> floor protection) and exposes SKU priceMatrix', async () => {
    // 1. Exact scenario: original ¥500 (50000), member ¥450 (9000 bps / explicit), item 5% off (9500 bps)
    // Member automatically gets 450 * (1 - 5%) = 427.50 (42750 cents), guest gets 500 * (1 - 5%) = 475.00 (47500 cents)
    const simMemberCascade = await app.inject({
      method: 'POST',
      url: '/api/admin/promotions/simulate',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        originalPriceCents: 50000,
        memberDiscountBps: 9000,
        activityDiscountBps: 9500,
        couponAmountOffCents: 0
      }
    });
    expect(simMemberCascade.statusCode).toBe(200);
    expect(simMemberCascade.json().finalPayableCents).toBe(42750);
    expect(simMemberCascade.json().memberDiscountCents).toBe(5000);
    expect(simMemberCascade.json().activityDiscountCents).toBe(2250);

    const simGuestCascade = await app.inject({
      method: 'POST',
      url: '/api/admin/promotions/simulate',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        originalPriceCents: 50000,
        memberDiscountBps: 10000,
        activityDiscountBps: 9500,
        couponAmountOffCents: 0
      }
    });
    expect(simGuestCascade.statusCode).toBe(200);
    expect(simGuestCascade.json().finalPayableCents).toBe(47500);

    // 2. Create a clean 10000-cent product with 80% discount & claim a 2000-cent general coupon -> 10000 * 0.8 - 2000 = 6000
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();
    const p100Res = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '百元法则测试茶',
        coverUrl: 'https://example.com/p100.jpg',
        status: 'ON_SALE',
        skus: [{ skuCode: 'P100-SKU', specName: '标准', priceCents: 10000, stock: 20, isActive: true }]
      }
    });
    expect(p100Res.statusCode).toBe(201);
    const p100 = p100Res.json();
    const p100SkuId = p100.skus[0].id as number;

    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const hourLater = new Date(Date.now() + 3_600_000).toISOString();
    await app.inject({
      method: 'POST',
      url: '/api/admin/discount-activities',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '百元8折测试',
        startAt: hourAgo,
        endAt: hourLater,
        items: [{ productId: p100.id, skuId: p100SkuId, discountType: 'PERCENT_OFF', discountBps: 8000 }]
      }
    });

    const cpn20Res = await app.inject({
      method: 'POST',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '立减20元通用券',
        couponKind: 'GENERAL',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 0,
        discountAmountCents: 2000,
        totalStock: 10,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    const claimed20 = await app.inject({
      method: 'POST',
      url: `/api/coupons/${cpn20Res.json().id}/claim`,
      headers: { authorization: `Bearer ${userToken}` }
    });
    const userCoupon20Id = claimed20.json().id as number;

    const autoPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        addressId: deliverableAddressId,
        items: [{ skuId: p100SkuId, quantity: 1 }],
        userCouponId: userCoupon20Id
      }
    });
    expect(autoPreview.statusCode).toBe(200);
    expect(autoPreview.json().itemsAmountCents - autoPreview.json().couponDiscountCents).toBe(6000);

    const adminProdsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminProdsRes.statusCode).toBe(200);
    const matchedProd = adminProdsRes.json().find((p: { id: number }) => p.id === p100.id);
    const matrix = matchedProd.skus[0].priceMatrix;
    expect(matrix.originalPriceCents).toBe(10000);
    expect(matrix.guestPriceCents).toBe(8000);
    // GOLD_VIP (9折) * 8折 = 7200, minus 2000 coupon = 5200
    expect(matrix.bestCouponPreview.finalPriceCents).toBe(5200);

    // 3. Configure minPayRatioBps = 7000 (70% floor) -> prevents coupon reducing below 7000
    const floorRuleRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/promotions/pricing-rules',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { minPayRatioBps: 7000 }
    });
    expect(floorRuleRes.statusCode).toBe(200);
    expect(floorRuleRes.json().minPayRatioBps).toBe(7000);

    const flooredPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        addressId: deliverableAddressId,
        items: [{ skuId: p100SkuId, quantity: 1 }],
        userCouponId: userCoupon20Id
      }
    });
    expect(flooredPreview.statusCode).toBe(200);
    expect(
      flooredPreview.json().itemsAmountCents - flooredPreview.json().couponDiscountCents
    ).toBe(7000);

    // Reset minPayRatioBps back to 0 for subsequent tests
    await app.inject({
      method: 'PUT',
      url: '/api/admin/promotions/pricing-rules',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { minPayRatioBps: 0 }
    });
  });

  it('supports SKU costPriceCents loss detection without leaking to public storefront and simulates real SKU + multi-coupon priority', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();

    // Create product with costPriceCents = 7000 (¥70 cost, ¥100 retail)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '成本风控测试礼盒',
        coverUrl: 'https://example.com/cost-box.jpg',
        status: 'ON_SALE',
        skus: [
          {
            skuCode: 'COST-BOX-1',
            specName: '标准礼盒',
            priceCents: 10000,
            costPriceCents: 7000,
            stock: 30,
            isActive: true
          }
        ]
      }
    });
    expect(createRes.statusCode).toBe(201);
    const prod = createRes.json();
    const boxSkuId = prod.skus[0].id as number;
    expect(prod.skus[0].costPriceCents).toBe(7000);

    // Public storefront endpoints must never leak costPriceCents
    const publicListRes = await app.inject({ method: 'GET', url: '/api/products' });
    expect(publicListRes.statusCode).toBe(200);
    const publicProd = publicListRes
      .json()
      .items.find((p: { id: number }) => p.id === prod.id);
    expect(publicProd).toBeDefined();
    expect('costPriceCents' in publicProd.skus[0]).toBe(false);

    const publicDetailRes = await app.inject({ method: 'GET', url: `/api/products/${prod.id}` });
    expect(publicDetailRes.statusCode).toBe(200);
    expect('costPriceCents' in publicDetailRes.json().skus[0]).toBe(false);

    // Add 8-fold single item discount (¥80 -> ¥10 profit over ¥70 cost)
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const hourLater = new Date(Date.now() + 3_600_000).toISOString();
    await app.inject({
      method: 'POST',
      url: '/api/admin/discount-activities',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '成本测试8折',
        startAt: hourAgo,
        endAt: hourLater,
        stackWithMemberPrice: false,
        items: [{ productId: prod.id, skuId: boxSkuId, discountType: 'PERCENT_OFF', discountBps: 8000 }]
      }
    });

    // Create two coupons: 9-fold general coupon & ¥30 new-customer coupon
    const [pctCpnRes, newCustCpnRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/admin/coupons',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: '9折全员折扣券',
          couponKind: 'GENERAL',
          discountType: 'PERCENT_OFF',
          minOrderCents: 0,
          discountBps: 9000,
          totalStock: 100,
          perUserLimit: 1,
          receiveStartAt: hourAgo,
          receiveEndAt: hourLater,
          validType: 'DAYS_AFTER_CLAIM',
          validDays: 7
        }
      }),
      app.inject({
        method: 'POST',
        url: '/api/admin/coupons',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: '新客立减30元券',
          couponKind: 'NEW_CUSTOMER',
          discountType: 'AMOUNT_OFF',
          minOrderCents: 0,
          discountAmountCents: 3000,
          totalStock: 100,
          perUserLimit: 1,
          receiveStartAt: hourAgo,
          receiveEndAt: hourLater,
          validType: 'DAYS_AFTER_CLAIM',
          validDays: 7
        }
      })
    ]);
    const pctCouponId = pctCpnRes.json().id as number;
    const newCustCouponId = newCustCpnRes.json().id as number;

    // Reset floor protection to 0 so priceMatrix checks full coupon stacking
    await app.inject({
      method: 'PUT',
      url: '/api/admin/promotions/pricing-rules',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        minPayRatioBps: 0
      }
    });

    // Admin product priceMatrix reports costPriceCents, positive guest profit, and loss alert under ¥30 coupon
    const adminProdsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminProdsRes.statusCode).toBe(200);
    const adminProd = adminProdsRes.json().find((p: { id: number }) => p.id === prod.id);
    expect(adminProd.skus[0].costPriceCents).toBe(7000);
    expect(adminProd.skus[0].priceMatrix.guestPriceCents).toBe(8000);
    expect(adminProd.skus[0].priceMatrix.guestProfitCents).toBe(1000);
    // GOLD_VIP (9折) * 8折 = 7200, minus 新客30元券 = 4200 (loss -2800 vs 7000 cost)
    expect(adminProd.skus[0].priceMatrix.bestCouponPreview.finalPriceCents).toBe(4200);
    expect(adminProd.skus[0].priceMatrix.bestCouponPreview.profitCents).toBe(-2800);

    // Real-SKU multi-coupon simulation as NEW_CUSTOMER -> picks 新客立减30元券 -> ¥50 payable, -¥20 loss
    const simLossRes = await app.inject({
      method: 'POST',
      url: '/api/admin/promotions/simulate',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        skuId: boxSkuId,
        quantity: 1,
        memberLevelId: null,
        selectedCouponTemplateIds: [pctCouponId, newCustCouponId],
        isNewCustomer: true,
        rulesOverride: {
          minPayRatioBps: 0
        }
      }
    });
    expect(simLossRes.statusCode).toBe(200);
    const lossBody = simLossRes.json();
    expect(lossBody.mode).toBe('REAL_SKU');
    expect(lossBody.selectedCouponTitle).toBe('新客立减30元券');
    expect(lossBody.finalPayableCents).toBe(5000);
    expect(lossBody.totalCostCents).toBe(7000);
    expect(lossBody.grossProfitCents).toBe(-2000);
    expect(lossBody.isLoss).toBe(true);
    expect(lossBody.couponEvaluations).toHaveLength(2);

    // Real-SKU multi-coupon simulation as returning customer (isNewCustomer=false) -> falls back to 9折券 -> ¥72 payable, +¥2 profit
    const simProfitRes = await app.inject({
      method: 'POST',
      url: '/api/admin/promotions/simulate',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        skuId: boxSkuId,
        quantity: 1,
        memberLevelId: null,
        selectedCouponTemplateIds: [pctCouponId, newCustCouponId],
        isNewCustomer: false,
        rulesOverride: {
          minPayRatioBps: 0
        }
      }
    });
    expect(simProfitRes.statusCode).toBe(200);
    const profitBody = simProfitRes.json();
    expect(profitBody.selectedCouponTitle).toBe('9折全员折扣券');
    expect(profitBody.finalPayableCents).toBe(7200);
    expect(profitBody.grossProfitCents).toBe(200);
    expect(profitBody.isLoss).toBe(false);
  });

  it('auto-generates unique SKU codes when omitted/blank, allows inline rename, and returns friendly duplicate errors', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();

    // 1. Create product with blank skuCodes -> auto-generates P{id}-S01 & P{id}-S02
    const autoCreateRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '自动编码茶具',
        coverUrl: 'https://example.com/auto-sku.jpg',
        status: 'ON_SALE',
        skus: [
          { skuCode: '', specName: '单杯', priceCents: 3500, stock: 10, isActive: true },
          { skuCode: '   ', specName: '整套', priceCents: 9800, stock: 5, isActive: true }
        ]
      }
    });
    expect(autoCreateRes.statusCode).toBe(201);
    const createdProd = autoCreateRes.json();
    expect(createdProd.skus[0].skuCode).toBe(`P${createdProd.id}-S01`);
    expect(createdProd.skus[1].skuCode).toBe(`P${createdProd.id}-S02`);

    const firstSkuId = createdProd.skus[0].id as number;
    const secondSkuId = createdProd.skus[1].id as number;

    // 2. Duplicate skuCode within the same product returns 400 DUPLICATE_SKU_CODE
    const selfDupRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/products/${createdProd.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '自动编码茶具',
        coverUrl: 'https://example.com/auto-sku.jpg',
        status: 'ON_SALE',
        skus: [
          { id: firstSkuId, skuCode: 'SAME-CODE', specName: '单杯', priceCents: 3500, stock: 10, isActive: true },
          { id: secondSkuId, skuCode: 'SAME-CODE', specName: '整套', priceCents: 9800, stock: 5, isActive: true }
        ]
      }
    });
    expect(selfDupRes.statusCode).toBe(400);
    expect(selfDupRes.json().code).toBe('DUPLICATE_SKU_CODE');

    // 3. Inline rename to an unused custom code succeeds
    const inlineRenameRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/products/skus/${firstSkuId}/code`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { skuCode: 'CUSTOM-TEA-CUP' }
    });
    expect(inlineRenameRes.statusCode).toBe(200);
    expect(inlineRenameRes.json().skuCode).toBe('CUSTOM-TEA-CUP');

    // 4. Inline rename colliding with another product's SKU (TEST-SKU-1) returns friendly 409 SKU_CODE_EXISTS
    const crossConflictRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/products/skus/${firstSkuId}/code`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { skuCode: 'TEST-SKU-1' }
    });
    expect(crossConflictRes.statusCode).toBe(409);
    expect(crossConflictRes.json().code).toBe('SKU_CODE_EXISTS');
    expect(crossConflictRes.json().message).toContain('测试乌龙茶');

    // 5. Inline rename with blank skuCode auto-regenerates a clean unique code
    const inlineAutoRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/products/skus/${firstSkuId}/code`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { skuCode: '' }
    });
    expect(inlineAutoRes.statusCode).toBe(200);
    expect(inlineAutoRes.json().skuCode).toMatch(new RegExp(`^P${createdProd.id}-S\\d{2}$`));
  });

  it('deduplicates excluded shipping regions and enforces city-level exclusion accurately', async () => {
    const cat = await prisma.category.findFirstOrThrow();

    // Create rule with duplicate & whitespace entries + city-level exclusion "广东/深圳市"
    const ruleRes = await app.inject({
      method: 'POST',
      url: '/api/admin/shipping-rules',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: '省市精细拦截模板',
        isDefault: false,
        baseFeeCents: 1000,
        extraItemFeeCents: 200,
        freeThresholdCents: null,
        excludedProvinces: ['西藏', ' 西藏 ', '广东/深圳市', '广东/深圳市']
      }
    });
    expect(ruleRes.statusCode).toBe(201);
    const cityRule = ruleRes.json();
    expect(cityRule.excludedProvinces).toEqual(['西藏', '广东/深圳市']);

    const prodRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: cityRule.id,
        title: '城市限制测试商品',
        coverUrl: 'https://example.com/city.jpg',
        status: 'ON_SALE',
        skus: [{ skuCode: '', specName: '标准', priceCents: 5000, stock: 10, isActive: true }]
      }
    });
    expect(prodRes.statusCode).toBe(201);
    const citySkuId = prodRes.json().skus[0].id as number;

    // Create two Guangdong addresses: Shenzhen (blocked) and Guangzhou (allowed)
    const [szAddrRes, gzAddrRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/addresses',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          receiverName: '深圳买家',
          receiverPhone: '13800138001',
          province: '广东省',
          city: '深圳市',
          district: '南山区',
          detailAddress: '科技园1号',
          isDefault: false
        }
      }),
      app.inject({
        method: 'POST',
        url: '/api/addresses',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          receiverName: '广州买家',
          receiverPhone: '13800138002',
          province: '广东省',
          city: '广州市',
          district: '天河区',
          detailAddress: '体育西路2号',
          isDefault: false
        }
      })
    ]);
    expect(szAddrRes.statusCode).toBe(201);
    expect(gzAddrRes.statusCode).toBe(201);

    const szPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: szAddrRes.json().id, items: [{ skuId: citySkuId, quantity: 1 }] }
    });
    expect(szPreview.statusCode).toBe(400);
    expect(szPreview.json().code).toBe('REGION_NOT_DELIVERABLE');

    const gzPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { addressId: gzAddrRes.json().id, items: [{ skuId: citySkuId, quantity: 1 }] }
    });
    expect(gzPreview.statusCode).toBe(200);
    expect(gzPreview.json().shippingFeeCents).toBe(1000);
  });

  it('supports product-scoped no-threshold new-customer coupons, coupon editing, and safe deletion', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const rule = await prisma.shippingRule.findFirstOrThrow();

    // Create two products: Product A (allowed) and Product B (excluded from coupon)
    const [prodARes, prodBRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/admin/products',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: cat.id,
          shippingRuleId: rule.id,
          title: '券适用茶A',
          coverUrl: 'https://example.com/a.jpg',
          status: 'ON_SALE',
          skus: [{ skuCode: '', specName: '标准', priceCents: 6000, stock: 20, isActive: true }]
        }
      }),
      app.inject({
        method: 'POST',
        url: '/api/admin/products',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          categoryId: cat.id,
          shippingRuleId: rule.id,
          title: '券不适用茶B',
          coverUrl: 'https://example.com/b.jpg',
          status: 'ON_SALE',
          skus: [{ skuCode: '', specName: '标准', priceCents: 8000, stock: 20, isActive: true }]
        }
      })
    ]);
    const prodA = prodARes.json();
    const prodB = prodBRes.json();
    const skuAId = prodA.skus[0].id as number;
    const skuBId = prodB.skus[0].id as number;

    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const hourLater = new Date(Date.now() + 3_600_000).toISOString();

    // 1. Create a typo no-threshold new-customer coupon, then edit it cleanly via PUT
    const createCpnRes = await app.inject({
      method: 'POST',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '新客5元误写10元',
        couponKind: 'NEW_CUSTOMER',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 0,
        discountAmountCents: 1000,
        applicableProductIds: [prodA.id],
        totalStock: 100,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    expect(createCpnRes.statusCode).toBe(201);
    const createdCpn = createCpnRes.json();
    expect(createdCpn.applicableProductIds).toEqual([prodA.id]);

    // Edit coupon title & amount to ¥5.00
    const editCpnRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/coupons/${createdCpn.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '新客直减5元(限茶A)',
        couponKind: 'NEW_CUSTOMER',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 0,
        discountAmountCents: 500,
        applicableProductIds: [prodA.id],
        totalStock: 100,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    expect(editCpnRes.statusCode).toBe(200);
    expect(editCpnRes.json().title).toBe('新客直减5元(限茶A)');
    expect(editCpnRes.json().discountAmountCents).toBe(500);

    // Create another throwaway coupon with 0 claims and verify DELETE succeeds
    const disposableCpnRes = await app.inject({
      method: 'POST',
      url: '/api/admin/coupons',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '建错可删除的券',
        couponKind: 'NEW_CUSTOMER',
        discountType: 'AMOUNT_OFF',
        minOrderCents: 0,
        discountAmountCents: 500,
        applicableProductIds: [],
        totalStock: 50,
        perUserLimit: 1,
        receiveStartAt: hourAgo,
        receiveEndAt: hourLater,
        validType: 'DAYS_AFTER_CLAIM',
        validDays: 7
      }
    });
    const delDisposableRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/coupons/${disposableCpnRes.json().id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(delDisposableRes.statusCode).toBe(200);

    // 2. Claim coupon as a fresh user
    const freshLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/wechat-login',
      payload: { code: 'fresh_scoped_coupon_buyer' }
    });
    const freshToken = freshLogin.json().token as string;
    const addrRes = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        receiverName: '新客',
        receiverPhone: '13900139000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        detailAddress: '文三路100号',
        isDefault: true
      }
    });
    const freshAddrId = addrRes.json().id as number;

    const claimRes = await app.inject({
      method: 'POST',
      url: `/api/coupons/${createdCpn.id}/claim`,
      headers: { authorization: `Bearer ${freshToken}` }
    });
    expect(claimRes.statusCode).toBe(201);
    const freshUserCouponId = claimRes.json().id as number;

    // 3. Cannot delete a coupon that has already been claimed by a buyer
    const delClaimedRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/coupons/${createdCpn.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(delClaimedRes.statusCode).toBe(400);
    expect(delClaimedRes.json().code).toBe('COUPON_ALREADY_CLAIMED');

    // 4. Previewing only Product B with Prod-A-only coupon must reject with COUPON_NOT_APPLICABLE_TO_PRODUCTS
    const wrongProdPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        addressId: freshAddrId,
        items: [{ skuId: skuBId, quantity: 1 }],
        userCouponId: freshUserCouponId
      }
    });
    expect(wrongProdPreview.statusCode).toBe(400);
    expect(wrongProdPreview.json().code).toBe('COUPON_NOT_APPLICABLE_TO_PRODUCTS');

    // /api/coupons/mine?productIds=prodB marks usableForOrder=false, while prodA marks true
    const [mineForB, mineForA] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/coupons/mine?status=UNUSED&productIds=${prodB.id}`,
        headers: { authorization: `Bearer ${freshToken}` }
      }),
      app.inject({
        method: 'GET',
        url: `/api/coupons/mine?status=UNUSED&productIds=${prodA.id}`,
        headers: { authorization: `Bearer ${freshToken}` }
      })
    ]);
    expect(mineForB.json()[0].usableForOrder).toBe(false);
    expect(mineForA.json()[0].usableForOrder).toBe(true);

    // 5. Mixed order (Product A ¥60 + Product B ¥80 = ¥140) with ¥5 coupon applies ¥5 discount properly
    const mixedPreview = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { authorization: `Bearer ${freshToken}` },
      payload: {
        addressId: freshAddrId,
        items: [
          { skuId: skuAId, quantity: 1 },
          { skuId: skuBId, quantity: 1 }
        ],
        userCouponId: freshUserCouponId
      }
    });
    expect(mixedPreview.statusCode).toBe(200);
    expect(mixedPreview.json().couponDiscountCents).toBe(500);
    expect(mixedPreview.json().itemsAmountCents).toBe(14000);
  });

  it('enforces strong passwords, binds Mini Program staff via one-time token, supports QR web login, and enforces staff RBAC', async () => {
    // 1. Weak numeric-only password is rejected
    const weakRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'weak_staff',
        password: '12345678',
        displayName: '弱密码客服',
        role: 'OPERATOR',
        permissions: ['orders:manage']
      }
    });
    expect(weakRes.statusCode).toBe(400);

    // 2. Create operator with strong password & orders:manage only
    const staffCreateRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'wx_shipper',
        password: 'StaffPass1',
        displayName: '扫码发货员',
        role: 'OPERATOR',
        permissions: ['orders:manage']
      }
    });
    expect(staffCreateRes.statusCode).toBe(201);
    const staffId = staffCreateRes.json().id as number;

    // Fresh WeChat buyer account
    const staffWxLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/wechat-login',
      payload: { code: 'wx_staff_openid_01' }
    });
    const staffWxToken = staffWxLogin.json().token as string;

    // Unbound buyer gets isBound=false and 403 on staff orders
    const unboundProfile = await app.inject({
      method: 'GET',
      url: '/api/staff/profile',
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(unboundProfile.statusCode).toBe(200);
    expect(unboundProfile.json()).toEqual({ isBound: false, staff: null });

    const unboundOrders = await app.inject({
      method: 'GET',
      url: '/api/staff/orders',
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(unboundOrders.statusCode).toBe(403);
    expect(unboundOrders.json().code).toBe('STAFF_NOT_BOUND');

    // 3. Generate bind token and bind Mini Program WeChat account
    const bindTokenRes = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${staffId}/wechat-bind-token`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {}
    });
    expect(bindTokenRes.statusCode).toBe(201);
    const bindScene = bindTokenRes.json().scene as string;

    const doBindRes = await app.inject({
      method: 'POST',
      url: '/api/staff/bind',
      headers: { authorization: `Bearer ${staffWxToken}` },
      payload: { scene: bindScene }
    });
    expect(doBindRes.statusCode).toBe(200);
    expect(doBindRes.json().staff.username).toBe('wx_shipper');

    // One-time bind token cannot be replayed
    const replayBindRes = await app.inject({
      method: 'POST',
      url: '/api/staff/bind',
      headers: { authorization: `Bearer ${staffWxToken}` },
      payload: { scene: bindScene }
    });
    expect(replayBindRes.statusCode).toBe(400);
    expect(replayBindRes.json().code).toBe('INVALID_BIND_TOKEN');

    // 4. Staff mobile workbench RBAC: orders:manage allowed, dashboard:view denied
    const allowedOrders = await app.inject({
      method: 'GET',
      url: '/api/staff/orders',
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(allowedOrders.statusCode).toBe(200);

    const deniedDash = await app.inject({
      method: 'GET',
      url: '/api/staff/dashboard',
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(deniedDash.statusCode).toBe(403);

    // 5. Web admin QR login init -> inspect -> confirm -> exchange (returns only token & adminId) -> replay rejected
    const qrInitRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/qr-login/init',
      payload: {}
    });
    expect(qrInitRes.statusCode).toBe(201);
    const loginScene = qrInitRes.json().scene as string;

    const inspectRes = await app.inject({
      method: 'GET',
      url: `/api/staff/qr-login/inspect?scene=${encodeURIComponent(loginScene)}`,
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(inspectRes.statusCode).toBe(200);
    expect(inspectRes.json().staff.username).toBe('wx_shipper');

    const confirmRes = await app.inject({
      method: 'POST',
      url: '/api/staff/qr-login/confirm',
      headers: { authorization: `Bearer ${staffWxToken}` },
      payload: { scene: loginScene }
    });
    expect(confirmRes.statusCode).toBe(200);

    const statusRes = await app.inject({
      method: 'GET',
      url: `/api/admin/auth/qr-login/status?scene=${encodeURIComponent(loginScene)}`
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toBe('CONFIRMED');

    const exchangeRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/qr-login/exchange',
      payload: { scene: loginScene }
    });
    expect(exchangeRes.statusCode).toBe(200);
    const qrAuth = exchangeRes.json();
    expect(Object.keys(qrAuth).sort()).toEqual(['adminId', 'token']);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/admin/auth/me',
      headers: { authorization: `Bearer ${qrAuth.token}` }
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().username).toBe('wx_shipper');

    const replayExchange = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/qr-login/exchange',
      payload: { scene: loginScene }
    });
    expect(replayExchange.statusCode).toBe(400);

    // 6. Reset password invalidates QR-exchanged admin JWT, and unbinding blocks staff API
    const resetRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/users/${staffId}/reset-password`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { newPassword: 'StaffPass2' }
    });
    expect(resetRes.statusCode).toBe(200);

    const revokedMe = await app.inject({
      method: 'GET',
      url: '/api/admin/auth/me',
      headers: { authorization: `Bearer ${qrAuth.token}` }
    });
    expect(revokedMe.statusCode).toBe(401);

    const unbindRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${staffId}/wechat-bind`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(unbindRes.statusCode).toBe(200);

    const postUnbindOrders = await app.inject({
      method: 'GET',
      url: '/api/staff/orders',
      headers: { authorization: `Bearer ${staffWxToken}` }
    });
    expect(postUnbindOrders.statusCode).toBe(403);
    expect(postUnbindOrders.json().code).toBe('STAFF_NOT_BOUND');
  });

  it('enforces members:manage RBAC, blocks uncompleted buyers from membership, auto-upgrades on COMPLETED trade, protects manual higher tiers, and logs adjustments', async () => {
    await prisma.productSku.update({ where: { id: skuId }, data: { stock: 30 } });

    // 1. Verify strict RBAC separation between promotions:manage and members:manage
    const promoOnlyCreate = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'promo_only_op',
        password: 'PromoOp@2026',
        displayName: '促销专员',
        role: 'OPERATOR',
        permissions: ['promotions:manage']
      }
    });
    expect(promoOnlyCreate.statusCode).toBe(201);

    const memberOnlyCreate = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'member_only_op',
        password: 'MemberOp@2026',
        displayName: '会员专员',
        role: 'OPERATOR',
        permissions: ['members:manage']
      }
    });
    expect(memberOnlyCreate.statusCode).toBe(201);

    const promoLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'promo_only_op', password: 'PromoOp@2026' }
    });
    const promoOnlyToken = promoLogin.json().token as string;

    const memberLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'member_only_op', password: 'MemberOp@2026' }
    });
    const memberOnlyToken = memberLogin.json().token as string;

    // promo_only cannot access /api/admin/members or create member levels, but can read simulator options
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/members',
          headers: { authorization: `Bearer ${promoOnlyToken}` }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/promotions/member-levels',
          headers: { authorization: `Bearer ${promoOnlyToken}` }
        })
      ).statusCode
    ).toBe(200);

    // member_only can access member routes & isolated product picker, but cannot access promotions or products
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/members/products',
          headers: { authorization: `Bearer ${memberOnlyToken}` }
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/coupons',
          headers: { authorization: `Bearer ${memberOnlyToken}` }
        })
      ).statusCode
    ).toBe(403);

    // 2. Define tiered member levels with explicit COMPLETED trade thresholds
    const silverRes = await app.inject({
      method: 'POST',
      url: '/api/admin/member-levels',
      headers: { authorization: `Bearer ${memberOnlyToken}` },
      payload: {
        name: '成交银卡会员',
        code: 'SILVER_TRADE',
        discountBps: 9800,
        minCompletedOrders: 1,
        minSpendCents: 0,
        autoUpgradeEnabled: true,
        sortOrder: 150
      }
    });
    expect(silverRes.statusCode).toBe(201);
    const silverId = silverRes.json().id as number;

    const goldRes = await app.inject({
      method: 'POST',
      url: '/api/admin/member-levels',
      headers: { authorization: `Bearer ${memberOnlyToken}` },
      payload: {
        name: '成交金卡会员',
        code: 'GOLD_TRADE',
        discountBps: 8500,
        minCompletedOrders: 2,
        minSpendCents: 10000,
        autoUpgradeEnabled: true,
        sortOrder: 250
      }
    });
    expect(goldRes.statusCode).toBe(201);
    const goldId = goldRes.json().id as number;

    const blackManualRes = await app.inject({
      method: 'POST',
      url: '/api/admin/member-levels',
      headers: { authorization: `Bearer ${memberOnlyToken}` },
      payload: {
        name: '黑金特邀会员',
        code: 'BLACK_MANUAL',
        discountBps: 7500,
        minCompletedOrders: 0,
        minSpendCents: 0,
        autoUpgradeEnabled: false,
        sortOrder: 500
      }
    });
    expect(blackManualRes.statusCode).toBe(201);
    const blackManualId = blackManualRes.json().id as number;

    // 3. New buyer has 0 purchases -> must be non-member even after unpaid & cancelled orders
    const buyerLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/wechat-login',
      payload: { code: 'member_lifecycle_buyer' }
    });
    const buyerToken = buyerLogin.json().token as string;
    const buyerId = buyerLogin.json().userId as number;

    const addrRes = await app.inject({
      method: 'POST',
      url: '/api/addresses',
      headers: { authorization: `Bearer ${buyerToken}` },
      payload: {
        receiverName: '成长测试买家',
        receiverPhone: '13900139000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        detailAddress: '文三路100号',
        isDefault: true
      }
    });
    const addrId = addrRes.json().id as number;

    const initialMe = await app.inject({
      method: 'GET',
      url: '/api/member/me',
      headers: { authorization: `Bearer ${buyerToken}` }
    });
    expect(initialMe.statusCode).toBe(200);
    expect(initialMe.json().isMember).toBe(false);
    expect(initialMe.json().memberLevel).toBeNull();
    expect(Array.isArray(initialMe.json().levels)).toBe(true);
    expect(
      initialMe.json().levels.some((l: { code: string }) => l.code === 'SILVER_TRADE')
    ).toBe(true);

    // Cancelled order does NOT make user a member
    const cancelOrderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${buyerToken}` },
      payload: { addressId: addrId, items: [{ skuId, quantity: 1 }] }
    });
    expect(cancelOrderRes.statusCode).toBe(201);
    await app.inject({
      method: 'POST',
      url: `/api/orders/${cancelOrderRes.json().id}/cancel`,
      headers: { authorization: `Bearer ${buyerToken}` }
    });

    // Helper to create -> pay -> ship -> confirmReceipt
    const completeOneOrder = async (quantity: number) => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${buyerToken}` },
        payload: { addressId: addrId, items: [{ skuId, quantity }] }
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json();

      await orderService.markOrderPaid(
        created.orderNo,
        `wx_member_tx_${created.id}_${Date.now()}`,
        created.totalAmountCents,
        '{}'
      );

      // Still NOT a member before shipping & confirming receipt (trade completion)
      const shipRes = await app.inject({
        method: 'POST',
        url: `/api/admin/orders/${created.id}/ship`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { expressCompanyCode: 'SF', trackingNumber: `SF_MBR_${created.id}` }
      });
      expect(shipRes.statusCode).toBe(200);

      const confirmRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${created.id}/confirm-receipt`,
        headers: { authorization: `Bearer ${buyerToken}` }
      });
      expect(confirmRes.statusCode).toBe(200);
      return confirmRes.json();
    };

    // 4. Before 1st trade finishes, verify still non-member in paid/shipped state
    const firstOrderCreate = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${buyerToken}` },
      payload: { addressId: addrId, items: [{ skuId, quantity: 1 }] }
    });
    const firstOrder = firstOrderCreate.json();
    await orderService.markOrderPaid(
      firstOrder.orderNo,
      `wx_member_first_${firstOrder.id}`,
      firstOrder.totalAmountCents,
      '{}'
    );

    const midMe = await app.inject({
      method: 'GET',
      url: '/api/member/me',
      headers: { authorization: `Bearer ${buyerToken}` }
    });
    expect(midMe.json().isMember).toBe(false);

    // Filter non-members ledger shows this buyer as non-member
    const nonMembersLedger = await app.inject({
      method: 'GET',
      url: `/api/admin/members?filter=non_members&search=${buyerId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` }
    });
    expect(nonMembersLedger.statusCode).toBe(200);
    expect(nonMembersLedger.json().items).toHaveLength(1);
    expect(nonMembersLedger.json().items[0].memberStatus).toBe('NON_MEMBER');
    expect(nonMembersLedger.json().items[0].completedOrdersCount).toBe(0);

    // Ship & confirm receipt -> 1st COMPLETED order triggers SILVER_TRADE auto-membership!
    await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${firstOrder.id}/ship`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expressCompanyCode: 'SF', trackingNumber: `SF_FIRST_${firstOrder.id}` }
    });
    const firstConfirm = await app.inject({
      method: 'POST',
      url: `/api/orders/${firstOrder.id}/confirm-receipt`,
      headers: { authorization: `Bearer ${buyerToken}` }
    });
    expect(firstConfirm.statusCode).toBe(200);
    expect(firstConfirm.json().status).toBe('COMPLETED');
    expect(firstConfirm.json().memberUpgrade.upgraded).toBe(true);
    expect(firstConfirm.json().memberUpgrade.newLevelId).toBe(silverId);

    // 5. Complete 2nd order -> total spend exceeds 10000 cents & 2 COMPLETED orders -> upgrades to GOLD_TRADE
    const secondConfirm = await completeOneOrder(2);
    expect(secondConfirm.memberUpgrade.upgraded).toBe(true);
    expect(secondConfirm.memberUpgrade.newLevelId).toBe(goldId);

    const membersLedger = await app.inject({
      method: 'GET',
      url: `/api/admin/members?filter=members&search=${buyerId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` }
    });
    expect(membersLedger.statusCode).toBe(200);
    expect(membersLedger.json().items[0].memberStatus).toBe('ACTIVE');
    expect(membersLedger.json().items[0].memberLevel.id).toBe(goldId);
    expect(membersLedger.json().items[0].completedOrdersCount).toBe(2);

    // 6. Manual adjustment to BLACK_MANUAL is protected against downgrade on subsequent completed order
    const manualGrant = await app.inject({
      method: 'PUT',
      url: `/api/admin/members/${buyerId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` },
      payload: {
        memberLevelId: blackManualId,
        memberExpireAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        reason: '线下大客户特批黑金会员'
      }
    });
    expect(manualGrant.statusCode).toBe(200);
    expect(manualGrant.json().memberLevelId).toBe(blackManualId);

    const thirdConfirm = await completeOneOrder(1);
    expect(thirdConfirm.memberUpgrade.upgraded).toBe(false);

    const afterThirdMe = await app.inject({
      method: 'GET',
      url: '/api/member/me',
      headers: { authorization: `Bearer ${buyerToken}` }
    });
    expect(afterThirdMe.json().memberLevel.id).toBe(blackManualId);
    expect(afterThirdMe.json().completedOrdersCount).toBe(3);

    // 7. Logs & safe level deletion guard
    const logsRes = await app.inject({
      method: 'GET',
      url: `/api/admin/members/${buyerId}/logs`,
      headers: { authorization: `Bearer ${memberOnlyToken}` }
    });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().length).toBeGreaterThanOrEqual(3);
    expect(logsRes.json()[0].source).toBe('ADMIN_MANUAL');
    expect(logsRes.json()[0].reason).toBe('线下大客户特批黑金会员');

    const blockedDelete = await app.inject({
      method: 'DELETE',
      url: `/api/admin/member-levels/${blackManualId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` }
    });
    expect(blockedDelete.statusCode).toBe(400);
    expect(blockedDelete.json().code).toBe('MEMBER_LEVEL_IN_USE');

    // Revoke membership back to non-member, then delete unused tier safely
    const revokeRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/members/${buyerId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` },
      payload: { memberLevelId: null, reason: '测试退回非会员' }
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().memberLevelId).toBeNull();

    const safeDelete = await app.inject({
      method: 'DELETE',
      url: `/api/admin/member-levels/${blackManualId}`,
      headers: { authorization: `Bearer ${memberOnlyToken}` }
    });
    expect(safeDelete.statusCode).toBe(200);
  });

  it('supports home Banner showcase endpoint, isFeatured toggles, fallback auto-bestsellers, and hides off-sale featured items', async () => {
    const cat = await prisma.category.findFirstOrThrow({ where: { isActive: true } });
    const rule = await prisma.shippingRule.findFirstOrThrow();

    // Ensure clean baseline with no manually featured products -> AUTO_BESTSELLERS fallback
    await prisma.product.updateMany({ data: { isFeatured: false } });
    const autoShowcaseRes = await app.inject({
      method: 'GET',
      url: '/api/home/showcase'
    });
    expect(autoShowcaseRes.statusCode).toBe(200);
    expect(autoShowcaseRes.json().mode).toBe('AUTO_BESTSELLERS');
    expect(autoShowcaseRes.json().items.length).toBeGreaterThan(0);

    // Create 2 products: one featured ON_SALE, one featured OFF_SALE
    const featuredOnRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '首页精选Banner主推款',
        coverUrl: 'https://example.com/featured-on.jpg',
        status: 'ON_SALE',
        isFeatured: true,
        skus: [{ skuCode: '', specName: '主推规格', priceCents: 18800, stock: 10, isActive: true }]
      }
    });
    expect(featuredOnRes.statusCode).toBe(201);
    const featuredOnId = featuredOnRes.json().id as number;
    expect(featuredOnRes.json().isFeatured).toBe(true);

    const featuredOffRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categoryId: cat.id,
        shippingRuleId: rule.id,
        title: '已下架隐藏Banner款',
        coverUrl: 'https://example.com/featured-off.jpg',
        status: 'OFF_SALE',
        isFeatured: true,
        skus: [{ skuCode: '', specName: '下架规格', priceCents: 9900, stock: 5, isActive: true }]
      }
    });
    expect(featuredOffRes.statusCode).toBe(201);

    // Non-product operator cannot toggle featured
    const promoOpLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'promo_only_op', password: 'PromoOp@2026' }
    });
    const noPermToggle = await app.inject({
      method: 'PUT',
      url: `/api/admin/products/${featuredOnId}/featured`,
      headers: { authorization: `Bearer ${promoOpLogin.json().token}` },
      payload: { isFeatured: false }
    });
    expect(noPermToggle.statusCode).toBe(403);

    // Showcase returns only ON_SALE featured product under FEATURED mode
    const featuredShowcaseRes = await app.inject({
      method: 'GET',
      url: '/api/home/showcase'
    });
    expect(featuredShowcaseRes.statusCode).toBe(200);
    expect(featuredShowcaseRes.json().mode).toBe('FEATURED');
    expect(featuredShowcaseRes.json().items).toHaveLength(1);
    expect(featuredShowcaseRes.json().items[0].id).toBe(featuredOnId);
    expect(featuredShowcaseRes.json().items[0].skus[0].effectivePriceCents).toBe(18800);

    // Admin toggles featured off -> falls back cleanly to AUTO_BESTSELLERS
    const toggleOffRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/products/${featuredOnId}/featured`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { isFeatured: false }
    });
    expect(toggleOffRes.statusCode).toBe(200);
    expect(toggleOffRes.json().isFeatured).toBe(false);

    // Storefront Domain: RBAC isolation, custom banners, and manual showcase ordering
    const sfOperatorRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'storefront_op',
        password: 'StorefrontOp@1',
        displayName: '首页装修专员',
        role: 'OPERATOR',
        permissions: ['storefront:manage']
      }
    });
    expect(sfOperatorRes.statusCode).toBe(201);

    const sfLoginRes = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/login',
      payload: { username: 'storefront_op', password: 'StorefrontOp@1' }
    });
    const sfToken = sfLoginRes.json().token as string;

    // promo_only_op cannot access storefront config; storefront_op cannot access /api/admin/products
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/storefront/config',
          headers: { authorization: `Bearer ${promoOpLogin.json().token}` }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/products',
          headers: { authorization: `Bearer ${sfToken}` }
        })
      ).statusCode
    ).toBe(403);
    const sfProdsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/storefront/products',
      headers: { authorization: `Bearer ${sfToken}` }
    });
    expect(sfProdsRes.statusCode).toBe(200);
    expect(sfProdsRes.json().length).toBeGreaterThanOrEqual(2);

    // Create custom banner linking to featuredOnId -> home showcase switches to CUSTOM_BANNERS
    const bannerCreateRes = await app.inject({
      method: 'POST',
      url: '/api/admin/storefront/banners',
      headers: { authorization: `Bearer ${sfToken}` },
      payload: {
        title: '自定义春季Banner主推',
        subtitle: '限时直降推荐',
        badgeText: '店铺特荐',
        imageUrl: 'https://example.com/custom-banner.jpg',
        linkType: 'PRODUCT',
        linkProductId: featuredOnId,
        sortOrder: 200,
        isActive: true
      }
    });
    expect(bannerCreateRes.statusCode).toBe(201);
    const bannerId = bannerCreateRes.json().id as number;

    // Update storefront config to MANUAL ordering + 3 columns + custom section titles
    const otherOnSaleId = sfProdsRes
      .json()
      .find((p: { id: number }) => p.id !== featuredOnId).id as number;
    const cfgUpdateRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/storefront/config',
      headers: { authorization: `Bearer ${sfToken}` },
      payload: {
        bannerEnabled: true,
        bannerAutoplay: false,
        bannerIntervalMs: 3000,
        showcaseEnabled: true,
        showcaseTitle: '镇店热销横滑',
        showcaseSubtitle: '点箭头翻页',
        showcaseSource: 'MANUAL',
        showcaseProductIds: [otherOnSaleId, featuredOnId],
        showcaseColumns: 3,
        showcaseLimit: 12,
        feedEnabled: true,
        feedTitle: '全部茶器好物',
        showSalesCount: false
      }
    });
    expect(cfgUpdateRes.statusCode).toBe(200);

    const customHomeRes = await app.inject({
      method: 'GET',
      url: '/api/home/showcase'
    });
    expect(customHomeRes.statusCode).toBe(200);
    expect(customHomeRes.json().mode).toBe('CUSTOM_BANNERS');
    expect(customHomeRes.json().config.showcaseTitle).toBe('镇店热销横滑');
    expect(customHomeRes.json().config.showcaseColumns).toBe(3);
    expect(customHomeRes.json().config.showSalesCount).toBe(false);
    expect(customHomeRes.json().banners).toHaveLength(1);
    expect(customHomeRes.json().banners[0].priceCents).toBe(18800);
    expect(customHomeRes.json().items.map((i: { id: number }) => i.id)).toEqual([
      otherOnSaleId,
      featuredOnId
    ]);

    // Delete banner & disable banner module cleanly
    const delBannerRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/storefront/banners/${bannerId}`,
      headers: { authorization: `Bearer ${sfToken}` }
    });
    expect(delBannerRes.statusCode).toBe(200);

    await app.inject({
      method: 'PUT',
      url: '/api/admin/storefront/config',
      headers: { authorization: `Bearer ${sfToken}` },
      payload: {
        bannerEnabled: false,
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
      }
    });

    const hiddenBannerRes = await app.inject({
      method: 'GET',
      url: '/api/home/showcase'
    });
    expect(hiddenBannerRes.statusCode).toBe(200);
    expect(hiddenBannerRes.json().banners).toHaveLength(0);
    expect(hiddenBannerRes.json().config.showcaseColumns).toBe(4);
  });
});
