import { APP_CONFIG } from '../../utils/config';
import { formatPrice } from '../../utils/format';
import { apiRequest } from '../../utils/request';
import type { ClaimableCouponDto, UserCouponDto } from '../../utils/types';

interface DisplayClaimableCoupon extends ClaimableCouponDto {
  benefitText: string;
}

interface DisplayUserCoupon extends UserCouponDto {
  benefitText: string;
  expireText: string;
}

interface DisplayMemberLevelRule {
  id: number;
  name: string;
  discountText: string;
  thresholdText: string;
  description: string;
  isCurrent: boolean;
}

Page({
  data: {
    merchantName: APP_CONFIG.MERCHANT_NAME,
    servicePhone: APP_CONFIG.SERVICE_PHONE,
    isMember: false,
    memberBadge: '非会员',
    memberHint: '',
    completedStatsText: '',
    memberRules: [] as DisplayMemberLevelRule[],
    showMemberRulesModal: false,
    staffBadge: '',
    isNewCustomer: false,
    showCouponsModal: false,
    claimableCoupons: [] as DisplayClaimableCoupon[],
    myCoupons: [] as DisplayUserCoupon[]
  },

  onShow() {
    this.loadPromotionStatus();
  },

  async loadPromotionStatus() {
    try {
      const [res, staffRes] = await Promise.all([
        apiRequest<{
          isMember: boolean;
          memberLevel: { id: number; name: string; discountBps: number } | null;
          memberExpireAt: string | null;
          completedOrdersCount: number;
          completedSpendCents: number;
          nextLevelHint: {
            name: string;
            remainingOrders: number;
            remainingSpendCents: number;
          } | null;
          levels: Array<{
            id: number;
            name: string;
            discountBps: number;
            minCompletedOrders: number;
            minSpendCents: number;
            autoUpgradeEnabled: boolean;
            description: string | null;
          }>;
          isNewCustomer: boolean;
        }>({ url: '/api/promotions/me' }),
        apiRequest<{
          isBound: boolean;
          staff: { displayName: string; isActive: boolean } | null;
        }>({ url: '/api/staff/profile' })
      ]);

      let memberBadge = '非会员（原价）';
      if (res.memberLevel) {
        const foldText =
          res.memberLevel.discountBps < 10000
            ? ` · ${(res.memberLevel.discountBps / 1000).toFixed(1)}折`
            : '';
        const expireText = res.memberExpireAt
          ? `（至${res.memberExpireAt.slice(0, 10)}）`
          : '';
        memberBadge = `${res.memberLevel.name}${foldText}${expireText}`;
      }

      let memberHint = '';
      if (!res.isMember) {
        memberHint = '完成首笔交易确认收货后自动升级为会员（点击查看规则 >）';
      } else if (res.nextLevelHint) {
        const parts: string[] = [];
        if (res.nextLevelHint.remainingOrders > 0) {
          parts.push(`再完成 ${res.nextLevelHint.remainingOrders} 单`);
        }
        if (res.nextLevelHint.remainingSpendCents > 0) {
          parts.push(`再消费 ¥${formatPrice(res.nextLevelHint.remainingSpendCents)}`);
        }
        memberHint =
          parts.length > 0
            ? `距升级「${res.nextLevelHint.name}」还差 ${parts.join(' 且 ')}（查看等级规则 >）`
            : '查看会员等级与权益说明 >';
      } else {
        memberHint = '已达成最高自动等级 · 点击查看等级规则 >';
      }

      const memberRules: DisplayMemberLevelRule[] = (res.levels ?? []).map((lvl) => {
        const discountText =
          lvl.discountBps >= 10000
            ? '全店原价（可享指定SKU会员价）'
            : `全店 ${(lvl.discountBps / 1000).toFixed(1)} 折起`;
        const thresholdText = lvl.autoUpgradeEnabled
          ? `累计成功交易满 ${lvl.minCompletedOrders} 单且实付满 ¥${formatPrice(lvl.minSpendCents)} 自动升级`
          : '仅支持商家人工特邀授予（下单不自动升级）';
        return {
          id: lvl.id,
          name: lvl.name,
          discountText,
          thresholdText,
          description: lvl.description ?? '',
          isCurrent: Boolean(res.memberLevel && res.memberLevel.id === lvl.id)
        };
      });

      const completedStatsText = `累计成功交易 ${res.completedOrdersCount} 单 · 实付总额 ¥${formatPrice(res.completedSpendCents)}`;
      const staffBadge =
        staffRes.isBound && staffRes.staff?.isActive ? `已绑定：${staffRes.staff.displayName} >` : '';
      this.setData({
        isMember: res.isMember,
        memberBadge,
        memberHint,
        completedStatsText,
        memberRules,
        staffBadge,
        isNewCustomer: res.isNewCustomer
      });
    } catch {
      // Keep profile accessible even if status fetch transiently fails
    }
  },

  openMemberRulesModal() {
    this.setData({ showMemberRulesModal: true });
  },

  closeMemberRulesModal() {
    this.setData({ showMemberRulesModal: false });
  },

  async openCouponsModal() {
    this.setData({ showCouponsModal: true });
    await this.loadCouponsData();
  },

  closeCouponsModal() {
    this.setData({ showCouponsModal: false });
  },

  async loadCouponsData() {
    try {
      const [claimable, mine] = await Promise.all([
        apiRequest<ClaimableCouponDto[]>({ url: '/api/coupons/available' }),
        apiRequest<UserCouponDto[]>({ url: '/api/coupons/mine?status=UNUSED' })
      ]);

      const formatBenefit = (t: {
        discountType: string;
        minOrderCents: number;
        discountAmountCents: number | null;
        discountBps: number | null;
        applicableProductIds?: number[];
      }) => {
        const threshold = t.minOrderCents > 0 ? `满¥${formatPrice(t.minOrderCents)}` : '无门槛';
        const off =
          t.discountType === 'AMOUNT_OFF'
            ? `${t.minOrderCents > 0 ? '减' : '直减'}¥${formatPrice(t.discountAmountCents ?? 0)}`
            : `${((t.discountBps ?? 10000) / 1000).toFixed(1)}折`;
        const scope =
          t.applicableProductIds && t.applicableProductIds.length > 0
            ? `（限${t.applicableProductIds.length}款指定商品）`
            : '';
        return `${threshold}${off}${scope}`;
      };

      this.setData({
        claimableCoupons: claimable.map((c) => ({ ...c, benefitText: formatBenefit(c) })),
        myCoupons: mine.map((u) => ({
          ...u,
          benefitText: formatBenefit(u.template),
          expireText: u.validUntil.slice(0, 10)
        }))
      });
    } catch (err: unknown) {
      wx.showToast({ title: err instanceof Error ? err.message : '加载优惠券失败', icon: 'none' });
    }
  },

  async onClaimCoupon(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as number;
    try {
      await apiRequest({ url: `/api/coupons/${id}/claim`, method: 'POST' });
      wx.showToast({ title: '领券成功', icon: 'success' });
      await this.loadCouponsData();
    } catch (err: unknown) {
      wx.showToast({ title: err instanceof Error ? err.message : '领取失败', icon: 'none' });
    }
  },

  goOrders(e: WechatMiniprogram.TouchEvent) {
    const status = (e.currentTarget.dataset.status as string) ?? 'ALL';
    wx.navigateTo({ url: `/pages/order-list/order-list?status=${status}` });
  },

  goAddress() {
    wx.navigateTo({ url: '/pages/address/address' });
  },

  goLegal(e: WechatMiniprogram.TouchEvent) {
    const doc = (e.currentTarget.dataset.doc as string) ?? 'privacy';
    wx.navigateTo({ url: `/pages/legal/legal?doc=${doc}` });
  },

  goStaff() {
    wx.navigateTo({ url: '/pages/staff/staff' });
  }
});
