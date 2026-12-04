import { useState } from 'react';
import { adminFetch, formatYuan } from '../../lib/api';
import type { MemberLevel } from '../../types';

interface MemberLevelManagerProps {
  levels: MemberLevel[];
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

function formatDiscountLabel(bps: number): string {
  if (bps >= 10000) return '无全局折扣 (10折)';
  return `${(bps / 1000).toFixed(1)}折`;
}

export function MemberLevelManager({
  levels,
  onRefresh,
  onError,
  onSuccess
}: MemberLevelManagerProps) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [discountFold, setDiscountFold] = useState('9.5');
  const [minCompletedOrders, setMinCompletedOrders] = useState('1');
  const [minSpendYuan, setMinSpendYuan] = useState('0');
  const [autoUpgradeEnabled, setAutoUpgradeEnabled] = useState(true);
  const [sortOrder, setSortOrder] = useState('20');
  const [description, setDescription] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setCode('');
    setDiscountFold('9.5');
    setMinCompletedOrders('1');
    setMinSpendYuan('0');
    setAutoUpgradeEnabled(true);
    setSortOrder('20');
    setDescription('');
    setIsDefault(false);
    setIsActive(true);
  };

  const startEdit = (lvl: MemberLevel) => {
    setEditingId(lvl.id);
    setName(lvl.name);
    setCode(lvl.code);
    setDiscountFold(String(Number((lvl.discountBps / 1000).toFixed(2))));
    setMinCompletedOrders(String(lvl.minCompletedOrders));
    setMinSpendYuan((lvl.minSpendCents / 100).toFixed(2));
    setAutoUpgradeEnabled(lvl.autoUpgradeEnabled);
    setSortOrder(String(lvl.sortOrder));
    setDescription(lvl.description ?? '');
    setIsDefault(lvl.isDefault);
    setIsActive(lvl.isActive);
    onError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onError('');
    setSubmitting(true);
    try {
      const discountBps = Math.round(Number(discountFold) * 1000);
      const ordersThreshold = Math.max(0, Math.round(Number(minCompletedOrders) || 0));
      const spendCents = Math.max(0, Math.round((Number(minSpendYuan) || 0) * 100));
      const parsedSort = Math.max(0, Math.round(Number(sortOrder) || 0));

      if (!Number.isFinite(discountBps) || discountBps < 100 || discountBps > 10000) {
        throw new Error('折扣率需在 0.1 折至 10 折之间');
      }

      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        discountBps,
        minCompletedOrders: ordersThreshold,
        minSpendCents: spendCents,
        autoUpgradeEnabled,
        description: description.trim() || null,
        isDefault,
        isActive,
        sortOrder: parsedSort
      };

      if (editingId !== null) {
        await adminFetch(`/api/admin/member-levels/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        onSuccess(`已更新会员等级「${payload.name}」`);
      } else {
        await adminFetch('/api/admin/member-levels', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        onSuccess(`已新增会员等级「${payload.name}」`);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存会员等级失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (lvl: MemberLevel) => {
    onError('');
    if (!window.confirm(`确认删除会员等级「${lvl.name}」？若仍有用户使用该等级将阻止删除。`)) {
      return;
    }
    try {
      await adminFetch(`/api/admin/member-levels/${lvl.id}`, { method: 'DELETE' });
      if (editingId === lvl.id) resetForm();
      onSuccess(`已删除会员等级「${lvl.name}」`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除会员等级失败');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-[24px] border border-dashed border-sky-200 bg-sky-50/70 px-5 py-4 text-xs text-sky-900 space-y-1">
        <div className="font-bold text-sm">会员准入与自动晋级核心规则</div>
        <div>
          1. <span className="font-bold">未买过必非会员</span>：新客户及仅有未付款/取消/退款订单的买家均为「非会员」；仅当订单<span className="font-bold">确认收货交易成功（COMPLETED）</span>后才纳入会员成长统计。
        </div>
        <div>
          2. <span className="font-bold">只升不降保护</span>：系统按「权重（sortOrder）」从高到低匹配达标等级；若管理员在台账中手动给客户设置了更高等级，后续购买低价商品不会被系统自动降级。
        </div>
      </div>

      <form onSubmit={handleSubmit} className="admin-card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="admin-h2">
            {editingId !== null ? `编辑会员等级 (#${editingId})` : '新增会员等级与晋级门槛'}
          </h2>
          {editingId !== null && (
            <button type="button" onClick={resetForm} className="admin-btn-secondary h-9 text-xs">
              退出编辑，改为新增
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="admin-label">等级名称</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：银卡会员 / 黑金VIP"
              className="admin-input w-full"
              required
            />
          </div>
          <div>
            <label className="admin-label">唯一编码（大写字母/数字/_）</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="例如：SILVER / BLACK_VIP"
              className="admin-input w-full font-mono"
              required
            />
          </div>
          <div>
            <label className="admin-label">全店默认折扣（10=不打折，9=9折）</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              max="10"
              value={discountFold}
              onChange={(e) => setDiscountFold(e.target.value)}
              className="admin-input w-full tabular-nums"
              required
            />
          </div>
          <div>
            <label className="admin-label">等级权重（越大等级越高）</label>
            <input
              type="number"
              min="0"
              max="10000"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="admin-input w-full tabular-nums"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="admin-label">晋级方式</label>
            <select
              value={autoUpgradeEnabled ? 'AUTO' : 'MANUAL_ONLY'}
              onChange={(e) => setAutoUpgradeEnabled(e.target.value === 'AUTO')}
              className="admin-input w-full"
            >
              <option value="AUTO">成交达标后自动入会/晋级</option>
              <option value="MANUAL_ONLY">仅后台人工手动授予（不自动升）</option>
            </select>
          </div>
          <div>
            <label className="admin-label">最少成功交易单数（COMPLETED）</label>
            <input
              type="number"
              min="0"
              value={minCompletedOrders}
              onChange={(e) => setMinCompletedOrders(e.target.value)}
              disabled={!autoUpgradeEnabled}
              className="admin-input w-full tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="admin-label">最低累计实付金额（元）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={minSpendYuan}
              onChange={(e) => setMinSpendYuan(e.target.value)}
              disabled={!autoUpgradeEnabled}
              className="admin-input w-full tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="admin-label">等级权益备注（可选）</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="例如：满3单或消费满500自动升级"
              className="admin-input w-full"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-5 text-sm text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              启用该等级（停用后对应会员价与折扣暂停生效）
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
              />
              设为基准展示等级
            </label>
          </div>
          <button type="submit" disabled={submitting} className="admin-btn-primary">
            {submitting ? '保存中...' : editingId !== null ? '保存等级修改' : '新增会员等级'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {levels.map((l) => {
          const isEditing = editingId === l.id;
          return (
            <div
              key={l.id}
              className={`rounded-[24px] border border-dashed p-5 space-y-2.5 transition ${
                isEditing ? 'border-slate-900 bg-slate-50' : 'border-slate-300 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900">{l.name}</span>
                    <span className="font-mono text-xs text-slate-500">({l.code})</span>
                    <span
                      className={`admin-badge ${
                        l.isActive ? 'bg-emerald-500/10 text-emerald-700' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {l.isActive ? '启用中' : '已停用'}
                    </span>
                    {l.isDefault && (
                      <span className="admin-badge bg-sky-500/10 text-sky-700">基准等级</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    权重：{l.sortOrder} · 全店默认折扣：
                    <span className="font-bold text-slate-800">{formatDiscountLabel(l.discountBps)}</span>
                    {l._count ? ` · 当前持有人数：${l._count.users} 人` : ''}
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(l)}
                    className="admin-btn-secondary h-8 px-3 text-xs"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(l)}
                    className="admin-btn-danger h-8 px-3 text-xs"
                  >
                    删除
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                {l.autoUpgradeEnabled ? (
                  <span>
                    自动晋级门槛：交易成功满 <span className="font-bold">{l.minCompletedOrders}</span> 单，且累计实付满{' '}
                    <span className="font-bold">¥{formatYuan(l.minSpendCents)}</span>
                  </span>
                ) : (
                  <span className="font-bold text-amber-700">仅限后台管理员人工授予（交易不自动升级）</span>
                )}
              </div>
              {l.description && <div className="text-xs text-slate-500">{l.description}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
