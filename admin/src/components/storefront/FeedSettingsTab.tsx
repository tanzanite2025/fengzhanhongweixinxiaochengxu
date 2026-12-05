import { useState } from 'react';
import type { StorefrontConfig } from '../../types';

interface FeedSettingsTabProps {
  config: StorefrontConfig;
  onSaveConfig: (next: StorefrontConfig, okMsg: string) => Promise<void>;
}

export function FeedSettingsTab({ config, onSaveConfig }: FeedSettingsTabProps) {
  const [feedEnabled, setFeedEnabled] = useState(config.feedEnabled);
  const [feedTitle, setFeedTitle] = useState(config.feedTitle);
  const [showSalesCount, setShowSalesCount] = useState(config.showSalesCount);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveConfig(
        {
          ...config,
          feedEnabled,
          feedTitle: feedTitle.trim() || '全部精选好物',
          showSalesCount
        },
        '全部商品列表流及全局展示设置已保存'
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
            <h2 className="admin-h2">模块三 · 底部全部商品瀑布流与卡片字段设置</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              控制首页双列商品瀑布流的可见性、栏目标题以及是否展示“已售件数”
            </p>
          </div>
          <button type="submit" disabled={saving} className="admin-btn-primary">
            {saving ? '保存中...' : '保存商品流设置'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <label className="rounded-2xl bg-slate-50 px-4 py-3 inline-flex items-center gap-2.5 text-sm font-bold text-slate-800 cursor-pointer h-12">
            <input
              type="checkbox"
              checked={feedEnabled}
              onChange={(e) => setFeedEnabled(e.target.checked)}
            />
            首页底部显示双列商品流
          </label>
          <label className="rounded-2xl bg-slate-50 px-4 py-3 inline-flex items-center gap-2.5 text-sm font-bold text-slate-800 cursor-pointer h-12">
            <input
              type="checkbox"
              checked={showSalesCount}
              onChange={(e) => setShowSalesCount(e.target.checked)}
            />
            商品卡片显示「已售 XX 件」
          </label>
          <div>
            <label className="admin-label">商品列表栏目标题</label>
            <input
              value={feedTitle}
              onChange={(e) => setFeedTitle(e.target.value)}
              placeholder="例如：全部精选好物"
              className="admin-input w-full h-12"
              required
            />
          </div>
        </div>
      </div>

      <div className="admin-card space-y-3">
        <h3 className="admin-h2">当前小程序首页模块排布总览</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">1. 顶部 Banner 轮播</span>
              <span
                className={`admin-badge ${
                  config.bannerEnabled ? 'bg-emerald-500/10 text-emerald-700' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {config.bannerEnabled ? '已开启' : '已隐藏'}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {config.bannerAutoplay
                ? `自动轮播（每 ${(config.bannerIntervalMs / 1000).toFixed(1)} 秒）`
                : '手动滑动切换'}
            </div>
          </div>

          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">2. 横滑商品橱窗</span>
              <span
                className={`admin-badge ${
                  config.showcaseEnabled ? 'bg-emerald-500/10 text-emerald-700' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {config.showcaseEnabled ? '已开启' : '已隐藏'}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {config.showcaseTitle} · 每行 {config.showcaseColumns} 个 ·{' '}
              {config.showcaseSource === 'MANUAL' ? '手动指定顺序' : '自动精选排序'}
            </div>
          </div>

          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">3. 全部商品双列流</span>
              <span
                className={`admin-badge ${
                  feedEnabled ? 'bg-emerald-500/10 text-emerald-700' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {feedEnabled ? '已开启' : '已隐藏'}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              栏目标题：{feedTitle} · {showSalesCount ? '显示销量' : '隐藏销量'}
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
