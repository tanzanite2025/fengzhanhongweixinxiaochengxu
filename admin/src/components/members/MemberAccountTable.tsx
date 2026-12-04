import { formatYuan } from '../../lib/api';
import type {
  MemberAccountFilter,
  MemberAccountListResponse,
  MemberAccountRow,
  MemberLevel
} from '../../types';

interface MemberAccountTableProps {
  data: MemberAccountListResponse;
  levels: MemberLevel[];
  filter: MemberAccountFilter;
  levelIdFilter: string;
  searchInput: string;
  recalculating: boolean;
  onChangeFilter: (next: MemberAccountFilter) => void;
  onChangeLevelIdFilter: (next: string) => void;
  onChangeSearchInput: (next: string) => void;
  onSearchSubmit: (e: React.FormEvent) => void;
  onPageChange: (nextPage: number) => void;
  onOpenAdjust: (row: MemberAccountRow) => void;
  onRecalculate: () => void;
}

const STATUS_BADGE: Record<MemberAccountRow['memberStatus'], { label: string; className: string }> = {
  ACTIVE: { label: '正式会员', className: 'bg-emerald-500/10 text-emerald-700' },
  NON_MEMBER: { label: '非会员', className: 'bg-slate-200 text-slate-600' },
  EXPIRED: { label: '已过期/停用', className: 'bg-amber-500/10 text-amber-700' }
};

function formatDiscountShort(bps: number): string {
  return bps >= 10000 ? '原价(10折)' : `${(bps / 1000).toFixed(1)}折`;
}

export function MemberAccountTable({
  data,
  levels,
  filter,
  levelIdFilter,
  searchInput,
  recalculating,
  onChangeFilter,
  onChangeLevelIdFilter,
  onChangeSearchInput,
  onSearchSubmit,
  onPageChange,
  onOpenAdjust,
  onRecalculate
}: MemberAccountTableProps) {
  const { summary, pagination, items } = data;
  const totalPages = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));

  const filterCards: Array<{ key: MemberAccountFilter; label: string; count: number; tone: string }> = [
    { key: 'all', label: '全部客户账号', count: summary.totalUsers, tone: 'text-slate-900' },
    { key: 'members', label: '当前正式会员', count: summary.activeMemberCount, tone: 'text-emerald-700' },
    { key: 'non_members', label: '非会员（未成交/原价）', count: summary.nonMemberCount, tone: 'text-slate-600' },
    { key: 'expired', label: '已过期 / 停用等级', count: summary.expiredMemberCount, tone: 'text-amber-700' }
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {filterCards.map((card) => {
          const active = filter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => onChangeFilter(card.key)}
              className={`rounded-[24px] border border-dashed p-4 text-left cursor-pointer transition ${
                active
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-300 bg-white hover:bg-slate-50'
              }`}
            >
              <div className={`text-xs font-bold ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                {card.label}
              </div>
              <div className={`text-2xl font-bold mt-1 tabular-nums ${active ? 'text-white' : card.tone}`}>
                {card.count}
              </div>
            </button>
          );
        })}
      </div>

      <div className="admin-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="admin-h2">会员与客户账户台账</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              精确区分正式会员与未成交非会员；每条账号展示真实已确认收货（COMPLETED）订单数与累计实付金额
            </p>
          </div>
          <button
            type="button"
            onClick={onRecalculate}
            disabled={recalculating}
            className="admin-btn-secondary"
          >
            {recalculating ? '重算中...' : '按规则重算历史已成交买家'}
          </button>
        </div>

        <form onSubmit={onSearchSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
          <input
            value={searchInput}
            onChange={(e) => onChangeSearchInput(e.target.value)}
            placeholder="搜索 #用户ID / 微信昵称 / OpenID / 手机号"
            className="admin-input h-11 md:col-span-2"
          />
          <select
            value={levelIdFilter}
            onChange={(e) => onChangeLevelIdFilter(e.target.value)}
            className="admin-input h-11"
          >
            <option value="">筛选具体等级（全部）</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.code})
              </option>
            ))}
          </select>
          <button type="submit" className="admin-btn-primary h-11">
            查询账户
          </button>
        </form>

        {items.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            当前筛选条件下暂无匹配的买家账户记录
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs font-bold text-slate-500 border-b border-dashed border-slate-200">
                  <th className="py-2.5 pr-4">账号</th>
                  <th className="py-2.5 pr-4">会员身份与等级</th>
                  <th className="py-2.5 pr-4">成功交易（COMPLETED）</th>
                  <th className="py-2.5 pr-4">全部下单 / 持券</th>
                  <th className="py-2.5 pr-4">有效期</th>
                  <th className="py-2.5 pr-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => {
                  const statusMeta = STATUS_BADGE[u.memberStatus];
                  return (
                    <tr key={u.id} className="border-b border-dashed border-slate-100">
                      <td className="py-3 pr-4">
                        <div className="font-bold text-slate-900">
                          <span className="font-mono text-xs text-slate-500 mr-1.5">#{u.id}</span>
                          {u.nickname || '未授权昵称'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {u.openId}
                          {u.phone ? ` · ${u.phone}` : ''}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`admin-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                          {u.memberLevel && (
                            <span className="font-bold text-slate-800">
                              {u.memberLevel.name}（{formatDiscountShort(u.memberLevel.discountBps)}）
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-4 tabular-nums">
                        <div className="font-bold text-slate-900">
                          {u.completedOrdersCount} 单 · ¥{formatYuan(u.completedSpendCents)}
                        </div>
                        <div className="text-xs text-slate-400">仅计入已确认收货交易</div>
                      </td>
                      <td className="py-3 pr-4 tabular-nums text-slate-600">
                        {u._count.orders} 单 / {u._count.coupons} 张券
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 tabular-nums">
                        {u.memberLevelId === null
                          ? '-'
                          : u.memberExpireAt
                            ? new Date(u.memberExpireAt).toLocaleString('zh-CN', { hour12: false })
                            : '永久有效'}
                      </td>
                      <td className="py-3 pr-2 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenAdjust(u)}
                          className="admin-btn-secondary h-9 px-3.5 text-xs"
                        >
                          手动调级 / 日志
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
            <span>
              共 {pagination.total} 个账户 · 第 {pagination.page} / {totalPages} 页
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => onPageChange(pagination.page - 1)}
                className="admin-btn-secondary h-8 px-3 text-xs"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={pagination.page >= totalPages}
                onClick={() => onPageChange(pagination.page + 1)}
                className="admin-btn-secondary h-8 px-3 text-xs"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
