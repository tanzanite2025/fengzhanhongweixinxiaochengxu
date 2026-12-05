import { useEffect, useState } from 'react';
import { ProductEditorModal, type ProductFormState } from '../components/ProductEditorModal';
import { adminFetch, formatYuan } from '../lib/api';
import { getProductStatusMeta } from '../lib/labels';
import type { Category, Product, ShippingRule } from '../types';

export function ProductsPage({ canManageCategories }: { canManageCategories: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [shippingRules, setShippingRules] = useState<ShippingRule[]>([]);
  const [error, setError] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editing, setEditing] = useState<ProductFormState | null>(null);
  const [inlineSkuId, setInlineSkuId] = useState<number | null>(null);
  const [inlineSkuCode, setInlineSkuCode] = useState('');
  const [inlineSkuError, setInlineSkuError] = useState('');
  const [inlineSkuSaving, setInlineSkuSaving] = useState(false);

  const loadAll = async () => {
    setError('');
    try {
      const [prods, meta] = await Promise.all([
        adminFetch<Product[]>('/api/admin/products'),
        adminFetch<{ categories: Category[]; shippingRules: ShippingRule[] }>(
          '/api/admin/products/meta'
        )
      ]);
      setProducts(prods);
      setCategories(meta.categories);
      setShippingRules(meta.shippingRules);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载商品数据失败');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAddCategory = async () => {
    if (!newCategoryName.trim()) return;
    setError('');
    try {
      await adminFetch('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCategoryName.trim(), sortOrder: 10, isActive: true })
      });
      setNewCategoryName('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建分类失败');
    }
  };

  const handleRenameCategory = async (cat: Category) => {
    const nextName = window.prompt('请输入新的分类名称', cat.name);
    if (!nextName || !nextName.trim() || nextName.trim() === cat.name) return;
    setError('');
    try {
      await adminFetch(`/api/admin/categories/${cat.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: nextName.trim(),
          sortOrder: cat.sortOrder,
          isActive: cat.isActive
        })
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新分类失败');
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    if (!window.confirm(`确认删除分类「${cat.name}」吗？`)) return;
    setError('');
    try {
      await adminFetch(`/api/admin/categories/${cat.id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除分类失败');
    }
  };

  const openCreateModal = () => {
    if (categories.length === 0 || shippingRules.length === 0) {
      setError('请先配置至少一个商品分类与运费模板');
      return;
    }
    const defaultCover = 'https://dummyimage.com/600x600/1e293b/f8fafc&text=Product';
    const defaultShippingRule = shippingRules.find((r) => r.isDefault) ?? shippingRules[0];
    setEditing({
      categoryId: categories[0].id,
      shippingRuleId: defaultShippingRule.id,
      title: '',
      subtitle: '',
      coverUrl: defaultCover,
      galleryUrls: [defaultCover],
      descriptionHtml: '<p>商品详情介绍</p>',
      status: 'ON_SALE',
      isFeatured: false,
      sortOrder: 100,
      skus: [
        {
          skuCode: '',
          specName: '标准规格',
          priceCents: 9900,
          priceYuan: '99.00',
          costPriceCents: null,
          costYuan: '',
          stock: 100,
          isActive: true
        }
      ]
    });
  };

  const handleSaveInlineSkuCode = async (skuId: number, overrideCode?: string) => {
    setInlineSkuError('');
    setInlineSkuSaving(true);
    try {
      const targetCode = overrideCode !== undefined ? overrideCode : inlineSkuCode.trim();
      await adminFetch(`/api/admin/products/skus/${skuId}/code`, {
        method: 'PATCH',
        body: JSON.stringify({ skuCode: targetCode })
      });
      setInlineSkuId(null);
      setInlineSkuCode('');
      await loadAll();
    } catch (err) {
      setInlineSkuError(err instanceof Error ? err.message : '修改 SKU 编码失败');
    } finally {
      setInlineSkuSaving(false);
    }
  };

  const openEditModal = (p: Product) => {
    setEditing({
      id: p.id,
      categoryId: p.categoryId,
      shippingRuleId: p.shippingRuleId,
      title: p.title,
      subtitle: p.subtitle ?? '',
      coverUrl: p.coverUrl,
      galleryUrls: p.galleryUrls.length > 0 ? p.galleryUrls : [p.coverUrl],
      descriptionHtml: p.descriptionHtml,
      status: p.status,
      isFeatured: Boolean(p.isFeatured),
      sortOrder: p.sortOrder,
      skus: p.skus.map((s) => ({
        ...s,
        priceYuan: formatYuan(s.priceCents),
        costYuan: s.costPriceCents !== null && s.costPriceCents !== undefined ? formatYuan(s.costPriceCents) : ''
      }))
    });
  };

  const handleToggleFeatured = async (p: Product) => {
    setError('');
    try {
      await adminFetch(`/api/admin/products/${p.id}/featured`, {
        method: 'PUT',
        body: JSON.stringify({ isFeatured: !p.isFeatured })
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换首页推荐状态失败');
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-header flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="admin-h1">商品与 SKU 管理</h1>
          <p className="admin-subtitle">
            管理实物商品规格、轮播图文、售价、实时库存及上下架状态
          </p>
        </div>
        <button onClick={openCreateModal} className="admin-btn-primary">
          + 新增商品
        </button>
      </div>

      {error && (
        <div className="rounded-[24px] bg-rose-500/10 p-4 text-sm font-medium text-rose-600">
          {error}
        </div>
      )}

      {canManageCategories && (
        <div className="admin-card flex flex-wrap items-center gap-4">
          <h2 className="admin-h2 mr-2">商品分类：</h2>
          <div className="flex flex-wrap gap-2 flex-1">
            {categories.map((c) => (
              <div
                key={c.id}
                className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm font-medium text-slate-700 inline-flex items-center gap-2"
              >
                <span>{c.name}</span>
                <button
                  type="button"
                  onClick={() => handleRenameCategory(c)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  改名
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteCategory(c)}
                  className="text-sm font-bold text-rose-500 hover:text-rose-700 cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="新分类名称"
              className="admin-input"
            />
            <button onClick={handleAddCategory} className="admin-btn-primary">
              添加分类
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4">
        {products.map((p) => {
          const statusMeta = getProductStatusMeta(p.status);
          return (
            <div
              key={p.id}
              className="admin-card flex flex-wrap justify-between items-center gap-4"
            >
              <div className="flex items-start gap-4">
                <img
                  src={p.coverUrl}
                  alt={p.title}
                  className="w-16 h-16 rounded-2xl object-cover bg-slate-100"
                />
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-base font-bold text-slate-900">{p.title}</span>
                    <span className={`admin-badge ${statusMeta.className}`}>
                      {statusMeta.label}
                    </span>
                    {p.isFeatured && (
                      <span className="admin-badge bg-amber-500/10 text-amber-700">
                        首页Banner推荐
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-slate-500 mt-1">
                    分类：{p.category?.name ?? '-'} · 运费：{p.shippingRule?.name ?? '-'} · 销量：
                    <span className="tabular-nums">{p.salesCount}</span>
                  </div>
                  <div className="flex flex-col gap-2 mt-2.5">
                    {p.skus.map((s) => {
                      const pm = s.priceMatrix;
                      return (
                        <div
                          key={s.skuCode}
                          className={`rounded-2xl bg-slate-50 border border-dashed border-slate-200 px-3.5 py-2.5 text-sm tabular-nums ${
                            s.isActive ? '' : 'opacity-50 line-through'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-bold text-slate-800">{s.specName}</span>
                            {inlineSkuId === s.id ? (
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <input
                                  value={inlineSkuCode}
                                  onChange={(e) => setInlineSkuCode(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && s.id) {
                                      e.preventDefault();
                                      handleSaveInlineSkuCode(s.id);
                                    } else if (e.key === 'Escape') {
                                      setInlineSkuId(null);
                                      setInlineSkuError('');
                                    }
                                  }}
                                  placeholder="输入新编码（留空自动生成）"
                                  className="h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono text-slate-900 outline-none focus:ring-2 focus:ring-slate-900/20 w-44"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  disabled={inlineSkuSaving}
                                  onClick={() => s.id && handleSaveInlineSkuCode(s.id)}
                                  className="rounded-full h-7 px-3 bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                  保存
                                </button>
                                <button
                                  type="button"
                                  disabled={inlineSkuSaving}
                                  onClick={() => s.id && handleSaveInlineSkuCode(s.id, '')}
                                  className="rounded-full h-7 px-3 bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                  自动生成
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInlineSkuId(null);
                                    setInlineSkuError('');
                                  }}
                                  className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer px-1"
                                >
                                  取消
                                </button>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="font-mono text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-0.5">
                                  {s.skuCode}
                                </span>
                                {s.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInlineSkuId(s.id ?? null);
                                      setInlineSkuCode(s.skuCode);
                                      setInlineSkuError('');
                                    }}
                                    className="text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                                  >
                                    改编码
                                  </button>
                                )}
                              </span>
                            )}
                            <span className="text-slate-500">原价 ¥{formatYuan(s.priceCents)}</span>
                            <span className="text-slate-500">
                              {s.costPriceCents !== null && s.costPriceCents !== undefined
                                ? `成本 ¥${formatYuan(s.costPriceCents)}`
                                : '未录成本价'}
                            </span>
                            {pm && (
                              <span
                                className={`admin-badge ${
                                  pm.guestPriceCents < pm.originalPriceCents
                                    ? 'bg-emerald-500/10 text-emerald-700'
                                    : 'bg-slate-200 text-slate-700'
                                }`}
                              >
                                普通用户售价 ¥{formatYuan(pm.guestPriceCents)} ({pm.guestRuleLabel})
                              </span>
                            )}
                            {pm && pm.guestProfitCents !== null && (
                              <span
                                className={`admin-badge ${
                                  pm.guestProfitCents < 0
                                    ? 'bg-rose-500/10 text-rose-700 animate-pulse'
                                    : 'bg-emerald-500/10 text-emerald-700'
                                }`}
                              >
                                {pm.guestProfitCents < 0
                                  ? `亏本预警 -¥${formatYuan(Math.abs(pm.guestProfitCents))}`
                                  : `毛利 +¥${formatYuan(pm.guestProfitCents)}`}
                              </span>
                            )}
                            <span className="text-slate-500">库存 {s.stock}</span>
                          </div>
                          {inlineSkuId === s.id && inlineSkuError && (
                            <div className="mt-1.5 text-xs font-bold text-rose-600">
                              {inlineSkuError}
                            </div>
                          )}
                          {pm && (pm.memberPreviews.length > 0 || pm.bestCouponPreview) && (
                            <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                              {pm.memberPreviews.map((m) => (
                                <span
                                  key={m.levelId}
                                  className={`rounded-full px-3 py-0.5 font-bold ${
                                    m.profitCents !== null && m.profitCents < 0
                                      ? 'bg-rose-500/10 text-rose-700'
                                      : 'bg-amber-500/10 text-amber-700'
                                  }`}
                                >
                                  {m.levelName}：¥{formatYuan(m.priceCents)}
                                  {m.profitCents !== null && m.profitCents < 0
                                    ? ` (亏本 -¥${formatYuan(Math.abs(m.profitCents))})`
                                    : ''}
                                </span>
                              ))}
                              {pm.bestCouponPreview && (
                                <span
                                  className={`rounded-full px-3 py-0.5 font-bold ${
                                    pm.bestCouponPreview.profitCents !== null &&
                                    pm.bestCouponPreview.profitCents < 0
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-rose-500/10 text-rose-700'
                                  }`}
                                >
                                  叠券最低到手 ¥{formatYuan(pm.bestCouponPreview.finalPriceCents)} ·{' '}
                                  {pm.bestCouponPreview.formulaSummary}
                                  {pm.bestCouponPreview.profitCents !== null
                                    ? pm.bestCouponPreview.profitCents < 0
                                      ? ` · 亏本预警 -¥${formatYuan(Math.abs(pm.bestCouponPreview.profitCents))}`
                                      : ` · 毛利 +¥${formatYuan(pm.bestCouponPreview.profitCents)}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleFeatured(p)}
                  className={p.isFeatured ? 'admin-btn-primary h-10 px-4' : 'admin-btn-secondary'}
                >
                  {p.isFeatured ? '取消首页推荐' : '设为首页Banner'}
                </button>
                <button onClick={() => openEditModal(p)} className="admin-btn-secondary">
                  编辑商品
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <ProductEditorModal
          initialState={editing}
          categories={categories}
          shippingRules={shippingRules}
          onClose={() => setEditing(null)}
          onSaved={loadAll}
        />
      )}
    </div>
  );
}
