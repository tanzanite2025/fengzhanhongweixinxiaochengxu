import type { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';

export type PrismaTx = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

export interface ActiveMemberLevelInfo {
  id: number;
  name: string;
  code: string;
  discountBps: number;
  isActive: boolean;
  sortOrder?: number;
  memberExpireAt?: Date | null;
}

export interface BuyerTradeStats {
  completedOrdersCount: number;
  completedSpendCents: number;
}

export interface MemberUpgradeOutcome {
  upgraded: boolean;
  previousLevelId: number | null;
  previousLevelName: string | null;
  newLevelId: number | null;
  newLevelName: string | null;
}

export type MemberAccountFilter = 'all' | 'members' | 'non_members' | 'expired';

export interface ListMemberAccountsQuery {
  filter?: MemberAccountFilter;
  levelId?: number;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateOrUpdateMemberLevelInput {
  name: string;
  code: string;
  discountBps: number;
  minCompletedOrders: number;
  minSpendCents: number;
  autoUpgradeEnabled: boolean;
  description?: string | null;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface AssignMemberInput {
  userId: number;
  memberLevelId: number | null;
  memberExpireAt?: Date | null;
  operatorAdminId: number;
  reason?: string | null;
}

/**
 * Dedicated Member Domain Service.
 * Manages membership eligibility, transaction-triggered auto-upgrades (only after COMPLETED trades),
 * manual admin adjustments with full audit logging, level definitions, and SKU member prices.
 */
export class MemberService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Resolve a buyer's currently active and unexpired member level, returning null if none or expired.
   */
  public async getActiveMemberLevel(
    userId: number,
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<ActiveMemberLevelInfo | null> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        memberLevelId: true,
        memberExpireAt: true,
        memberLevel: {
          select: {
            id: true,
            name: true,
            code: true,
            discountBps: true,
            isActive: true,
            sortOrder: true
          }
        }
      }
    });

    if (!user || !user.memberLevel || !user.memberLevel.isActive) {
      return null;
    }
    if (user.memberExpireAt && user.memberExpireAt.getTime() <= now.getTime()) {
      return null;
    }

    return {
      ...user.memberLevel,
      memberExpireAt: user.memberExpireAt
    };
  }

  /**
   * Aggregate a single buyer's successful (COMPLETED) trade count and cumulative payment cents.
   */
  public async getBuyerTradeStats(
    userId: number,
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<BuyerTradeStats> {
    const agg = await db.order.aggregate({
      where: {
        userId,
        status: 'COMPLETED'
      },
      _count: { _all: true },
      _sum: { totalAmountCents: true }
    });

    return {
      completedOrdersCount: agg._count._all,
      completedSpendCents: agg._sum.totalAmountCents ?? 0
    };
  }

  /**
   * Batch-aggregate COMPLETED order metrics for a set of user IDs in a single query.
   */
  public async getBatchBuyerTradeStats(
    userIds: number[],
    db: PrismaClient | PrismaTx = this.prisma
  ): Promise<Map<number, BuyerTradeStats>> {
    const map = new Map<number, BuyerTradeStats>();
    if (userIds.length === 0) {
      return map;
    }

    const grouped = await db.order.groupBy({
      by: ['userId'],
      where: {
        userId: { in: userIds },
        status: 'COMPLETED'
      },
      _count: { _all: true },
      _sum: { totalAmountCents: true }
    });

    for (const row of grouped) {
      map.set(row.userId, {
        completedOrdersCount: row._count._all,
        completedSpendCents: row._sum.totalAmountCents ?? 0
      });
    }
    return map;
  }

  /**
   * Evaluate and automatically assign/upgrade membership after a successful trade (COMPLETED).
   * Guarantees:
   * - Buyers with 0 COMPLETED orders are never promoted to member automatically.
   * - Only active levels with autoUpgradeEnabled=true participate.
   * - Never downgrades an active, unexpired higher tier (protects manual VIP grants).
   */
  public async evaluateAndUpgradeOnTradeSuccess(
    userId: number,
    orderId: number | null,
    now: Date = new Date(),
    db: PrismaClient | PrismaTx = this.prisma,
    source: 'AUTO_TRADE' | 'RECALCULATE' = 'AUTO_TRADE',
    operatorAdminId: number | null = null
  ): Promise<MemberUpgradeOutcome> {
    const stats = await this.getBuyerTradeStats(userId, db);
    if (stats.completedOrdersCount < 1) {
      return {
        upgraded: false,
        previousLevelId: null,
        previousLevelName: null,
        newLevelId: null,
        newLevelName: null
      };
    }

    const [user, eligibleLevels] = await Promise.all([
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          memberLevelId: true,
          memberExpireAt: true,
          memberLevel: {
            select: {
              id: true,
              name: true,
              isActive: true,
              sortOrder: true
            }
          }
        }
      }),
      db.memberLevel.findMany({
        where: {
          isActive: true,
          autoUpgradeEnabled: true
        },
        orderBy: [
          { sortOrder: 'desc' },
          { minSpendCents: 'desc' },
          { minCompletedOrders: 'desc' },
          { id: 'desc' }
        ]
      })
    ]);

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', '用户不存在，无法执行会员定级');
    }

    const bestMatch = eligibleLevels.find(
      (lvl) =>
        stats.completedOrdersCount >= lvl.minCompletedOrders &&
        stats.completedSpendCents >= lvl.minSpendCents
    );

    const prevId = user.memberLevelId ?? null;
    const prevName = user.memberLevel?.name ?? null;

    if (!bestMatch) {
      return {
        upgraded: false,
        previousLevelId: prevId,
        previousLevelName: prevName,
        newLevelId: prevId,
        newLevelName: prevName
      };
    }

    const hasValidCurrent = Boolean(
      user.memberLevel &&
        user.memberLevel.isActive &&
        (!user.memberExpireAt || user.memberExpireAt.getTime() > now.getTime())
    );

    // Protect manual or higher-ranked active tiers from accidental downgrade.
    if (hasValidCurrent && user.memberLevel) {
      if (user.memberLevel.id === bestMatch.id) {
        return {
          upgraded: false,
          previousLevelId: prevId,
          previousLevelName: prevName,
          newLevelId: prevId,
          newLevelName: prevName
        };
      }
      if (bestMatch.sortOrder <= user.memberLevel.sortOrder) {
        return {
          upgraded: false,
          previousLevelId: prevId,
          previousLevelName: prevName,
          newLevelId: prevId,
          newLevelName: prevName
        };
      }
    }

    await db.user.update({
      where: { id: userId },
      data: {
        memberLevelId: bestMatch.id,
        memberExpireAt: null
      }
    });

    const spendYuan = (stats.completedSpendCents / 100).toFixed(2);
    const reasonPrefix = orderId ? `订单 #${orderId} 交易成功` : '系统按成长规则重算';
    const reason = `${reasonPrefix}（累计完成 ${stats.completedOrdersCount} 单 / ¥${spendYuan}），${
      hasValidCurrent ? `晋级为「${bestMatch.name}」` : `授予「${bestMatch.name}」`
    }`;

    await db.memberLevelLog.create({
      data: {
        userId,
        fromLevelId: prevId,
        fromLevelName: prevName,
        toLevelId: bestMatch.id,
        toLevelName: bestMatch.name,
        source,
        orderId,
        operatorAdminId,
        reason
      }
    });

    return {
      upgraded: true,
      previousLevelId: prevId,
      previousLevelName: prevName,
      newLevelId: bestMatch.id,
      newLevelName: bestMatch.name
    };
  }

  /**
   * Manually assign, upgrade, downgrade, or revoke (memberLevelId=null) a buyer's membership
   * with optional expiration and mandatory audit log persistence.
   */
  public async assignMemberManually(input: AssignMemberInput) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        include: {
          memberLevel: { select: { id: true, name: true } }
        }
      });
      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
      }

      let targetLevel: { id: number; name: string } | null = null;
      if (input.memberLevelId !== null) {
        const found = await tx.memberLevel.findUnique({
          where: { id: input.memberLevelId },
          select: { id: true, name: true }
        });
        if (!found) {
          throw new AppError(404, 'MEMBER_LEVEL_NOT_FOUND', '会员等级不存在');
        }
        targetLevel = found;
      }

      const nextExpireAt = input.memberLevelId === null ? null : input.memberExpireAt ?? null;

      const updated = await tx.user.update({
        where: { id: input.userId },
        data: {
          memberLevelId: input.memberLevelId,
          memberExpireAt: nextExpireAt
        },
        include: { memberLevel: true }
      });

      const fromName = user.memberLevel?.name ?? '非会员';
      const toName = targetLevel?.name ?? '非会员';
      const expiryNote = nextExpireAt
        ? `（有效期至 ${nextExpireAt.toISOString().slice(0, 10)}）`
        : '';
      const defaultReason = `管理员手动调整：${fromName} -> ${toName}${expiryNote}`;

      await tx.memberLevelLog.create({
        data: {
          userId: input.userId,
          fromLevelId: user.memberLevelId ?? null,
          fromLevelName: user.memberLevel?.name ?? null,
          toLevelId: targetLevel?.id ?? null,
          toLevelName: targetLevel?.name ?? null,
          source: 'ADMIN_MANUAL',
          operatorAdminId: input.operatorAdminId,
          reason: input.reason?.trim() ? input.reason.trim() : defaultReason
        }
      });

      return updated;
    });
  }

  /**
   * Re-evaluate all buyers who have at least 1 COMPLETED order against current auto-upgrade rules.
   */
  public async recalculateAllCompletedBuyers(
    operatorAdminId: number,
    now: Date = new Date()
  ): Promise<{ scannedCount: number; upgradedCount: number }> {
    const completedBuyers = await this.prisma.order.groupBy({
      by: ['userId'],
      where: { status: 'COMPLETED' }
    });

    let upgradedCount = 0;
    for (const row of completedBuyers) {
      const outcome = await this.prisma.$transaction((tx) =>
        this.evaluateAndUpgradeOnTradeSuccess(
          row.userId,
          null,
          now,
          tx,
          'RECALCULATE',
          operatorAdminId
        )
      );
      if (outcome.upgraded) {
        upgradedCount += 1;
      }
    }

    return {
      scannedCount: completedBuyers.length,
      upgradedCount
    };
  }

  /**
   * List member & non-member accounts with status summary, search, filtering, pagination,
   * and completed-trade stats.
   */
  public async listMemberAccounts(query: ListMemberAccountsQuery, now: Date = new Date()) {
    const filter: MemberAccountFilter = query.filter ?? 'all';
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const trimmedSearch = query.search?.trim() ?? '';

    const activeWhere: Prisma.UserWhereInput = {
      memberLevelId: { not: null },
      memberLevel: { isActive: true },
      OR: [{ memberExpireAt: null }, { memberExpireAt: { gt: now } }]
    };

    const nonMemberWhere: Prisma.UserWhereInput = {
      memberLevelId: null
    };

    const expiredWhere: Prisma.UserWhereInput = {
      memberLevelId: { not: null },
      OR: [{ memberExpireAt: { lte: now } }, { memberLevel: { isActive: false } }]
    };

    const andFilters: Prisma.UserWhereInput[] = [];
    if (filter === 'members') {
      andFilters.push(activeWhere);
    } else if (filter === 'non_members') {
      andFilters.push(nonMemberWhere);
    } else if (filter === 'expired') {
      andFilters.push(expiredWhere);
    }

    if (query.levelId) {
      andFilters.push({ memberLevelId: query.levelId });
    }

    if (trimmedSearch.length > 0) {
      const searchConditions: Prisma.UserWhereInput[] = [
        { nickname: { contains: trimmedSearch } },
        { openId: { contains: trimmedSearch } },
        { phone: { contains: trimmedSearch } }
      ];
      const numericText = trimmedSearch.startsWith('#') ? trimmedSearch.slice(1) : trimmedSearch;
      if (/^\d+$/.test(numericText)) {
        const parsedId = Number(numericText);
        if (Number.isSafeInteger(parsedId) && parsedId > 0) {
          searchConditions.push({ id: parsedId });
        }
      }
      andFilters.push({ OR: searchConditions });
    }

    const where: Prisma.UserWhereInput = andFilters.length > 0 ? { AND: andFilters } : {};

    const [
      totalUsers,
      activeMemberCount,
      nonMemberCount,
      expiredMemberCount,
      filteredTotal,
      users
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: activeWhere }),
      this.prisma.user.count({ where: nonMemberWhere }),
      this.prisma.user.count({ where: expiredWhere }),
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          openId: true,
          nickname: true,
          avatarUrl: true,
          phone: true,
          memberLevelId: true,
          memberExpireAt: true,
          createdAt: true,
          memberLevel: {
            select: { id: true, name: true, code: true, discountBps: true, isActive: true }
          },
          _count: { select: { orders: true, coupons: true } }
        },
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    const tradeStatsByUser = await this.getBatchBuyerTradeStats(users.map((u) => u.id));

    const items = users.map((u) => {
      const stats = tradeStatsByUser.get(u.id) ?? {
        completedOrdersCount: 0,
        completedSpendCents: 0
      };
      let memberStatus: 'ACTIVE' | 'NON_MEMBER' | 'EXPIRED' = 'NON_MEMBER';
      if (u.memberLevelId !== null && u.memberLevel) {
        const isExpiredByTime = Boolean(
          u.memberExpireAt && u.memberExpireAt.getTime() <= now.getTime()
        );
        memberStatus = !u.memberLevel.isActive || isExpiredByTime ? 'EXPIRED' : 'ACTIVE';
      }

      return {
        ...u,
        memberStatus,
        completedOrdersCount: stats.completedOrdersCount,
        completedSpendCents: stats.completedSpendCents
      };
    });

    return {
      summary: {
        totalUsers,
        activeMemberCount,
        nonMemberCount,
        expiredMemberCount
      },
      pagination: {
        page,
        pageSize,
        total: filteredTotal
      },
      items
    };
  }

  /**
   * Fetch membership upgrade and manual adjustment history logs for a single user.
   */
  public async getUserMemberLogs(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true }
    });
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', '用户不存在');
    }

    return this.prisma.memberLevelLog.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 30
    });
  }

  public async listMemberLevels() {
    return this.prisma.memberLevel.findMany({
      orderBy: [{ sortOrder: 'desc' }, { id: 'asc' }],
      include: {
        _count: {
          select: { users: true, skuPrices: true }
        }
      }
    });
  }

  public async createMemberLevel(input: CreateOrUpdateMemberLevelInput) {
    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.memberLevel.updateMany({ data: { isDefault: false } });
      }
      return tx.memberLevel.create({ data: input });
    });
  }

  public async updateMemberLevel(id: number, input: CreateOrUpdateMemberLevelInput) {
    const exists = await this.prisma.memberLevel.findUnique({ where: { id } });
    if (!exists) {
      throw new AppError(404, 'MEMBER_LEVEL_NOT_FOUND', '会员等级不存在');
    }
    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.memberLevel.updateMany({ data: { isDefault: false } });
      }
      return tx.memberLevel.update({ where: { id }, data: input });
    });
  }

  public async deleteMemberLevel(id: number) {
    const exists = await this.prisma.memberLevel.findUnique({ where: { id } });
    if (!exists) {
      throw new AppError(404, 'MEMBER_LEVEL_NOT_FOUND', '会员等级不存在');
    }

    const [userCount, skuPriceCount] = await Promise.all([
      this.prisma.user.count({ where: { memberLevelId: id } }),
      this.prisma.productSkuMemberPrice.count({ where: { memberLevelId: id } })
    ]);

    if (userCount > 0) {
      throw new AppError(
        400,
        'MEMBER_LEVEL_IN_USE',
        `仍有 ${userCount} 位用户处于「${exists.name}」，请先在会员台账将其调整为其他等级或非会员后再删除`
      );
    }
    if (skuPriceCount > 0) {
      throw new AppError(
        400,
        'MEMBER_LEVEL_HAS_PRICES',
        `「${exists.name}」仍关联 ${skuPriceCount} 条 SKU 专属会员价，请先移除对应会员价后再删除`
      );
    }

    await this.prisma.memberLevel.delete({ where: { id } });
    return { deleted: true, id };
  }

  /**
   * Build buyer-facing member summary including current level, completed trade metrics,
   * next tier hint, and all active member level definitions for storefront display.
   */
  public async getBuyerMemberProfile(userId: number, now: Date = new Date()) {
    const [activeLevel, tradeStats, activeLevels] = await Promise.all([
      this.getActiveMemberLevel(userId, now),
      this.getBuyerTradeStats(userId),
      this.prisma.memberLevel.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          code: true,
          discountBps: true,
          minCompletedOrders: true,
          minSpendCents: true,
          autoUpgradeEnabled: true,
          description: true,
          sortOrder: true
        },
        orderBy: [{ sortOrder: 'asc' }, { minSpendCents: 'asc' }, { minCompletedOrders: 'asc' }]
      })
    ]);

    const autoLevels = activeLevels.filter((lvl) => lvl.autoUpgradeEnabled);
    const nextLevel = autoLevels.find((lvl) => {
      if (activeLevel) {
        return lvl.sortOrder > (activeLevel.sortOrder ?? 0);
      }
      return true;
    });

    const nextLevelHint = nextLevel
      ? {
          id: nextLevel.id,
          name: nextLevel.name,
          discountBps: nextLevel.discountBps,
          minCompletedOrders: nextLevel.minCompletedOrders,
          minSpendCents: nextLevel.minSpendCents,
          remainingOrders: Math.max(0, nextLevel.minCompletedOrders - tradeStats.completedOrdersCount),
          remainingSpendCents: Math.max(0, nextLevel.minSpendCents - tradeStats.completedSpendCents)
        }
      : null;

    return {
      isMember: activeLevel !== null,
      memberLevel: activeLevel,
      memberExpireAt: activeLevel?.memberExpireAt ?? null,
      completedOrdersCount: tradeStats.completedOrdersCount,
      completedSpendCents: tradeStats.completedSpendCents,
      nextLevelHint,
      levels: activeLevels
    };
  }
}
