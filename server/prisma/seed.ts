import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { ALL_ADMIN_PERMISSIONS } from '../src/modules/auth/auth.service.js';

const prisma = new PrismaClient();

async function seed(): Promise<void> {
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@2026!';
  const passwordHash = await bcrypt.hash(adminPassword, 10);

  await prisma.adminUser.upsert({
    where: { username: 'admin' },
    update: {
      permissions: JSON.stringify([...ALL_ADMIN_PERMISSIONS]),
      isActive: true
    },
    create: {
      username: 'admin',
      passwordHash,
      displayName: '系统主管理员',
      role: 'SUPER_ADMIN',
      permissions: JSON.stringify([...ALL_ADMIN_PERMISSIONS]),
      isActive: true
    }
  });

  const defaultRule = await prisma.shippingRule.upsert({
    where: { name: '全国标准运费（满99包邮）' },
    update: {},
    create: {
      name: '全国标准运费（满99包邮）',
      isDefault: true,
      baseFeeCents: 800,
      extraItemFeeCents: 200,
      freeThresholdCents: 9900,
      excludedProvinces: JSON.stringify(['西藏', '新疆'])
    }
  });

  await prisma.memberLevel.upsert({
    where: { code: 'NORMAL' },
    update: {
      minCompletedOrders: 1,
      minSpendCents: 0,
      autoUpgradeEnabled: true,
      description: '成功交易满 1 单自动成为普通会员（未交易客户为非会员）'
    },
    create: {
      name: '普通会员',
      code: 'NORMAL',
      discountBps: 10000,
      minCompletedOrders: 1,
      minSpendCents: 0,
      autoUpgradeEnabled: true,
      description: '成功交易满 1 单自动成为普通会员（未交易客户为非会员）',
      isDefault: true,
      isActive: true,
      sortOrder: 10
    }
  });

  await prisma.memberLevel.upsert({
    where: { code: 'VIP' },
    update: {
      minCompletedOrders: 3,
      minSpendCents: 50000,
      autoUpgradeEnabled: true,
      description: '成功交易满 3 单且累计消费满 ¥500.00 自动晋级，全店享 9 折起'
    },
    create: {
      name: 'VIP金卡会员',
      code: 'VIP',
      discountBps: 9000,
      minCompletedOrders: 3,
      minSpendCents: 50000,
      autoUpgradeEnabled: true,
      description: '成功交易满 3 单且累计消费满 ¥500.00 自动晋级，全店享 9 折起',
      isDefault: false,
      isActive: true,
      sortOrder: 100
    }
  });

  await prisma.pricingRuleConfig.upsert({
    where: { id: 1 },
    update: {
      itemVsMemberMode: 'STACK_MEMBER_FIRST',
      couponStackPolicy: 'ALLOW_WITH_DISCOUNTS',
      discountOrderMode: 'PERCENT_THEN_AMOUNT',
      couponPriorityOrder: JSON.stringify(['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF'])
    },
    create: {
      id: 1,
      itemVsMemberMode: 'STACK_MEMBER_FIRST',
      couponStackPolicy: 'ALLOW_WITH_DISCOUNTS',
      discountOrderMode: 'PERCENT_THEN_AMOUNT',
      couponPriorityOrder: JSON.stringify(['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF']),
      minPayRatioBps: 0
    }
  });

  const catTea = await prisma.category.upsert({
    where: { name: '精选茗茶' },
    update: {},
    create: { name: '精选茗茶', sortOrder: 100, isActive: true }
  });

  const catWare = await prisma.category.upsert({
    where: { name: '生活器物' },
    update: {},
    create: { name: '生活器物', sortOrder: 90, isActive: true }
  });

  const existingProduct = await prisma.product.findFirst({
    where: { title: '高山乌龙礼盒装' }
  });

  if (!existingProduct) {
    await prisma.product.create({
      data: {
        categoryId: catTea.id,
        shippingRuleId: defaultRule.id,
        title: '高山乌龙礼盒装',
        subtitle: '当季新采 · 顺丰冷链直发',
        coverUrl: 'https://dummyimage.com/600x600/1f2937/f9fafb&text=Oolong+Tea',
        galleryUrls: JSON.stringify([
          'https://dummyimage.com/800x800/1f2937/f9fafb&text=Oolong+1',
          'https://dummyimage.com/800x800/374151/f9fafb&text=Oolong+2'
        ]),
        descriptionHtml: '<p>精选高海拔生态茶园鲜叶，传统炭焙工艺，香气清雅持久。</p>',
        status: 'ON_SALE',
        isFeatured: true,
        sortOrder: 100,
        skus: {
          create: [
            {
              skuCode: 'TEA-OOLONG-150G',
              specName: '150g 品鉴罐装',
              priceCents: 6800,
              originalPriceCents: 8800,
              stock: 50,
              isActive: true
            },
            {
              skuCode: 'TEA-OOLONG-300G',
              specName: '300g 礼盒装',
              priceCents: 12800,
              originalPriceCents: 16800,
              stock: 30,
              isActive: true
            }
          ]
        }
      }
    });
  }

  const existingCup = await prisma.product.findFirst({
    where: { title: '手工粗陶品茗杯' }
  });

  if (!existingCup) {
    await prisma.product.create({
      data: {
        categoryId: catWare.id,
        shippingRuleId: defaultRule.id,
        title: '手工粗陶品茗杯',
        subtitle: '景德镇手作 · 高温还原烧',
        coverUrl: 'https://dummyimage.com/600x600/334155/f8fafc&text=Ceramic+Cup',
        galleryUrls: JSON.stringify([
          'https://dummyimage.com/800x800/334155/f8fafc&text=Cup+1'
        ]),
        descriptionHtml: '<p>天然矿物釉面，温润贴手，容量 75ml，防烫耐看。</p>',
        status: 'ON_SALE',
        isFeatured: true,
        sortOrder: 90,
        skus: {
          create: [
            {
              skuCode: 'CUP-MIST-75',
              specName: '雾灰釉 · 单杯',
              priceCents: 4500,
              originalPriceCents: 5900,
              stock: 40,
              isActive: true
            },
            {
              skuCode: 'CUP-INK-PAIR',
              specName: '墨釉 · 对杯礼盒',
              priceCents: 8600,
              originalPriceCents: 10800,
              stock: 20,
              isActive: true
            }
          ]
        }
      }
    });
  }

  await prisma.storefrontConfig.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      bannerEnabled: true,
      bannerAutoplay: true,
      bannerIntervalMs: 4500,
      showcaseEnabled: true,
      showcaseTitle: '热销好物橱窗',
      showcaseSubtitle: '左右滑 / 点箭头',
      showcaseSource: 'AUTO_FEATURED',
      showcaseProductIds: '[]',
      showcaseColumns: 4,
      showcaseLimit: 12,
      feedEnabled: true,
      feedTitle: '全部精选好物',
      showSalesCount: true
    }
  });

  console.log('Seed completed. Default admin username=admin password=' + adminPassword);
}

seed()
  .catch((err) => {
    console.error('[CRITICAL] Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
