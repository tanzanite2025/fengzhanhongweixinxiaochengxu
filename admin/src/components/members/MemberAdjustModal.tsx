import { useEffect, useState } from 'react';
import { adminFetch, formatYuan } from '../../lib/api';
import type { MemberAccountRow, MemberLevel, MemberLevelLogRecord } from '../../types';

interface MemberAdjustModalProps {
  account: MemberAccountRow;
  levels: MemberLevel[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

const SOURCE_LABEL_MAP: Record<string, { label: string; className: string }> = {
  AUTO_TRADE: { label: '成交自动定级', className: 'bg-emerald-500/10 text-emerald-700' },
  ADMIN_MANUAL: { label: '后台人工调级', className: 'bg-sky-500/10 text-sky-700' },
  RECALCULATE: { label: '规则批量重算', className: 'bg-amber-500/10 text-amber-700' }
};

function toLocalDatetimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDiscountShort(bps: number): string {
  return bps >= 10000 ? '无全局折扣 (10折)' : `${(bps / 1000).toFixed(1)}折`;
}

export function MemberAdjustModal({ account, levels, onClose, onSaved }: MemberAdjustModalProps) {
  const [selectedLevelId, setSelectedLevelId] = useState<string>(
    account.memberLevelId !== null ? String(account.memberLevelId) : ''
  );
  const [expireType, setExpireType] = useState<'PERMANENT' | 'UNTIL_DATE'>(
    account.memberExpireAt ? 'UNTIL_DATE' : 'PERMANENT'
  );
  const [expireLocal, setExpireLocal] = useState<string>(() =>
    toLocalDatetimeInput(account.memberExpireAt)
  );
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [logs, setLogs] = useState<MemberLevelLogRecord[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLogsLoading(true);
    adminFetch<MemberLevelLogRecord[]>(`/api/admin/members/${account.id}/logs`)
      .then((res) => {
        if (active) setLogs(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '加载变更日志失败');
      })
      .finally(() => {
        if (active) setLogsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    let memberExpireAt: string | null = null;
    if (selectedLevelId !== '' && expireType === 'UNTIL_DATE') {
      const parsed = new Date(expireLocal);
      if (!expireLocal || Number.isNaN(parsed.getTime())) {
        setError('请选择有效的会员到期时间，或切换为永久有效');
        return;
      }
      memberExpireAt = parsed.toISOString();
    }

    setSubmitting(true);
    try {
      await adminFetch(`/api/admin/members/${account.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          memberLevelId: selectedLevelId ? Number(selectedLevelId) : null,
          memberExpireAt,
          reason: reason.trim() || null
        })
      });
      const targetName =
        selectedLevelId === ''
          ? '非会员'
          : levels.find((l) => l.id === Number(selectedLevelId))?.name ?? '目标等级';
      onSaved(`已将用户 #${account.id} 的会员级别调整为「${targetName}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存会员调级失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="bg-white rounded-[32px] shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-dashed border-slate-200 pb-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              手动调整会员级别 · 用户 #{account.id}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {account.nickname || '未授权昵称'} · <span className="font-mono">{account.openId}</span> ·
              已成功交易 {account.completedOrdersCount} 单 / 累计实付 ¥
              {formatYuan(account.completedSpendCents)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full h-9 px-4 bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200 cursor-pointer"
          >
            关闭
          </button>
        </div>

        {error && (
          <div className="rounded-2xl bg-rose-50 border border-dashed border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="admin-label">目标会员级别</label>
            <select
              value={selectedLevelId}
              onChange={(e) => setSelectedLevelId(e.target.value)}
              className="admin-input w-full h-12"
            >
              <option value="">非会员（取消会员资格，按原价购买）</option>
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.code}) · {formatDiscountShort(l.discountBps)}
                  {!l.isActive ? ' [已停用]' : ''}
                </option>
              ))}
            </select>
          </div>

          {selectedLevelId !== '' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="admin-label">有效期方式</label>
                <select
                  value={expireType}
                  onChange={(e) => setExpireType(e.target.value as 'PERMANENT' | 'UNTIL_DATE')}
                  className="admin-input w-full h-12"
                >
                  <option value="PERMANENT">永久有效（不设到期时间）</option>
                  <option value="UNTIL_DATE">指定到期时间（过期自动失效）</option>
                </select>
              </div>
              {expireType === 'UNTIL_DATE' && (
                <div>
                  <label className="admin-label">会员到期时间</label>
                  <input
                    type="datetime-local"
                    value={expireLocal}
                    onChange={(e) => setExpireLocal(e.target.value)}
                    className="admin-input w-full h-12"
                    required
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="admin-label">调级说明 / 备注（可选，写入审计日志）</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：老客微信转单补录 / 线下签约企业大客户特批VIP"
              maxLength={120}
              className="admin-input w-full h-12"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="admin-btn-secondary">
              取消
            </button>
            <button type="submit" disabled={submitting} className="admin-btn-primary">
              {submitting ? '保存中...' : '确认调整会员级别'}
            </button>
          </div>
        </form>

        <div className="border-t border-dashed border-slate-200 pt-4 space-y-3">
          <div className="text-sm font-bold text-slate-800">等级变更审计流水（最近 30 条）</div>
          {logsLoading ? (
            <div className="text-xs text-slate-500">正在加载变更记录...</div>
          ) : logs.length === 0 ? (
            <div className="text-xs text-slate-500">暂无等级变更记录（当前为初始未交易或历史未记录状态）</div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {logs.map((log) => {
                const sourceMeta = SOURCE_LABEL_MAP[log.source] ?? {
                  label: log.source,
                  className: 'bg-slate-100 text-slate-700'
                };
                return (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 font-bold ${sourceMeta.className}`}>
                          {sourceMeta.label}
                        </span>
                        <span className="font-bold text-slate-800">
                          {log.fromLevelName ?? '非会员'} → {log.toLevelName ?? '非会员'}
                        </span>
                      </div>
                      <span className="font-mono text-slate-400">
                        {new Date(log.createdAt).toLocaleString('zh-CN', { hour12: false })}
                      </span>
                    </div>
                    {log.reason && <div className="text-slate-600">{log.reason}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
