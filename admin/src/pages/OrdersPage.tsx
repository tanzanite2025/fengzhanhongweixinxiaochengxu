import { useEffect, useState } from 'react';
import { adminFetch, formatYuan } from '../lib/api';
import { getAbnormalPayMeta, getOrderStatusMeta, getWechatSyncMeta } from '../lib/labels';
import type { AdminOrder, ExpressCompany } from '../types';

export function OrdersPage() {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [companies, setCompanies] = useState<ExpressCompany[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [error, setError] = useState('');
  const [shippingOrderId, setShippingOrderId] = useState<number | null>(null);
  const [shippingModalMode, setShippingModalMode] = useState<'ship' | 'update'>('ship');
  const [expressCode, setExpressCode] = useState('SF');
  const [trackingNo, setTrackingNo] = useState('');

  const loadOrders = async (status = statusFilter, targetPage = page) => {
    setError('');
    try {
      const [res, expressList] = await Promise.all([
        adminFetch<{ total: number; items: AdminOrder[] }>(
          `/api/admin/orders?status=${encodeURIComponent(status)}&page=${targetPage}&pageSize=${pageSize}`
        ),
        adminFetch<ExpressCompany[]>('/api/admin/express-companies')
      ]);
      setOrders(res.items);
      setTotal(res.total);
      setCompanies(expressList);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载订单失败');
    }
  };

  useEffect(() => {
    loadOrders(statusFilter, page);
  }, [statusFilter, page]);

  const openShippingModal = (order: AdminOrder, mode: 'ship' | 'update') => {
    setError('');
    setShippingModalMode(mode);
    setShippingOrderId(order.id);
    setExpressCode(order.expressCompanyCode ?? 'SF');
    setTrackingNo(order.trackingNumber ?? '');
  };

  const handleShipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shippingOrderId) return;
    const trimmedTracking = trackingNo.trim();
    if (trimmedTracking.length < 5 || /\s/.test(trimmedTracking)) {
      setError('请输入至少5位且不含空格的快递单号');
      return;
    }

    setError('');
    const endpoint =
      shippingModalMode === 'update'
        ? `/api/admin/orders/${shippingOrderId}/update-shipping`
        : `/api/admin/orders/${shippingOrderId}/ship`;
    try {
      const updated = await adminFetch<AdminOrder>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          expressCompanyCode: expressCode,
          trackingNumber: trimmedTracking
        })
      });
      if (updated.wechatShippingSyncStatus === 'FAILED') {
        setError(
          `物流单号已保存，但同步微信发货管理失败（请检查配置后重试）：${updated.wechatShippingSyncError ?? '未知错误'}`
        );
      }
      setShippingOrderId(null);
      setTrackingNo('');
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleRetryAbnormalRefund = async (orderId: number) => {
    if (!window.confirm('确认重新调用微信退款接口退回该异常付款订单的货款吗？')) return;
    setError('');
    try {
      await adminFetch<AdminOrder>(`/api/admin/orders/${orderId}/retry-abnormal-refund`, {
        method: 'POST'
      });
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : '异常退款重试失败');
    }
  };

  const handleRetrySync = async (orderId: number) => {
    setError('');
    try {
      const updated = await adminFetch<AdminOrder>(
        `/api/admin/orders/${orderId}/retry-wechat-shipping`,
        { method: 'POST' }
      );
      if (updated.wechatShippingSyncStatus === 'FAILED') {
        setError(`重试同步微信发货仍然失败：${updated.wechatShippingSyncError ?? '未知错误'}`);
      }
      await loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : '重试失败');
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-header flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="admin-h1">订单履约与微信发货</h1>
          <p className="admin-subtitle">
            发货后自动调用微信 upload_shipping_info 接口，确保货款合规结算
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="admin-input h-11 bg-white font-medium"
        >
          <option value="ALL">全部订单</option>
          <option value="PENDING_PAYMENT">待付款</option>
          <option value="PENDING_SHIPMENT">待发货</option>
          <option value="SHIPPED">已发货</option>
          <option value="COMPLETED">已完成</option>
          <option value="REFUND_REQUESTED">售后中</option>
          <option value="REFUNDED">已退款</option>
        </select>
      </div>

      {error && (
        <div className="rounded-[24px] bg-rose-500/10 p-4 text-sm font-medium text-rose-600">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {orders.map((order) => {
          const orderMeta = getOrderStatusMeta(order.status);
          const wxMeta = getWechatSyncMeta(order.wechatShippingSyncStatus);
          const abnormalMeta = getAbnormalPayMeta(order.abnormalPayStatus);

          return (
            <div key={order.id} className="admin-card space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2 border-b border-dashed border-slate-200 pb-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-900">
                    {order.orderNo}
                  </span>
                  <span className={`admin-badge ${orderMeta.className}`}>
                    {orderMeta.label}
                  </span>
                  {order.shippedAt !== null && (
                    <span className={`admin-badge ${wxMeta.className}`}>
                      {wxMeta.label}
                    </span>
                  )}
                  {order.abnormalPayStatus !== 'NONE' && (
                    <span className={`admin-badge ${abnormalMeta.className}`}>
                      {abnormalMeta.label}
                    </span>
                  )}
                </div>
                <div className="text-base font-bold tabular-nums text-slate-900">
                  ¥{formatYuan(order.totalAmountCents)}
                </div>
              </div>

              <div className="text-sm text-slate-600">
                收货人：{order.receiverName}（<span className="font-mono tabular-nums">{order.receiverPhone}</span>）·{' '}
                {order.receiverProvince}
                {order.receiverCity}
                {order.receiverDistrict}
                {order.receiverDetail}
                {order.buyerRemark ? ` · 留言：${order.buyerRemark}` : ''}
              </div>

              <div className="flex flex-wrap gap-2.5">
                {order.items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-slate-50 px-3.5 py-2 text-sm flex items-center gap-2"
                  >
                    <span className="font-medium text-slate-900">{item.productTitle}</span>
                    <span className="text-slate-500">
                      ({item.skuSpecName}) × {item.quantity}
                    </span>
                  </div>
                ))}
              </div>

              {order.trackingNumber && (
                <div className="text-sm text-slate-700">
                  物流：{order.expressCompanyName} |{' '}
                  <span className="font-mono tabular-nums font-medium">{order.trackingNumber}</span>
                </div>
              )}
              {order.wechatShippingSyncError && (
                <div className="text-sm text-rose-600">
                  微信同步异常：{order.wechatShippingSyncError}
                </div>
              )}
              {order.abnormalPayNote && (
                <div className="text-sm text-rose-600 font-medium">
                  支付对账异常：{order.abnormalPayNote}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                {order.status === 'PENDING_SHIPMENT' && (
                  <button
                    onClick={() => openShippingModal(order, 'ship')}
                    className="admin-btn-primary"
                  >
                    录入物流并发货
                  </button>
                )}
                {order.status === 'SHIPPED' && (
                  <button
                    onClick={() => openShippingModal(order, 'update')}
                    className="admin-btn-secondary"
                  >
                    修改物流单号
                  </button>
                )}
                {order.wechatShippingSyncStatus === 'FAILED' && (
                  <button
                    onClick={() => handleRetrySync(order.id)}
                    className="rounded-full h-10 px-5 bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 cursor-pointer transition"
                  >
                    重试同步微信发货
                  </button>
                )}
                {order.status === 'CANCELLED' &&
                  order.abnormalPayStatus === 'MANUAL_REFUND_REQUIRED' && (
                    <button
                      onClick={() => handleRetryAbnormalRefund(order.id)}
                      className="rounded-full h-10 px-5 bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 cursor-pointer transition"
                    >
                      重试异常退款
                    </button>
                  )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-between items-center pt-2 text-sm text-slate-600">
        <span>共 {total} 条订单</span>
        <div className="flex items-center gap-2">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="admin-btn-secondary h-9"
          >
            上一页
          </button>
          <span className="tabular-nums font-medium">
            第 {page} / {Math.max(1, Math.ceil(total / pageSize))} 页
          </span>
          <button
            disabled={page * pageSize >= total}
            onClick={() => setPage((p) => p + 1)}
            className="admin-btn-secondary h-9"
          >
            下一页
          </button>
        </div>
      </div>

      {shippingOrderId !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleShipSubmit}
            className="w-full max-w-md rounded-[32px] bg-white p-8 shadow-2xl space-y-4"
          >
            <h2 className="admin-h2">
              {shippingModalMode === 'update' ? '修改物流单号并重推微信' : '录入快递单号'}
            </h2>
            <div>
              <label className="admin-label">快递公司</label>
              <select
                value={expressCode}
                onChange={(e) => setExpressCode(e.target.value)}
                className="admin-input w-full h-12"
              >
                {companies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="admin-label">快递单号</label>
              <input
                value={trackingNo}
                onChange={(e) => setTrackingNo(e.target.value)}
                placeholder="请输入真实快递单号"
                className="admin-input w-full h-12 font-mono"
                required
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShippingOrderId(null)}
                className="admin-btn-secondary"
              >
                取消
              </button>
              <button type="submit" className="admin-btn-primary">
                {shippingModalMode === 'update' ? '保存并重推微信' : '确认发货并同步微信'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
