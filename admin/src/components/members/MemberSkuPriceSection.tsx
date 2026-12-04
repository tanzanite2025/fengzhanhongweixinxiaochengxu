import { useState } from 'react';
import { SkuPicker } from '../ProductSkuPicker';
import { adminFetch, formatYuan } from '../../lib/api';
import type { MemberLevel, PromotionProductOption, SkuMemberPriceRecord } from '../../types';

interface MemberSkuPriceSectionProps {
  products: PromotionProductOption[];
  levels: MemberLevel[];
  skuMemberPrices: SkuMemberPriceRecord[];
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function MemberSkuPriceSection({
  products,
  levels,
  skuMemberPrices,
  onRefresh,
  onError,
  onSuccess
}: MemberSkuPriceSectionProps) {
  const [mpSkuId, setMpSkuId] = useState<number>(() => products[0]?.skus[0]?.id ?? 0);
  const [mpLevelId, setMpLevelId] = useState<number>(() => levels[0]?.id ?? 0);
  const [mpPriceYuan, setMpPriceYuan] = useState('');
  const [saving, setSaving] = useState(false);

  const effectiveSkuId = mpSkuId || products[0]?.skus[0]?.id || 0;
  const effectiveLevelId = mpLevelId || levels[0]?.id || 0;

  const handleUpsert = async (e: React.FormEvent) => {
    e.preventDefault();
    onError('');
    setSaving(true);
    try {
      const memberPriceCents = Math.round(Number(mpPriceYuan) * 100);
      if (
        !effectiveSkuId ||
        !effectiveLevelId ||
        !Number.isFinite(memberPriceCents) ||
        memberPriceCents <= 0
      ) {
        throw new Error('请选择商品规格、会员等级并填写有效会员价');
      }
      await adminFetch('/api/admin/member-prices', {
        method: 'PUT',
        body: JSON.stringify({
          skuId: effectiveSkuId,
          memberLevelId: effectiveLevelId,
          memberPriceCents
        })
      });
      setMpPriceYuan('');
      onSuccess('已保存 SKU 专属会员价');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存专属会员价失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    onError('');
    try {
      await adminFetch(`/api/admin/member-prices/${id}`, { method: 'DELETE' });
      onSuccess('已删除 SKU 专属会员价');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除专属会员价失败');
    }
  };

  return (
    <form onSubmit={handleUpsert} className="admin-card space-y-4">
      <div>
        <h2 className="admin-h2">指定 SKU 固定会员价（优先级高于等级全局折扣）</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          为重点引流商品或特定规格设置精确会员专享价，必须低于该规格日常售价
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
        <SkuPicker products={products} selectedSkuId={effectiveSkuId} onChange={setMpSkuId} />
        <select
          value={effectiveLevelId}
          onChange={(e) => setMpLevelId(Number(e.target.value))}
          className="admin-input h-12"
        >
          {levels.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <input
          type="number"
          step="0.01"
          min="0.01"
          value={mpPriceYuan}
          onChange={(e) => setMpPriceYuan(e.target.value)}
          placeholder="专属会员价（元）"
          className="admin-input h-12 tabular-nums"
          required
        />
        <button type="submit" disabled={saving} className="admin-btn-primary h-12">
          {saving ? '保存中...' : '保存专属会员价'}
        </button>
      </div>

      {skuMemberPrices.length === 0 ? (
        <div className="text-xs text-slate-500">暂未配置指定 SKU 固定会员价（当前按等级全局折扣率核价）</div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {skuMemberPrices.map((mp) => (
            <div
              key={mp.id}
              className="rounded-full bg-slate-100 px-3 py-1.5 text-sm inline-flex items-center gap-2 tabular-nums"
            >
              <img
                src={mp.sku.product.coverUrl}
                alt={mp.sku.product.title}
                className="w-6 h-6 rounded-lg object-cover bg-white border border-slate-200 shrink-0"
              />
              <span>
                {mp.sku.product.title} ({mp.sku.specName}) · {mp.memberLevel.name}：¥
                {formatYuan(mp.memberPriceCents)}
              </span>
              <button
                type="button"
                onClick={() => handleDelete(mp.id)}
                className="text-rose-600 font-bold cursor-pointer px-1"
                title="删除此条专属价"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
