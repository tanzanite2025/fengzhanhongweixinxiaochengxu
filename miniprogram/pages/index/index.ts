import { formatPrice } from '../../utils/format';
import { apiRequest } from '../../utils/request';
import type { ProductDto } from '../../utils/types';

interface DisplayProduct extends ProductDto {
  minPriceText: string;
  priceLabel: string;
}

interface HomeBannerDto {
  id: string | number;
  title: string;
  subtitle: string | null;
  badgeText: string | null;
  imageUrl: string;
  linkType: 'PRODUCT' | 'COUPONS' | 'NONE';
  linkProductId: number | null;
  priceCents: number | null;
}

interface DisplayBanner extends HomeBannerDto {
  priceText: string;
}

interface StorefrontHomeConfig {
  bannerEnabled: boolean;
  bannerAutoplay: boolean;
  bannerIntervalMs: number;
  showcaseEnabled: boolean;
  showcaseTitle: string;
  showcaseSubtitle: string;
  showcaseColumns: 3 | 4;
  feedEnabled: boolean;
  feedTitle: string;
  showSalesCount: boolean;
}

const PAGE_SIZE = 20;

const DEFAULT_HOME_CONFIG: StorefrontHomeConfig = {
  bannerEnabled: true,
  bannerAutoplay: true,
  bannerIntervalMs: 4500,
  showcaseEnabled: true,
  showcaseTitle: '热销好物橱窗',
  showcaseSubtitle: '左右滑 / 点箭头',
  showcaseColumns: 4,
  feedEnabled: true,
  feedTitle: '全部精选好物',
  showSalesCount: true
};

function mapDisplayProducts(list: ProductDto[]): DisplayProduct[] {
  return list.map((p) => {
    const firstSku = p.skus.length > 0 ? p.skus[0] : null;
    const minCents = firstSku ? (firstSku.effectivePriceCents ?? firstSku.priceCents) : 0;
    return {
      ...p,
      minPriceText: formatPrice(minCents),
      priceLabel: firstSku?.priceLabel ?? ''
    };
  });
}

function chunkShowcaseRows(items: DisplayProduct[], size: number): DisplayProduct[][] {
  const safeSize = size === 3 ? 3 : 4;
  const pages: DisplayProduct[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    pages.push(items.slice(i, i + safeSize));
  }
  return pages;
}

Page({
  data: {
    keyword: '',
    activeKeyword: '',
    loading: true,
    loadingMore: false,
    page: 1,
    hasMore: true,
    homeConfig: DEFAULT_HOME_CONFIG,
    bannerItems: [] as DisplayBanner[],
    showcasePages: [] as DisplayProduct[][],
    showcasePage: 0,
    products: [] as DisplayProduct[]
  },

  onLoad() {
    this.refreshHome();
  },

  onPullDownRefresh() {
    this.refreshHome().finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (
      this.data.homeConfig.feedEnabled &&
      !this.data.loading &&
      !this.data.loadingMore &&
      this.data.hasMore
    ) {
      this.loadProducts(false);
    }
  },

  async refreshHome() {
    await Promise.all([this.loadShowcase(), this.loadProducts(true)]);
  },

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value });
  },

  onSearch() {
    this.setData({ activeKeyword: this.data.keyword.trim() });
    this.loadProducts(true);
  },

  onClearSearch() {
    this.setData({ keyword: '', activeKeyword: '' });
    this.loadProducts(true);
  },

  onShowcaseSwiperChange(e: WechatMiniprogram.SwiperChange) {
    this.setData({ showcasePage: e.detail.current });
  },

  onPrevShowcasePage() {
    const cur = this.data.showcasePage;
    if (cur > 0) {
      this.setData({ showcasePage: cur - 1 });
    }
  },

  onNextShowcasePage() {
    const cur = this.data.showcasePage;
    const totalPages = this.data.showcasePages.length;
    if (cur < totalPages - 1) {
      this.setData({ showcasePage: cur + 1 });
    }
  },

  onBannerTap(e: WechatMiniprogram.TouchEvent) {
    const linkType = e.currentTarget.dataset.linktype as HomeBannerDto['linkType'];
    const productId = Number(e.currentTarget.dataset.productid || 0);
    if (linkType === 'PRODUCT' && productId > 0) {
      wx.navigateTo({ url: `/pages/product-detail/product-detail?id=${productId}` });
    } else if (linkType === 'COUPONS') {
      wx.switchTab({ url: '/pages/mine/mine' });
    }
  },

  async loadShowcase() {
    try {
      const res = await apiRequest<{
        config?: StorefrontHomeConfig;
        banners?: HomeBannerDto[];
        items: ProductDto[];
      }>({
        url: '/api/home/showcase',
        requireAuth: false
      });

      const cfg = res.config ?? DEFAULT_HOME_CONFIG;
      const banners: DisplayBanner[] = (res.banners ?? []).map((b) => ({
        ...b,
        priceText: b.priceCents !== null ? formatPrice(b.priceCents) : ''
      }));
      const mapped = mapDisplayProducts(res.items ?? []);
      this.setData({
        homeConfig: cfg,
        bannerItems: banners,
        showcasePages: chunkShowcaseRows(mapped, cfg.showcaseColumns),
        showcasePage: 0
      });
    } catch {
      // Keep storefront catalog usable even if showcase transiently fails
    }
  },

  async loadProducts(reset: boolean) {
    const nextPage = reset ? 1 : this.data.page + 1;
    if (reset) {
      this.setData({ loading: true });
    } else {
      this.setData({ loadingMore: true });
    }

    try {
      const q = this.data.keyword.trim();
      const params = [`page=${nextPage}`, `pageSize=${PAGE_SIZE}`];
      if (q) {
        params.push(`keyword=${encodeURIComponent(q)}`);
      }

      const res = await apiRequest<{ total: number; items: ProductDto[] }>({
        url: `/api/products?${params.join('&')}`,
        requireAuth: false
      });

      const mapped = mapDisplayProducts(res.items);
      const merged = reset ? mapped : [...this.data.products, ...mapped];
      this.setData({
        products: merged,
        activeKeyword: q,
        page: nextPage,
        hasMore: merged.length < res.total,
        loading: false,
        loadingMore: false
      });
    } catch (err: unknown) {
      this.setData({ loading: false, loadingMore: false });
      const msg = err instanceof Error ? err.message : '加载商品失败';
      wx.showToast({ title: msg, icon: 'none' });
    }
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as number;
    wx.navigateTo({ url: `/pages/product-detail/product-detail?id=${id}` });
  }
});
