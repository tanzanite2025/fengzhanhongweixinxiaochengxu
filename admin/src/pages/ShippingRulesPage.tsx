import { useEffect, useState } from 'react';
import { RegionPickerModal } from '../components/RegionPickerModal';
import { adminFetch, formatYuan } from '../lib/api';
import { normalizeExcludedSelections } from '../lib/chinaRegions';
import type { ShippingRule } from '../types';

export function ShippingRulesPage() {
  const [rules, setRules] = useState<ShippingRule[]>([]);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [baseYuan, setBaseYuan] = useState('8.00');
  const [extraYuan, setExtraYuan] = useState('2.00');
  const [freeYuan, setFreeYuan] = useState('99.00');
  const [excludedRegions, setExcludedRegions] = useState<string[]>(['西藏', '新疆']);
  const [showRegionPicker, setShowRegionPicker] = useState(false);
  const [isDefault, setIsDefault] = useState(false);

  const loadRules = async () => {
    setError('');
    try {
      const list = await adminFetch<ShippingRule[]>('/api/admin/shipping-rules');
      setRules(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载运费模板失败');
    }
  };

  useEffect(() => {
    loadRules();
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setBaseYuan('8.00');
    setExtraYuan('2.00');
    setFreeYuan('99.00');
    setExcludedRegions(['西藏', '新疆']);
    setIsDefault(false);
  };

  const handleEditClick = (r: ShippingRule) => {
    setEditingId(r.id);
    setName(r.name);
    setBaseYuan(formatYuan(r.baseFeeCents));
    setExtraYuan(formatYuan(r.extraItemFeeCents));
    setFreeYuan(r.freeThresholdCents !== null ? formatYuan(r.freeThresholdCents) : '');
    setExcludedRegions(normalizeExcludedSelections(r.excludedProvinces));
    setIsDefault(r.isDefault);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const excluded = normalizeExcludedSelections(excludedRegions);

      const baseCents = Math.round(Number(baseYuan) * 100);
      const extraCents = Math.round(Number(extraYuan) * 100);
      const freeCents = freeYuan.trim() ? Math.round(Number(freeYuan) * 100) : null;

      if (
        !Number.isFinite(baseCents) ||
        baseCents < 0 ||
        !Number.isFinite(extraCents) ||
        extraCents < 0 ||
        (freeCents !== null && (!Number.isFinite(freeCents) || freeCents < 0))
      ) {
        setError('运费和满额包邮门槛必须为非负有效数字');
        return;
      }

      const payload = {
        name: name.trim(),
        isDefault,
        baseFeeCents: baseCents,
        extraItemFeeCents: extraCents,
        freeThresholdCents: freeCents,
        excludedProvinces: excluded
      };

      if (editingId !== null) {
        await adminFetch(`/api/admin/shipping-rules/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
      } else {
        await adminFetch('/api/admin/shipping-rules', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }

      resetForm();
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存运费模板失败');
    }
  };

  const handleSetDefault = async (r: ShippingRule) => {
    setError('');
    try {
      await adminFetch(`/api/admin/shipping-rules/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: r.name,
          isDefault: true,
          baseFeeCents: r.baseFeeCents,
          extraItemFeeCents: r.extraItemFeeCents,
          freeThresholdCents: r.freeThresholdCents,
          excludedProvinces: r.excludedProvinces
        })
      });
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : '设置默认失败');
    }
  };

  const handleDelete = async (r: ShippingRule) => {
    if (!window.confirm(`确认删除运费模板「${r.name}」吗？`)) return;
    setError('');
    try {
      await adminFetch(`/api/admin/shipping-rules/${r.id}`, { method: 'DELETE' });
      if (editingId === r.id) {
        resetForm();
      }
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除运费模板失败');
    }
  };

  const previewBase =
    baseYuan.trim() !== '' && Number.isFinite(Number(baseYuan)) && Number(baseYuan) >= 0
      ? Number(baseYuan)
      : 0;
  const previewExtra =
    extraYuan.trim() !== '' && Number.isFinite(Number(extraYuan)) && Number(extraYuan) >= 0
      ? Number(extraYuan)
      : 0;
  const previewThreeItems = previewBase + previewExtra * 2;
  const previewFreeThreshold =
    freeYuan.trim() !== '' && Number.isFinite(Number(freeYuan)) && Number(freeYuan) >= 0
      ? Number(freeYuan)
      : null;
  const previewExcludedList = normalizeExcludedSelections(excludedRegions);

  return (
    <div className="admin-page">
      <div className="admin-header">
        <h1 className="admin-h1">运费模板配置</h1>
        <p className="admin-subtitle">
          绑定到商品的按件计费规则：支持首件固定运费、续件加价、同模板商品满额包邮及偏远省份限制下单
        </p>
      </div>

      {error && (
        <div className="rounded-[24px] bg-rose-500/10 p-4 text-sm font-medium text-rose-600">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="admin-card space-y-5">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="admin-h2">
              {editingId !== null ? `编辑运费模板 #${editingId}` : '新增运费模板'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              每项均有对应计费说明，修改数值可在下方实时查看算费效果
            </p>
          </div>
          {editingId !== null && (
            <button
              type="button"
              onClick={resetForm}
              className="text-sm font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              取消编辑
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="admin-label">1. 模板名称（必填）</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：全国标准运费（满99包邮）"
              className="admin-input w-full h-12"
              required
            />
            <p className="text-xs text-slate-500 mt-1">
              用于在商品编辑页选择并区分不同运费策略
            </p>
          </div>

          <div>
            <label className="admin-label">2. 首件运费（元，买第 1 件收取）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={baseYuan}
              onChange={(e) => setBaseYuan(e.target.value)}
              placeholder="例如 8.00，填 0 表示首件免邮"
              className="admin-input w-full h-12 tabular-nums"
              required
            />
            <p className="text-xs text-slate-500 mt-1">
              同一模板商品购买第 1 件时收取的基础邮费
            </p>
          </div>

          <div>
            <label className="admin-label">3. 续件加价（元，第 2 件起每件加收）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={extraYuan}
              onChange={(e) => setExtraYuan(e.target.value)}
              placeholder="例如 2.00，填 0 表示多买不加价"
              className="admin-input w-full h-12 tabular-nums"
              required
            />
            <p className="text-xs text-slate-500 mt-1">
              同模板商品每多买 1 件叠加的运费，填 0 则固定按首件收费
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="admin-label">4. 满额包邮门槛（元，留空=不触发满额包邮）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={freeYuan}
              onChange={(e) => setFreeYuan(e.target.value)}
              placeholder="例如 99.00；如果不想设置满额包邮请清空此框"
              className="admin-input w-full h-12 tabular-nums"
            />
            <p className="text-xs text-slate-500 mt-1">
              订单中使用此模板的商品金额合计达到该金额时整组免邮（¥0.00）
            </p>
          </div>

          <div>
            <label className="admin-label">5. 不发货省 / 市（弹窗多选，自动去重，不选=全国发货）</label>
            <div className="min-h-12 rounded-2xl bg-slate-100 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5 flex-1">
                {excludedRegions.length === 0 ? (
                  <span className="text-sm text-slate-500 px-1">全国均可发货</span>
                ) : (
                  excludedRegions.map((region) => (
                    <span
                      key={region}
                      className="rounded-full bg-white border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5"
                    >
                      <span>{region}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setExcludedRegions((prev) => prev.filter((item) => item !== region))
                        }
                        className="text-slate-400 hover:text-rose-600 cursor-pointer leading-none"
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {excludedRegions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExcludedRegions([])}
                    className="rounded-full h-8 px-3 text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowRegionPicker(true)}
                  className="rounded-full h-8 px-3.5 bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer transition"
                >
                  选择地区 ({excludedRegions.length})
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              点击右侧「选择地区」打开省市多选弹窗（支持全选、反选、大区及城市多选），彻底避免错别字
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-4 text-sm text-slate-700 space-y-1 tabular-nums">
          <div className="text-xs font-bold text-slate-500">当前填写规则实时算费预览</div>
          <div>
            · 买 <span className="font-bold text-slate-900">1 件</span> 运费{' '}
            <span className="font-bold text-slate-900">¥{previewBase.toFixed(2)}</span>
            {' · '}买 <span className="font-bold text-slate-900">3 件</span> 运费{' '}
            <span className="font-bold text-slate-900">¥{previewThreeItems.toFixed(2)}</span>
            <span className="text-slate-500">
              （首件 ¥{previewBase.toFixed(2)} + 2×续件 ¥{previewExtra.toFixed(2)}）
            </span>
          </div>
          <div>
            · 包邮条件：
            {previewFreeThreshold !== null ? (
              <span className="font-bold text-emerald-700">
                同模板商品满 ¥{previewFreeThreshold.toFixed(2)} 自动包邮（¥0.00）
              </span>
            ) : (
              <span className="text-slate-600">未设置满额包邮（始终按件计费）</span>
            )}
            {' · '}限制区域：
            {previewExcludedList.length > 0 ? (
              <span className="font-bold text-rose-700">
                {previewExcludedList.join('、')} 禁止下单
              </span>
            ) : (
              <span className="text-emerald-700 font-bold">全国可发货</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            同时设为新建商品默认选中的运费模板
          </label>
          <button type="submit" className="admin-btn-primary">
            {editingId !== null ? '保存模板修改' : '新增运费模板'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-4">
        {rules.map((r) => (
          <div
            key={r.id}
            className="admin-card flex flex-wrap justify-between items-center gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2.5">
                <span className="text-base font-bold text-slate-900">{r.name}</span>
                {r.isDefault && (
                  <span className="admin-badge bg-emerald-500/10 text-emerald-700">
                    默认模板
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600 tabular-nums">
                <span>
                  首件：<strong className="text-slate-900">¥{formatYuan(r.baseFeeCents)}</strong>
                </span>
                <span>
                  续件加价：<strong className="text-slate-900">¥{formatYuan(r.extraItemFeeCents)}</strong>/件
                </span>
                <span>
                  满额包邮：
                  <strong className="text-slate-900">
                    {r.freeThresholdCents !== null ? `满 ¥${formatYuan(r.freeThresholdCents)} 免邮` : '不包邮'}
                  </strong>
                </span>
                <span>
                  不发货地区：
                  <strong className="text-slate-900">
                    {r.excludedProvinces.length > 0 ? r.excludedProvinces.join('、') : '全国发货'}
                  </strong>
                </span>
              </div>
            </div>
            <div className="flex gap-2">
              {!r.isDefault && (
                <button
                  onClick={() => handleSetDefault(r)}
                  className="admin-btn-secondary"
                >
                  设为默认
                </button>
              )}
              <button
                onClick={() => handleEditClick(r)}
                className="admin-btn-secondary"
              >
                编辑
              </button>
              <button
                onClick={() => handleDelete(r)}
                disabled={r.isDefault}
                title={r.isDefault ? '默认运费模板不可直接删除，请先将其他模板设为默认' : '删除运费模板'}
                className="admin-btn-danger"
              >
                删除
              </button>
            </div>
          </div>
        ))}
      </div>
      {showRegionPicker && (
        <RegionPickerModal
          initialSelected={excludedRegions}
          onClose={() => setShowRegionPicker(false)}
          onConfirm={(next) => {
            setExcludedRegions(next);
            setShowRegionPicker(false);
          }}
        />
      )}
    </div>
  );
}
