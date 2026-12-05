import { useState } from 'react';
import { ProductPicker } from '../ProductSkuPicker';
import { adminFetch } from '../../lib/api';
import type { HomeBannerRecord, StorefrontConfig, StorefrontProductOption } from '../../types';

interface BannerManagerTabProps {
  config: StorefrontConfig;
  banners: HomeBannerRecord[];
  products: StorefrontProductOption[];
  onSaveConfig: (next: StorefrontConfig, okMsg: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

const LINK_TYPE_LABEL: Record<HomeBannerRecord['linkType'], string> = {
  PRODUCT: '跳转指定商品',
  COUPONS: '跳转个人/领券中心',
  NONE: '仅作纯图片展示'
};

export function BannerManagerTab({
  config,
  banners,
  products,
  onSaveConfig,
  onRefresh,
  onError,
  onSuccess
}: BannerManagerTabProps) {
  const [bannerEnabled, setBannerEnabled] = useState(config.bannerEnabled);
  const [bannerAutoplay, setBannerAutoplay] = useState(config.bannerAutoplay);
  const [bannerIntervalSec, setBannerIntervalSec] = useState(
    String((config.bannerIntervalMs / 1000).toFixed(1))
  );

  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [badgeText, setBadgeText] = useState('精选主推');
  const [imageUrl, setImageUrl] = useState('');
  const [linkType, setLinkType] = useState<'PRODUCT' | 'COUPONS' | 'NONE'>('PRODUCT');
  const [linkProductId, setLinkProductId] = useState<number>(() => products[0]?.id ?? 0);
  const [sortOrder, setSortOrder] = useState('100');
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [savingBanner, setSavingBanner] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setSubtitle('');
    setBadgeText('精选主推');
    setImageUrl('');
    setLinkType('PRODUCT');
    setLinkProductId(products[0]?.id ?? 0);
    setSortOrder('100');
    setIsActive(true);
  };

  const startEdit = (b: HomeBannerRecord) => {
    setEditingId(b.id);
    setTitle(b.title);
    setSubtitle(b.subtitle ?? '');
    setBadgeText(b.badgeText ?? '');
    setImageUrl(b.imageUrl);
    setLinkType(b.linkType);
    setLinkProductId(b.linkProductId ?? products[0]?.id ?? 0);
    setSortOrder(String(b.sortOrder));
    setIsActive(b.isActive);
    onError('');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    onError('');
    const intervalMs = Math.max(1500, Math.min(20000, Math.round(Number(bannerIntervalSec) * 1000)));
    await onSaveConfig(
      {
        ...config,
        bannerEnabled,
        bannerAutoplay,
        bannerIntervalMs: Number.isFinite(intervalMs) ? intervalMs : 4500
      },
      '顶部 Banner 模块开关与轮播参数已保存'
    );
  };

  const handleUploadImage = async (file: File) => {
    onError('');
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await adminFetch<{ url: string }>('/api/admin/storefront/upload', {
        method: 'POST',
        body: formData
      });
      setImageUrl(res.url);
    } catch (err) {
      onError(err instanceof Error ? err.message : '上传 Banner 图片失败');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    onError('');
    setSavingBanner(true);
    try {
      const resolvedProductId = linkType === 'PRODUCT' ? linkProductId || products[0]?.id || null : null;
      if (linkType === 'PRODUCT' && !resolvedProductId) {
        throw new Error('跳转指定商品时请先选择关联在售商品');
      }
      const payload = {
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        badgeText: badgeText.trim() || null,
        imageUrl: imageUrl.trim(),
        linkType,
        linkProductId: resolvedProductId,
        sortOrder: Math.max(0, Math.round(Number(sortOrder) || 0)),
        isActive
      };
      if (editingId !== null) {
        await adminFetch(`/api/admin/storefront/banners/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        onSuccess(`已更新 Banner「${payload.title}」`);
      } else {
        await adminFetch('/api/admin/storefront/banners', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        onSuccess(`已新增 Banner「${payload.title}」`);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存 Banner 失败');
    } finally {
      setSavingBanner(false);
    }
  };

  const handleDeleteBanner = async (b: HomeBannerRecord) => {
    if (!window.confirm(`确认删除 Banner「${b.title}」？`)) return;
    onError('');
    try {
      await adminFetch(`/api/admin/storefront/banners/${b.id}`, { method: 'DELETE' });
      if (editingId === b.id) resetForm();
      onSuccess(`已删除 Banner「${b.title}」`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除 Banner 失败');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveSettings} className="admin-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="admin-h2">模块一 · 顶部 Banner 轮播基础开关</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              控制小程序搜索栏下方顶部 Banner 轮播是否显示及自动切换节奏
            </p>
          </div>
          <button type="submit" className="admin-btn-primary">
            保存 Banner 模块开关
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center pt-1">
          <label className="rounded-2xl bg-slate-50 px-4 py-3 inline-flex items-center gap-2.5 text-sm font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={bannerEnabled}
              onChange={(e) => setBannerEnabled(e.target.checked)}
            />
            首页展示顶部 Banner 轮播
          </label>
          <label className="rounded-2xl bg-slate-50 px-4 py-3 inline-flex items-center gap-2.5 text-sm font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={bannerAutoplay}
              onChange={(e) => setBannerAutoplay(e.target.checked)}
            />
            开启自动轮播切换
          </label>
          <div>
            <label className="admin-label">自动轮播间隔（秒，1.5 ~ 20）</label>
            <input
              type="number"
              step="0.5"
              min="1.5"
              max="20"
              value={bannerIntervalSec}
              onChange={(e) => setBannerIntervalSec(e.target.value)}
              className="admin-input w-full tabular-nums"
            />
          </div>
        </div>
      </form>

      <form onSubmit={handleSubmitBanner} className="admin-card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="admin-h2">
              {editingId !== null ? `编辑自定义 Banner (#${editingId})` : '新增自定义轮播 Banner'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              配置自定义图片、营销角标与点击跳转目标；当未添加任何启用中的自定义 Banner 时，系统自动使用精选热销商品填充展示
            </p>
          </div>
          {editingId !== null && (
            <button type="button" onClick={resetForm} className="admin-btn-secondary h-9 text-xs">
              退出编辑
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="admin-label">主标题（必填）</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：春季高山新茶礼盒首发"
              className="admin-input w-full"
              required
            />
          </div>
          <div>
            <label className="admin-label">副标题卖点（选填）</label>
            <input
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="例如：新客直减 · 顺丰冷链直发"
              className="admin-input w-full"
            />
          </div>
          <div>
            <label className="admin-label">左上角标文案（选填）</label>
            <input
              value={badgeText}
              onChange={(e) => setBadgeText(e.target.value)}
              placeholder="例如：限时主推 / 新品上市"
              className="admin-input w-full"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="Banner 展示图片 URL（可直接右侧上传）"
            className="admin-input flex-1 min-w-[260px]"
            required
          />
          <label className="rounded-full h-11 px-5 bg-slate-200 hover:bg-slate-300 inline-flex items-center text-sm font-bold text-slate-800 cursor-pointer transition">
            {uploading ? '上传中...' : '上传 Banner 图'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) handleUploadImage(file);
              }}
            />
          </label>
          {imageUrl && (
            <img
              src={imageUrl}
              alt="Banner 预览"
              className="w-12 h-12 rounded-xl object-cover border border-slate-200 bg-slate-50"
            />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label className="admin-label">点击 Banner 后跳转行为</label>
            <select
              value={linkType}
              onChange={(e) => setLinkType(e.target.value as 'PRODUCT' | 'COUPONS' | 'NONE')}
              className="admin-input w-full"
            >
              <option value="PRODUCT">跳转指定商品详情页</option>
              <option value="COUPONS">跳转个人中心 / 领券中心</option>
              <option value="NONE">仅展示（不跳转）</option>
            </select>
          </div>
          {linkType === 'PRODUCT' ? (
            <div>
              <label className="admin-label">绑定关联商品（带价同步显示）</label>
              <ProductPicker
                products={products}
                selectedProductId={linkProductId}
                onChange={setLinkProductId}
              />
            </div>
          ) : (
            <div />
          )}
          <div>
            <label className="admin-label">排序权重（越大越靠前）</label>
            <input
              type="number"
              min="0"
              max="10000"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="admin-input w-full tabular-nums"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            立即启用展示
          </label>
          <button type="submit" disabled={savingBanner} className="admin-btn-primary">
            {savingBanner ? '保存中...' : editingId !== null ? '保存 Banner 修改' : '发布 Banner'}
          </button>
        </div>
      </form>

      <div className="admin-card space-y-3">
        <h3 className="admin-h2">已配置的自定义 Banner 列表（{banners.length}）</h3>
        {banners.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-500">
            暂未创建自定义 Banner；当前首页将自动兜底抽取「精选推荐 / 热销在售」商品生成顶部轮播。
          </div>
        ) : (
          <div className="space-y-3">
            {banners.map((b) => {
              const linkedProd = b.linkProductId
                ? products.find((p) => p.id === b.linkProductId)
                : undefined;
              return (
                <div
                  key={b.id}
                  className={`rounded-2xl border border-dashed p-4 flex flex-wrap items-center justify-between gap-4 ${
                    editingId === b.id ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <img
                      src={b.imageUrl}
                      alt={b.title}
                      className="w-20 h-14 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900">{b.title}</span>
                        {b.badgeText && (
                          <span className="admin-badge bg-amber-500/10 text-amber-700">
                            {b.badgeText}
                          </span>
                        )}
                        <span
                          className={`admin-badge ${
                            b.isActive ? 'bg-emerald-500/10 text-emerald-700' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {b.isActive ? '展示中' : '已停用'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        排序权重 {b.sortOrder} · {LINK_TYPE_LABEL[b.linkType]}
                        {linkedProd ? `：「${linkedProd.title}」` : ''}
                        {b.subtitle ? ` · ${b.subtitle}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => startEdit(b)}
                      className="admin-btn-secondary h-9 px-3.5 text-xs"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBanner(b)}
                      className="admin-btn-danger h-9 px-3.5 text-xs"
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
