import { formatPrice } from '../../utils/format';
import { executeOrderPayment } from '../../utils/payment';
import { apiRequest } from '../../utils/request';
import type { AddressDto, UserCouponDto } from '../../utils/types';

interface CheckoutLine {
  skuId: number;
  quantity: number;
}

interface PreviewResponse {
  address: AddressDto;
  items: Array<{
    productId: number;
    skuId: number;
    productTitle: string;
    skuSpecName: string;
    skuImageUrl: string;
    originalUnitPriceCents: number;
    unitPriceCents: number;
    appliedPriceRule: string;
    priceLabel: string | null;
    quantity: number;
    subtotalCents: number;
  }>;
  originalItemsAmountCents: number;
  itemsAmountCents: number;
  memberDiscountCents: number;
  activityDiscountCents: number;
  couponDiscountCents: number;
  appliedCoupon: { userCouponId: number; title: string; couponDiscountCents: number } | null;
  shippingFeeCents: number;
  totalAmountCents: number;
}

Page({
  data: {
    items: [] as CheckoutLine[],
    fromCart: false,
    address: null as AddressDto | null,
    previewItems: [] as Array<PreviewResponse['items'][number] & { unitPriceText: string }>,
    itemsAmountText: '0.00',
    memberDiscountText: '',
    activityDiscountText: '',
    couponDiscountText: '',
    shippingFeeText: '0.00',
    totalAmountText: '0.00',
    availableCoupons: [] as UserCouponDto[],
    selectedUserCouponId: null as number | null,
    selectedCouponLabel: '暂无可用优惠券',
    memberGrowthTip: '',
    previewError: '',
    buyerRemark: '',
    submitting: false
  },

  onLoad(options: { items?: string; fromCart?: string }) {
    if (!options.items) {
      wx.showToast({ title: '结算商品参数缺失', icon: 'none' });
      return;
    }
    try {
      const items = JSON.parse(decodeURIComponent(options.items)) as CheckoutLine[];
      if (!Array.isArray(items) || items.length === 0) {
        wx.showToast({ title: '请选择至少一件商品进行结算', icon: 'none' });
        return;
      }
      this.setData({
        items,
        fromCart: options.fromCart === '1'
      });
    } catch {
      wx.showToast({ title: '结算商品参数格式无效', icon: 'none' });
    }
  },

  onShow() {
    this.loadAddressAndPreview();
  },

  async loadAddressAndPreview() {
    try {
      const picked = wx.getStorageSync('selected_checkout_address') as AddressDto | undefined;
      if (picked) {
        wx.removeStorageSync('selected_checkout_address');
      }

      let address: AddressDto | null = picked ?? this.data.address;
      if (!address) {
        const list = await apiRequest<AddressDto[]>({ url: '/api/addresses' });
        address = list.find((a) => a.isDefault) ?? (list.length > 0 ? list[0] : null);
      } else if (!picked) {
        // Re-verify persisted address still exists in backend
        const list = await apiRequest<AddressDto[]>({ url: '/api/addresses' });
        address =
          list.find((a) => a.id === address!.id) ??
          list.find((a) => a.isDefault) ??
          (list.length > 0 ? list[0] : null);
      }

      this.setData({ address, previewError: '' });

      if (!address) {
        this.setData({
          previewItems: [],
          itemsAmountText: '0.00',
          memberDiscountText: '',
          activityDiscountText: '',
          couponDiscountText: '',
          shippingFeeText: '0.00',
          totalAmountText: '0.00'
        });
        return;
      }

      const preview = await apiRequest<PreviewResponse>({
        url: '/api/orders/preview',
        method: 'POST',
        data: {
          addressId: address.id,
          items: this.data.items,
          ...(this.data.selectedUserCouponId ? { userCouponId: this.data.selectedUserCouponId } : {})
        }
      });

      const previewProductIds = [...new Set(preview.items.map((i) => i.productId))];
      const [mineCoupons, memberProfile] = await Promise.all([
        apiRequest<UserCouponDto[]>({
          url: `/api/coupons/mine?status=UNUSED&itemsAmountCents=${preview.itemsAmountCents}&productIds=${previewProductIds.join(',')}`
        }),
        apiRequest<{
          isMember: boolean;
          memberLevel: { name: string } | null;
        }>({ url: '/api/member/me' }).catch(() => null)
      ]);
      const usableCoupons = mineCoupons.filter((c) => c.usableForOrder);

      let selectedCouponLabel =
        usableCoupons.length > 0 ? `${usableCoupons.length} 张可用，点击选择` : '暂无可用优惠券';
      if (preview.appliedCoupon) {
        selectedCouponLabel = `${preview.appliedCoupon.title}（-¥${formatPrice(preview.couponDiscountCents)}）`;
      }

      const memberGrowthTip =
        memberProfile && !memberProfile.isMember
          ? '非会员客户 · 本单确认收货交易成功后可自动升级为会员'
          : memberProfile?.memberLevel
            ? `当前会员身份：${memberProfile.memberLevel.name}`
            : '';

      this.setData({
        previewItems: preview.items.map((item) => ({
          ...item,
          unitPriceText: formatPrice(item.unitPriceCents)
        })),
        itemsAmountText: formatPrice(preview.itemsAmountCents),
        memberDiscountText:
          preview.memberDiscountCents > 0 ? formatPrice(preview.memberDiscountCents) : '',
        activityDiscountText:
          preview.activityDiscountCents > 0 ? formatPrice(preview.activityDiscountCents) : '',
        couponDiscountText:
          preview.couponDiscountCents > 0 ? formatPrice(preview.couponDiscountCents) : '',
        shippingFeeText: formatPrice(preview.shippingFeeCents),
        totalAmountText: formatPrice(preview.totalAmountCents),
        availableCoupons: usableCoupons,
        selectedCouponLabel,
        memberGrowthTip,
        previewError: ''
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '订单试算失败';
      this.setData({
        previewError: msg,
        previewItems: [],
        itemsAmountText: '0.00',
        memberDiscountText: '',
        activityDiscountText: '',
        couponDiscountText: '',
        shippingFeeText: '0.00',
        totalAmountText: '0.00'
      });
      wx.showToast({ title: msg, icon: 'none' });
    }
  },

  onPickCoupon() {
    const usable = this.data.availableCoupons;
    if (usable.length === 0) {
      wx.showToast({ title: '当前订单暂无可用优惠券', icon: 'none' });
      return;
    }
    const labels = [
      '不使用优惠券',
      ...usable.map((c) =>
        c.template.discountType === 'AMOUNT_OFF'
          ? `${c.template.title}（减¥${formatPrice(c.template.discountAmountCents ?? 0)}）`
          : `${c.template.title}（${((c.template.discountBps ?? 10000) / 1000).toFixed(1)}折）`
      )
    ];
    wx.showActionSheet({
      itemList: labels,
      success: (res) => {
        const picked = res.tapIndex === 0 ? null : usable[res.tapIndex - 1].id;
        this.setData({ selectedUserCouponId: picked });
        this.loadAddressAndPreview();
      }
    });
  },

  onRemarkInput(e: WechatMiniprogram.Input) {
    this.setData({ buyerRemark: e.detail.value });
  },

  goSelectAddress() {
    wx.navigateTo({ url: '/pages/address/address?select=1' });
  },

  async onSubmitOrder() {
    if (this.data.submitting) return;
    if (!this.data.address) {
      wx.showToast({ title: '请先添加收货地址', icon: 'none' });
      return;
    }
    if (this.data.previewError) {
      wx.showToast({ title: this.data.previewError, icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
    let createdOrderId: number | null = null;

    try {
      const created = await apiRequest<{ id: number; orderNo: string }>({
        url: '/api/orders',
        method: 'POST',
        data: {
          addressId: this.data.address.id,
          items: this.data.items,
          fromCart: this.data.fromCart,
          ...(this.data.selectedUserCouponId ? { userCouponId: this.data.selectedUserCouponId } : {}),
          ...(this.data.buyerRemark.trim() ? { buyerRemark: this.data.buyerRemark.trim() } : {})
        }
      });
      createdOrderId = created.id;

      const payResult = await executeOrderPayment(created.id, { promptInMock: true });
      const toastText =
        payResult === 'PAID'
          ? '支付成功'
          : payResult === 'PENDING'
            ? '支付确认中，请勿重复付款'
            : '已生成待付款订单';
      wx.showToast({
        title: toastText,
        icon: payResult === 'PAID' ? 'success' : 'none'
      });
      wx.redirectTo({ url: `/pages/order-detail/order-detail?id=${created.id}` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '下单失败';
      wx.showToast({ title: msg, icon: 'none' });
      if (createdOrderId !== null) {
        // Order was already committed in DB: navigate to detail so buyer never double-orders
        wx.redirectTo({ url: `/pages/order-detail/order-detail?id=${createdOrderId}` });
      }
    } finally {
      this.setData({ submitting: false });
    }
  }
});
