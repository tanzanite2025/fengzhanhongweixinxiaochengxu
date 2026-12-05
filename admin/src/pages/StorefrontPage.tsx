import { useCallback, useEffect, useState } from 'react';
import { BannerManagerTab } from '../components/storefront/BannerManagerTab';
import { FeedSettingsTab } from '../components/storefront/FeedSettingsTab';
import { ShowcaseManagerTab } from '../components/storefront/ShowcaseManagerTab';
import { adminFetch } from '../lib/api';
import type { HomeBannerRecord, StorefrontConfig, StorefrontProductOption } from '../types';

type StorefrontTab = 'banner' | 'showcase' | 'feed';

export function StorefrontPage() {
  const [subTab, setSubTab] = useState<StorefrontTab>('banner');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [config, setConfig] = useState<StorefrontConfig | null>(null);
  const [banners, setBanners] = useState<HomeBannerRecord[]>([]);
  const [products, setProducts] = useState<StorefrontProductOption[]>([]);

  const loadAll = useCallback(async () => {
    const [cfg, bannerList, prodList] = await Promise.all([
      adminFetch<StorefrontConfig>('/api/admin/storefront/config'),
      adminFetch<HomeBannerRecord[]>('/api/admin/storefront/banners'),
      adminFetch<StorefrontProductOption[]>('/api/admin/storefront/products')
    ]);
    setConfig(cfg);
    setBanners(bannerList);
    setProducts(prodList);
  }, []);

  useEffect(() => {
    setError('');
    loadAll().catch((err) => {
      setError(err instanceof Error ? err.message : '加载首页装修配置失败');
    });
  }, [loadAll]);

  const handleSaveConfig = async (next: StorefrontConfig, okMsg: string) => {
    setError('');
    setSuccessMsg('');
    try {
      const updated = await adminFetch<StorefrontConfig>('/api/admin/storefront/config', {
        method: 'PUT',
        body: JSON.stringify(next)
      });
      setConfig(updated);
      setSuccessMsg(okMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存首页配置失败');
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-header flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="admin-h1">小程序首页装修与展示配置</h1>
          <p className="admin-subtitle">
            按首页从上到下的 3 个展示模块分区配置：顶部 Banner 轮播图、横滑精选橱窗与底部商品流
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: 'banner', label: '1. Banner 轮播配置' },
              { key: 'showcase', label: '2. 热销横滑橱窗配置' },
              { key: 'feed', label: '3. 商品列表流设置' }
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setSubTab(t.key);
                setSuccessMsg('');
              }}
              className={`rounded-full h-10 px-4 text-sm font-bold cursor-pointer transition ${
                subTab === t.key
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-dashed border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-2xl bg-emerald-50 border border-dashed border-emerald-200 px-4 py-3 text-sm font-medium text-emerald-700">
          {successMsg}
        </div>
      )}

      {!config ? (
        <div className="admin-card text-sm text-slate-500">正在加载首页配置数据...</div>
      ) : (
        <>
          {subTab === 'banner' && (
            <BannerManagerTab
              config={config}
              banners={banners}
              products={products}
              onSaveConfig={handleSaveConfig}
              onRefresh={loadAll}
              onError={setError}
              onSuccess={setSuccessMsg}
            />
          )}
          {subTab === 'showcase' && (
            <ShowcaseManagerTab
              config={config}
              products={products}
              onSaveConfig={handleSaveConfig}
            />
          )}
          {subTab === 'feed' && (
            <FeedSettingsTab config={config} onSaveConfig={handleSaveConfig} />
          )}
        </>
      )}
    </div>
  );
}
