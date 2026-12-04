export interface StatusMeta {
  label: string;
  className: string;
}

const ORDER_STATUS_MAP: Record<string, StatusMeta> = {
  PENDING_PAYMENT: { label: '待付款', className: 'bg-amber-500/10 text-amber-700' },
  PENDING_SHIPMENT: { label: '待发货', className: 'bg-amber-500/10 text-amber-700' },
  SHIPPED: { label: '已发货', className: 'bg-sky-500/10 text-sky-700' },
  COMPLETED: { label: '已完成', className: 'bg-emerald-500/10 text-emerald-700' },
  CANCELLED: { label: '已取消', className: 'bg-slate-200 text-slate-600' },
  REFUND_REQUESTED: { label: '售后退款中', className: 'bg-amber-500/10 text-amber-700' },
  REFUNDED: { label: '已退款', className: 'bg-emerald-500/10 text-emerald-700' }
};

const WECHAT_SYNC_MAP: Record<string, StatusMeta> = {
  PENDING: { label: '微信发货待同步', className: 'bg-amber-500/10 text-amber-700' },
  SYNCED: { label: '微信发货已同步', className: 'bg-emerald-500/10 text-emerald-700' },
  FAILED: { label: '微信发货同步失败', className: 'bg-rose-500/10 text-rose-700 animate-pulse' },
  NOT_REQUIRED: { label: '无需微信发货同步', className: 'bg-slate-200 text-slate-600' }
};

const ABNORMAL_PAY_MAP: Record<string, StatusMeta> = {
  NONE: { label: '支付正常', className: 'bg-emerald-500/10 text-emerald-700' },
  AUTO_REFUNDED: { label: '关单重复付款已自动退款', className: 'bg-amber-500/10 text-amber-700' },
  MANUAL_REFUND_REQUIRED: { label: '异常付款待人工退款', className: 'bg-rose-500/10 text-rose-700 animate-pulse' }
};

const AFTER_SALE_STATUS_MAP: Record<string, StatusMeta> = {
  PENDING_REVIEW: { label: '待审核', className: 'bg-amber-500/10 text-amber-700' },
  APPROVED_REFUNDING: { label: '已同意 · 退款处理中', className: 'bg-sky-500/10 text-sky-700' },
  REFUNDED: { label: '已退款', className: 'bg-emerald-500/10 text-emerald-700' },
  REJECTED: { label: '已驳回', className: 'bg-slate-200 text-slate-600' },
  CANCELLED: { label: '买家已撤回', className: 'bg-slate-200 text-slate-600' },
  REFUND_FAILED: { label: '微信退款失败', className: 'bg-rose-500/10 text-rose-700' }
};

const PRODUCT_STATUS_MAP: Record<string, StatusMeta> = {
  ON_SALE: { label: '销售中', className: 'bg-emerald-500/10 text-emerald-700' },
  OFF_SALE: { label: '仓库中', className: 'bg-amber-500/10 text-amber-700' }
};

export function getOrderStatusMeta(status: string): StatusMeta {
  return ORDER_STATUS_MAP[status] ?? { label: `未知状态(${status})`, className: 'bg-slate-200 text-slate-700' };
}

export function getWechatSyncMeta(status: string): StatusMeta {
  return WECHAT_SYNC_MAP[status] ?? { label: `微信同步(${status})`, className: 'bg-amber-500/10 text-amber-700' };
}

export function getAbnormalPayMeta(status: string): StatusMeta {
  return ABNORMAL_PAY_MAP[status] ?? { label: `异常状态(${status})`, className: 'bg-rose-500/10 text-rose-700' };
}

export function getAfterSaleStatusMeta(status: string): StatusMeta {
  return AFTER_SALE_STATUS_MAP[status] ?? { label: `未知状态(${status})`, className: 'bg-slate-200 text-slate-700' };
}

export function getProductStatusMeta(status: string): StatusMeta {
  return PRODUCT_STATUS_MAP[status] ?? { label: `未知状态(${status})`, className: 'bg-slate-200 text-slate-700' };
}
