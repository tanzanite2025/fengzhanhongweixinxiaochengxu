import { useEffect, useState } from 'react';
import { adminFetch, formatYuan } from '../lib/api';
import type { DashboardStats } from '../types';

export function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    adminFetch<DashboardStats>('/api/admin/dashboard')
      .then(setStats)
      .catch((err) => setError(err instanceof Error ? err.message : '加载看板失败'));
  }, []);

  if (error) {
    return (
      <div className="rounded-[24px] border border-dashed border-rose-300 bg-rose-500/10 p-6 text-sm font-medium text-rose-600">
        {error}
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="admin-header">
        <h1 className="admin-h1">运营概览看板</h1>
        <p className="admin-subtitle">
          实时监控订单履约、售后待办与微信发货合规状态
        </p>
      </div>

      {!stats ? (
        <div className="text-sm text-slate-500">正在加载统计数据...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              累计实付成交额 (GMV)
            </div>
            <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
              ¥{formatYuan(stats.gmvCents)}
            </div>
          </div>

          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              全部订单数
            </div>
            <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{stats.totalOrders}</div>
          </div>

          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              待发货订单
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <span className="text-2xl font-bold tabular-nums text-slate-900">
                {stats.pendingShipmentCount}
              </span>
              {stats.pendingShipmentCount > 0 && (
                <span className="admin-badge bg-amber-500/10 text-amber-700">
                  待处理
                </span>
              )}
            </div>
          </div>

          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              待审核售后
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <span className="text-2xl font-bold tabular-nums text-slate-900">
                {stats.pendingAfterSalesCount}
              </span>
              {stats.pendingAfterSalesCount > 0 && (
                <span className="admin-badge bg-amber-500/10 text-amber-700">
                  待审核
                </span>
              )}
            </div>
          </div>

          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              微信发货同步失败
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <span className="text-2xl font-bold tabular-nums text-slate-900">
                {stats.shippingSyncFailedCount}
              </span>
              {stats.shippingSyncFailedCount > 0 ? (
                <span className="admin-badge bg-rose-500/10 text-rose-700 animate-pulse">
                  同步异常
                </span>
              ) : (
                <span className="admin-badge bg-emerald-500/10 text-emerald-700">
                  状态正常
                </span>
              )}
            </div>
          </div>

          <div className="admin-card">
            <div className="text-xs font-bold text-slate-500">
              关单后付款异常单
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <span className="text-2xl font-bold tabular-nums text-slate-900">
                {stats.abnormalPaidOrdersCount}
              </span>
              {stats.manualRefundRequiredCount > 0 ? (
                <span className="admin-badge bg-rose-500/10 text-rose-700 animate-pulse">
                  人工介入 {stats.manualRefundRequiredCount}
                </span>
              ) : stats.abnormalPaidOrdersCount > 0 ? (
                <span className="admin-badge bg-amber-500/10 text-amber-700">
                  已自动退款
                </span>
              ) : (
                <span className="admin-badge bg-emerald-500/10 text-emerald-700">
                  状态正常
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
