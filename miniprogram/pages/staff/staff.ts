import { formatPrice } from '../../utils/format';
import { apiRequest } from '../../utils/request';

const PERM_LABEL_MAP: Record<string, string> = {
  'dashboard:view': '运营看板',
  'products:manage': '商品管理',
  'categories:manage': '分类管理',
  'shipping:manage': '运费模板',
  'promotions:manage': '活动中心',
  'orders:manage': '订单发货',
  'after_sales:manage': '售后退款',
  'admin_users:manage': '权限矩阵'
};

interface StaffProfileInfo {
  id: number;
  username: string;
  displayName: string;
  isActive: boolean;
  permissions: string[];
  permLabels: string[];
}

interface StaffOrderDisplay {
  id: number;
  orderNo: string;
  totalAmountCents: number;
  totalText: string;
  receiverName: string;
  receiverPhone: string;
  receiverProvince: string;
  receiverCity: string;
  receiverDistrict: string;
  receiverDetail: string;
  items: Array<{ id: number; productTitle: string; skuSpecName: string; quantity: number }>;
}

interface ExpressCompanyDto {
  code: string;
  name: string;
}

Page({
  data: {
    loading: true,
    isBound: false,
    staff: null as StaffProfileInfo | null,
    bindInput: '',
    loginSceneInput: '',
    canViewDashboard: false,
    canManageOrders: false,
    dashboard: null as {
      pendingShipmentCount: number;
      pendingAfterSalesCount: number;
      shippingSyncFailedCount: number;
    } | null,
    orders: [] as StaffOrderDisplay[],
    companies: [] as ExpressCompanyDto[],
    selectedCompanyIdx: 0,
    shipOrderId: 0,
    shipOrderNo: '',
    trackingNumber: ''
  },

  onShow() {
    this.loadProfile();
  },

  async loadProfile() {
    this.setData({ loading: true });
    try {
      const res = await apiRequest<{
        isBound: boolean;
        staff: {
          id: number;
          username: string;
          displayName: string;
          isActive: boolean;
          permissions: string[];
        } | null;
      }>({ url: '/api/staff/profile' });

      if (!res.isBound || !res.staff) {
        this.setData({
          loading: false,
          isBound: false,
          staff: null,
          canViewDashboard: false,
          canManageOrders: false
        });
        return;
      }

      const perms = res.staff.permissions;
      const staff: StaffProfileInfo = {
        ...res.staff,
        permLabels: perms.map((p) => PERM_LABEL_MAP[p] ?? p)
      };
      const canViewDashboard = res.staff.isActive && perms.includes('dashboard:view');
      const canManageOrders = res.staff.isActive && perms.includes('orders:manage');

      this.setData({
        loading: false,
        isBound: true,
        staff,
        canViewDashboard,
        canManageOrders
      });

      await this.loadStaffWorkbench();
    } catch (err: unknown) {
      this.setData({ loading: false });
      wx.showToast({
        title: err instanceof Error ? err.message : '加载员工身份失败',
        icon: 'none'
      });
    }
  },

  async loadStaffWorkbench() {
    const { canViewDashboard, canManageOrders } = this.data;
    try {
      if (canViewDashboard) {
        const dash = await apiRequest<{
          pendingShipmentCount: number;
          pendingAfterSalesCount: number;
          shippingSyncFailedCount: number;
        }>({ url: '/api/staff/dashboard' });
        this.setData({ dashboard: dash });
      }
      if (canManageOrders) {
        const [ordersRes, expressRes] = await Promise.all([
          apiRequest<{ items: StaffOrderDisplay[] }>({
            url: '/api/staff/orders?status=PENDING_SHIPMENT&page=1&pageSize=30'
          }),
          apiRequest<ExpressCompanyDto[]>({ url: '/api/staff/express-companies' })
        ]);
        this.setData({
          orders: ordersRes.items.map((o) => ({
            ...o,
            totalText: formatPrice(o.totalAmountCents)
          })),
          companies: expressRes
        });
      }
    } catch (err: unknown) {
      wx.showToast({
        title: err instanceof Error ? err.message : '加载工作台失败',
        icon: 'none'
      });
    }
  },

  onBindInput(e: WechatMiniprogram.Input) {
    this.setData({ bindInput: e.detail.value });
  },

  onScanBindCode() {
    wx.scanCode({
      success: (res) => {
        if (res.result) {
          this.submitBind(res.result);
        }
      },
      fail: () => {
        wx.showToast({ title: '已取消扫码', icon: 'none' });
      }
    });
  },

  onSubmitBindCode() {
    this.submitBind(this.data.bindInput);
  },

  async submitBind(rawScene: string) {
    const scene = rawScene.trim();
    if (!scene) {
      wx.showToast({ title: '请输入或扫描绑定码', icon: 'none' });
      return;
    }
    try {
      await apiRequest({
        url: '/api/staff/bind',
        method: 'POST',
        data: { scene }
      });
      wx.showToast({ title: '员工身份绑定成功', icon: 'success' });
      this.setData({ bindInput: '' });
      await this.loadProfile();
    } catch (err: unknown) {
      wx.showToast({ title: err instanceof Error ? err.message : '绑定失败', icon: 'none' });
    }
  },

  onLoginSceneInput(e: WechatMiniprogram.Input) {
    this.setData({ loginSceneInput: e.detail.value });
  },

  onScanLoginCode() {
    wx.scanCode({
      success: (res) => {
        if (res.result) {
          this.inspectAndConfirmLogin(res.result);
        }
      },
      fail: () => {
        wx.showToast({ title: '已取消扫码', icon: 'none' });
      }
    });
  },

  onSubmitLoginScene() {
    this.inspectAndConfirmLogin(this.data.loginSceneInput);
  },

  async inspectAndConfirmLogin(rawScene: string) {
    const scene = rawScene.trim();
    if (!scene) {
      wx.showToast({ title: '请输入或扫描登录授权码', icon: 'none' });
      return;
    }
    try {
      const inspected = await apiRequest<{
        scene: string;
        staff: { displayName: string; username: string };
      }>({
        url: `/api/staff/qr-login/inspect?scene=${encodeURIComponent(scene)}`
      });

      wx.showModal({
        title: '网页管理台扫码授权',
        content: `确认授权电脑端登录操作员账号「${inspected.staff.displayName} (${inspected.staff.username})」吗？`,
        confirmText: '确认登录',
        success: async (modalRes) => {
          if (!modalRes.confirm) return;
          try {
            await apiRequest({
              url: '/api/staff/qr-login/confirm',
              method: 'POST',
              data: { scene: inspected.scene }
            });
            wx.showToast({ title: '网页端已授权登录', icon: 'success' });
            this.setData({ loginSceneInput: '' });
          } catch (err: unknown) {
            wx.showToast({
              title: err instanceof Error ? err.message : '确认登录失败',
              icon: 'none'
            });
          }
        }
      });
    } catch (err: unknown) {
      wx.showToast({
        title: err instanceof Error ? err.message : '登录授权码无效或已过期',
        icon: 'none'
      });
    }
  },

  openShipModal(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id);
    const no = String(e.currentTarget.dataset.no ?? '');
    this.setData({
      shipOrderId: id,
      shipOrderNo: no,
      trackingNumber: ''
    });
  },

  closeShipModal() {
    this.setData({ shipOrderId: 0, shipOrderNo: '', trackingNumber: '' });
  },

  onCompanyChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedCompanyIdx: Number(e.detail.value) });
  },

  onTrackingInput(e: WechatMiniprogram.Input) {
    this.setData({ trackingNumber: e.detail.value });
  },

  onScanTrackingCode() {
    wx.scanCode({
      scanType: ['barCode', 'qrCode'],
      success: (res) => {
        if (res.result) {
          this.setData({ trackingNumber: res.result.trim() });
        }
      }
    });
  },

  async onConfirmShip() {
    const { shipOrderId, companies, selectedCompanyIdx, trackingNumber } = this.data;
    const company = companies[selectedCompanyIdx];
    const trimmed = trackingNumber.trim();
    if (!company) {
      wx.showToast({ title: '请选择快递公司', icon: 'none' });
      return;
    }
    if (trimmed.length < 5 || /\s/.test(trimmed)) {
      wx.showToast({ title: '请输入至少5位且不含空格的快递单号', icon: 'none' });
      return;
    }

    try {
      await apiRequest({
        url: `/api/staff/orders/${shipOrderId}/ship`,
        method: 'POST',
        data: { expressCompanyCode: company.code, trackingNumber: trimmed }
      });
      wx.showToast({ title: '发货成功并已同步微信', icon: 'success' });
      this.closeShipModal();
      await this.loadStaffWorkbench();
    } catch (err: unknown) {
      wx.showToast({
        title: err instanceof Error ? err.message : '发货失败',
        icon: 'none'
      });
    }
  }
});
