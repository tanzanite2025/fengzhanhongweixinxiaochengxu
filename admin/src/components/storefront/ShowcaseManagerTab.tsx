import { useState } from 'react';
import { formatYuan } from '../../lib/api';
import type { StorefrontConfig, StorefrontProductOption } from '../../types';

interface ShowcaseManagerTabProps {
  config: StorefrontConfig;
  products: StorefrontProductOption[];
  onSaveConfig: (next: StorefrontConfig, okMsg: string) => Promise<void>;
}

export function ShowcaseManagerTab({
  config,
  products,
  onSaveConfig
}: ShowcaseManagerTabProps) {
  const [showcaseEnabled, setShowcaseEnabled] = useState(config.showcaseEnabled);
  const [showcaseTitle, setShowcaseTitle] = useState(config.showcaseTitle);
  const [showcaseSubtitle, setShowcaseSubtitle] = useState(config.showcaseSubtitle);
  const [showcaseSource, setShowcaseSource] = useState<'AUTO_FEATURED' | 'MANUAL'>(
    config.showcaseSource
  );
  const [showcaseProductIds, setShowcaseProductIds] = useState<number[]>(
    config.showcaseProductIds
  );
  const [showcaseColumns, setShowcaseColumns] = useState<3 | 4>(config.showcaseColumns);
  const [showcaseLimit, setShowcaseLimit] = useState(String(config.showcaseLimit));
  const [saving, setSaving] = useState(false);

  const selectedProducts = showcaseProductIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is StorefrontProductOption => Boolean(p));

  const toggleProductInManual = (pid: number) => {
    setShowcaseProductIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  };

  const moveSelected = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= showcaseProductIds.length) return;
    const copy = [...showcaseProductIds];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setShowcaseProductIds(copy);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const limit = Math.max(4, Math.min(24, Math.round(Number(showcaseLimit) || 12)));
      await onSaveConfig(
        {
          ...config,
          showcaseEnabled,
          showcaseTitle: showcaseTitle.trim() || '热销好物橱窗',
          showcaseSubtitle: showcaseSubtitle.trim(),
          showcaseSource,
          showcaseProductIds,
          showcaseColumns,
          showcaseLimit: limit
        },
        '热销横滑橱窗配置已保存，小程序首页将实时按新布局与选品渲染'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="admin-card space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="admin-h2">模块二 · 首页横向滑动商品橱窗配置</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              自定义橱窗标题、每行展示商品数（默认 4 个一行）、左右滑动指示及选品顺序
            </p>
          </div>
          <button type="submit" disabled={saving} className="admin-btn-primary">
            {saving ? '保存中...' : '保存横滑橱窗配置'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <label className="rounded-2xl bg-slate-50 px-4 py-3 inline-flex items-center gap-2.5 text-sm font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={showcaseEnabled}
              onChange={(e) => setShowcaseEnabled(e.target.checked)}
            />
            首页展示横向商品橱窗模块
          </label>
          <div>
            <label className="admin-label">选品数据来源模式</label>
            <select
              value={showcaseSource}
              onChange={(e) =>
                setShowcaseSource(e.target.value as 'AUTO_FEATURED' | 'MANUAL')
              }
              className="admin-input w-full"
            >
              <option value="AUTO_FEATURED">自动按「首页推荐 / 热销权重」选取</option>
              <option value="MANUAL">手动勾选指定商品并自定义先后顺序</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="admin-label">橱窗模块标题</label>
            <input
              value={showcaseTitle}
              onChange={(e) => setShowcaseTitle(e.target.value)}
              placeholder="如：热销好物橱窗"
              className="admin-input w-full"
              required
            />
          </div>
          <div>
            <label className="admin-label">引导提示语（标题旁小字）</label>
            <input
              value={showcaseSubtitle}
              onChange={(e) => setShowcaseSubtitle(e.target.value)}
              placeholder="如：左右滑 / 点箭头"
              className="admin-input w-full"
            />
          </div>
          <div>
            <label className="admin-label">每屏一行展示数量</label>
            <select
              value={showcaseColumns}
              onChange={(e) => setShowcaseColumns(Number(e.target.value) === 3 ? 3 : 4)}
              className="admin-input w-full"
            >
              <option value={4}>每行展示 4 个商品（默认推荐）</option>
              <option value={3}>每行展示 3 个商品（大图卡片）</option>
            </select>
          </div>
          <div>
            <label className="admin-label">橱窗最多容纳商品数（4 ~ 24）</label>
            <input
              type="number"
              min="4"
              max="24"
              value={showcaseLimit}
              onChange={(e) => setShowcaseLimit(e.target.value)}
              className="admin-input w-full tabular-nums"
            />
          </div>
        </div>
      </div>

      {showcaseSource === 'MANUAL' && (
        <div className="admin-card space-y-4">
          <div>
            <h3 className="admin-h2">
              手动挑选橱窗商品与排序（已选 {selectedProducts.length} 款）
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              点击下方在售商品加入或移出橱窗；通过箭头调整排序，前 {showcaseColumns} 个展示在第 1 屏，第 {showcaseColumns + 1} 个起自动分页左滑查看
            </p>
          </div>

          {selectedProducts.length > 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4 space-y-2">
              <div className="text-xs font-bold text-slate-600">当前橱窗展示顺序：</div>
              <div className="flex flex-wrap gap-2">
                {selectedProducts.map((p, idx) => (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-white border border-slate-200 px-3 py-2 flex items-center gap-2 text-xs shadow-sm"
                  >
                    <span className="rounded-full bg-slate-900 text-white w-5 h-5 inline-flex items-center justify-center font-bold tabular-nums">
                      {idx + 1}
                    </span>
                    <img
                      src={p.coverUrl}
                      alt={p.title}
                      className="w-7 h-7 rounded-lg object-cover bg-slate-100 shrink-0"
                    />
                    <span className="font-bold text-slate-800 max-w-[140px] truncate">{p.title}</span>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => moveSelected(idx, -1)}
                        className="px-1 font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                        title="前移"
                      >
                        ↑
                      </button>
                    )}
                    {idx < selectedProducts.length - 1 && (
                      <button
                        type="button"
                        onClick={() => moveSelected(idx, 1)}
                        className="px-1 font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                        title="后移"
                      >
                        ↓
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleProductInManual(p.id)}
                      className="px-1 font-bold text-rose-500 hover:text-rose-700 cursor-pointer"
                      title="移除"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-h-80 overflow-y-auto pr-1">
            {products.map((p) => {
              const checked = showcaseProductIds.includes(p.id);
              const firstSku = p.skus[0];
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleProductInManual(p.id)}
                  className={`rounded-2xl border p-3 text-left flex items-center gap-3 cursor-pointer transition ${
                    checked
                      ? 'border-slate-900 bg-slate-50 ring-2 ring-slate-900/15'
                      : 'border-dashed border-slate-200 bg-white hover:border-slate-400'
                  }`}
                >
                  <img
                    src={p.coverUrl}
                    alt={p.title}
                    className="w-12 h-12 rounded-xl object-cover bg-slate-100 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900 truncate">{p.title}</div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                      ¥{formatYuan(firstSku?.priceCents ?? 0)} · 已售 {p.salesCount}
                    </div>
                  </div>
                  <span
                    className={`admin-badge shrink-0 ${
                      checked ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {checked ? '已选' : '选择'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </form>
  );
}
