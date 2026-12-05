export interface AdminProfile {
  id: number;
  username: string;
  displayName: string;
  permissions: string[];
  allPermissions: string[];
}

export interface DashboardStats {
  totalOrders: number;
  pendingShipmentCount: number;
  pendingAfterSalesCount: number;
  shippingSyncFailedCount: number;
  abnormalPaidOrdersCount: number;
  manualRefundRequiredCount: number;
  gmvCents: number;
}

export interface Category {
  id: number;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface ShippingRule {
  id: number;
  name: string;
  isDefault: boolean;
  baseFeeCents: number;
  extraItemFeeCents: number;
  freeThresholdCents: number | null;
  excludedProvinces: string[];
}

export interface SkuPriceMatrix {
  originalPriceCents: number;
  costPriceCents: number | null;
  guestPriceCents: number;
  guestProfitCents: number | null;
  guestRuleLabel: string;
  memberPreviews: Array<{
    levelId: number;
    levelName: string;
    priceCents: number;
    profitCents: number | null;
    ruleLabel: string;
  }>;
  bestCouponPreview: {
    couponTitle: string;
    couponKind: string;
    finalPriceCents: number;
    profitCents: number | null;
    formulaSummary: string;
  } | null;
}

export interface ProductSku {
  id?: number;
  skuCode: string;
  specName: string;
  specImageUrl?: string | null;
  priceCents: number;
  costPriceCents?: number | null;
  originalPriceCents?: number | null;
  stock: number;
  isActive: boolean;
  priceMatrix?: SkuPriceMatrix | null;
}

export interface Product {
  id: number;
  categoryId: number;
  shippingRuleId: number;
  title: string;
  subtitle: string | null;
  coverUrl: string;
  galleryUrls: string[];
  descriptionHtml: string;
  status: 'ON_SALE' | 'OFF_SALE';
  isFeatured: boolean;
  sortOrder: number;
  salesCount: number;
  category?: { id: number; name: string };
  shippingRule?: ShippingRule;
  skus: ProductSku[];
}

export interface OrderItem {
  id: number;
  productTitle: string;
  skuSpecName: string;
  skuImageUrl: string;
  unitPriceCents: number;
  quantity: number;
  subtotalCents: number;
}

export interface AdminOrder {
  id: number;
  orderNo: string;
  status: string;
  itemsAmountCents: number;
  shippingFeeCents: number;
  totalAmountCents: number;
  receiverName: string;
  receiverPhone: string;
  receiverProvince: string;
  receiverCity: string;
  receiverDistrict: string;
  receiverDetail: string;
  buyerRemark: string | null;
  expressCompanyCode: string | null;
  expressCompanyName: string | null;
  trackingNumber: string | null;
  shippedAt: string | null;
  wechatShippingSyncStatus: string;
  wechatShippingSyncError: string | null;
  abnormalPayStatus: string;
  abnormalPayNote: string | null;
  createdAt: string;
  items: OrderItem[];
}

export interface AdminAfterSale {
  id: number;
  afterSaleNo: string;
  type: string;
  status: string;
  reason: string;
  description: string | null;
  refundAmountCents: number;
  rejectReason: string | null;
  reviewedBy: string | null;
  createdAt: string;
  order: {
    orderNo: string;
    totalAmountCents: number;
    items: OrderItem[];
  };
}

export interface AdminUserRecord {
  id: number;
  username: string;
  displayName: string;
  role: 'SUPER_ADMIN' | 'OPERATOR';
  permissions: string[];
  isActive: boolean;
  boundUserId: number | null;
  boundWechatOpenId: string | null;
  boundWechatNickname: string | null;
  boundAt: string | null;
}

export interface ExpressCompany {
  code: string;
  name: string;
}

export interface MemberLevel {
  id: number;
  name: string;
  code: string;
  discountBps: number;
  minCompletedOrders: number;
  minSpendCents: number;
  autoUpgradeEnabled: boolean;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
  _count?: {
    users: number;
    skuPrices: number;
  };
}

export interface MemberLevelOption {
  id: number;
  name: string;
  code: string;
  discountBps: number;
  isActive: boolean;
  sortOrder: number;
}

export interface SkuMemberPriceRecord {
  id: number;
  skuId: number;
  memberLevelId: number;
  memberPriceCents: number;
  memberLevel: { id: number; name: string; code: string };
  sku: {
    id: number;
    skuCode: string;
    specName: string;
    priceCents: number;
    product: { id: number; title: string; coverUrl: string };
  };
}

export type MemberAccountFilter = 'all' | 'members' | 'non_members' | 'expired';

export interface MemberAccountRow {
  id: number;
  openId: string;
  nickname: string | null;
  avatarUrl: string | null;
  phone: string | null;
  memberLevelId: number | null;
  memberExpireAt: string | null;
  createdAt: string;
  memberStatus: 'ACTIVE' | 'NON_MEMBER' | 'EXPIRED';
  completedOrdersCount: number;
  completedSpendCents: number;
  memberLevel: {
    id: number;
    name: string;
    code: string;
    discountBps: number;
    isActive: boolean;
  } | null;
  _count: { orders: number; coupons: number };
}

export interface MemberAccountListResponse {
  summary: {
    totalUsers: number;
    activeMemberCount: number;
    nonMemberCount: number;
    expiredMemberCount: number;
  };
  pagination: {
    page: number;
    pageSize: number;
    total: number;
  };
  items: MemberAccountRow[];
}

export interface MemberLevelLogRecord {
  id: number;
  userId: number;
  fromLevelId: number | null;
  fromLevelName: string | null;
  toLevelId: number | null;
  toLevelName: string | null;
  source: 'AUTO_TRADE' | 'ADMIN_MANUAL' | 'RECALCULATE' | string;
  orderId: number | null;
  operatorAdminId: number | null;
  reason: string | null;
  createdAt: string;
}

export interface DiscountActivityItem {
  id: number;
  productId: number;
  skuId: number | null;
  discountType: 'FIXED_PRICE' | 'PERCENT_OFF';
  discountPriceCents: number | null;
  discountBps: number | null;
  product: { id: number; title: string; coverUrl: string };
  sku: { id: number; specName: string; specImageUrl?: string | null; priceCents: number } | null;
}

export interface DiscountActivity {
  id: number;
  title: string;
  startAt: string;
  endAt: string;
  stackWithMemberPrice: boolean;
  isActive: boolean;
  items: DiscountActivityItem[];
}

export interface CouponTemplate {
  id: number;
  title: string;
  couponKind: 'GENERAL' | 'NEW_CUSTOMER';
  discountType: 'AMOUNT_OFF' | 'PERCENT_OFF';
  minOrderCents: number;
  discountAmountCents: number | null;
  discountBps: number | null;
  maxDiscountCents: number | null;
  applicableProductIds: number[];
  totalStock: number;
  issuedCount: number;
  perUserLimit: number;
  receiveStartAt: string;
  receiveEndAt: string;
  validType: 'FIXED_RANGE' | 'DAYS_AFTER_CLAIM';
  validStartAt: string | null;
  validEndAt: string | null;
  validDays: number | null;
  isActive: boolean;
  _count?: { userCoupons: number };
}

export interface PromotionProductOption {
  id: number;
  title: string;
  coverUrl: string;
  status: string;
  skus: Array<{
    id: number;
    skuCode: string;
    specName: string;
    specImageUrl?: string | null;
    priceCents: number;
    costPriceCents: number | null;
    isActive: boolean;
  }>;
}

export interface PricingRuleSettings {
  itemVsMemberMode:
    | 'LOWEST_ONLY'
    | 'ACTIVITY_FIRST'
    | 'MEMBER_FIRST'
    | 'STACK_ACTIVITY_FIRST'
    | 'STACK_MEMBER_FIRST';
  couponStackPolicy: 'ALLOW_WITH_DISCOUNTS' | 'EXCLUDE_ACTIVITY_ITEMS' | 'EXCLUSIVE_BEST';
  discountOrderMode: 'PERCENT_THEN_AMOUNT' | 'AMOUNT_THEN_PERCENT';
  couponPriorityOrder: Array<'NEW_CUSTOMER' | 'PERCENT_OFF' | 'AMOUNT_OFF'>;
  minPayRatioBps: number;
}

export interface SimulationCouponEvaluation {
  templateId: number;
  title: string;
  couponKind: string;
  discountType: string;
  applied: boolean;
  chosen: boolean;
  discountCents: number;
  finalPayableCents: number;
  reason: string;
}

export interface PricingSimulationResult {
  mode: 'REAL_SKU' | 'MANUAL';
  skuSummary: {
    skuId: number;
    productTitle: string;
    specName: string;
    quantity: number;
    unitOriginalPriceCents: number;
    unitPromoPriceCents: number;
    appliedPriceLabel: string | null;
    unitCostCents: number | null;
  } | null;
  originalItemsAmountCents: number;
  itemsAmountCents: number;
  memberDiscountCents: number;
  activityDiscountCents: number;
  couponDiscountCents: number;
  finalPayableCents: number;
  couponApplied: boolean;
  usedOriginalPriceFallback: boolean;
  totalCostCents: number | null;
  grossProfitCents: number | null;
  isLoss: boolean;
  selectedCouponTitle: string | null;
  couponEvaluations: SimulationCouponEvaluation[];
}

export interface StorefrontConfig {
  bannerEnabled: boolean;
  bannerAutoplay: boolean;
  bannerIntervalMs: number;
  showcaseEnabled: boolean;
  showcaseTitle: string;
  showcaseSubtitle: string;
  showcaseSource: 'AUTO_FEATURED' | 'MANUAL';
  showcaseProductIds: number[];
  showcaseColumns: 3 | 4;
  showcaseLimit: number;
  feedEnabled: boolean;
  feedTitle: string;
  showSalesCount: boolean;
}

export interface HomeBannerRecord {
  id: number;
  title: string;
  subtitle: string | null;
  badgeText: string | null;
  imageUrl: string;
  linkType: 'PRODUCT' | 'COUPONS' | 'NONE';
  linkProductId: number | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface StorefrontProductOption extends PromotionProductOption {
  subtitle: string | null;
  isFeatured: boolean;
  salesCount: number;
  sortOrder: number;
}
