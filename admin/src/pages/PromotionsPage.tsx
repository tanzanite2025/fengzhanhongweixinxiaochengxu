import { useEffect, useState } from 'react';
import { ProductPicker, SkuPicker } from '../components/ProductSkuPicker';
import { adminFetch, formatYuan } from '../lib/api';
import type {
  CouponTemplate,
  DiscountActivity,
  MemberLevelOption,
  PricingRuleSettings,
  PricingSimulationResult,
  PromotionProductOption
} from '../types';

type SubTab = 'rules' | 'coupons' | 'activities';

const COUPON_PRIORITY_LABEL: Record<string, string> = {
  NEW_CUSTOMER: '新客专享券',
  PERCENT_OFF: '折扣比例券',
  AMOUNT_OFF: '满减立减券'
};

function defaultLocalDatetime(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isoToLocalDatetime(iso: string | null | undefined, fallbackDays = 0): string {
  if (!iso) return defaultLocalDatetime(fallbackDays);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return defaultLocalDatetime(fallbackDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCouponBenefitText(c: CouponTemplate): string {
  const prefix = c.minOrderCents > 0 ? `满 ¥${formatYuan(c.minOrderCents)}` : '无门槛';
  if (c.discountType === 'AMOUNT_OFF') {
    return `${prefix}${c.minOrderCents > 0 ? ' 减 ' : '直减 '}¥${formatYuan(c.discountAmountCents ?? 0)}`;
  }
  return `${prefix}享 ${((c.discountBps ?? 10000) / 1000).toFixed(1)} 折`;
}

function toIsoStrict(localStr: string, label: string): string {
  const parsed = new Date(localStr);
  if (!localStr || Number.isNaN(parsed.getTime())) {
    throw new Error(`请填写有效的${label}`);
  }
  return parsed.toISOString();
}

function formatDateTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function formatDiscountLabel(bps: number): string {
  if (bps >= 10000) return '无全局折扣 (10折)';
  return `${(bps / 1000).toFixed(1)} 折`;
}

export function PromotionsPage() {
  const [subTab, setSubTab] = useState<SubTab>('rules');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Global pricing rules & simulator
  const [pricingRules, setPricingRules] = useState<PricingRuleSettings>({
    itemVsMemberMode: 'LOWEST_ONLY',
    couponStackPolicy: 'ALLOW_WITH_DISCOUNTS',
    discountOrderMode: 'PERCENT_THEN_AMOUNT',
    couponPriorityOrder: ['NEW_CUSTOMER', 'PERCENT_OFF', 'AMOUNT_OFF'],
    minPayRatioBps: 0
  });
  const [simMode, setSimMode] = useState<'real' | 'manual'>('real');
  const [simSkuId, setSimSkuId] = useState<number>(0);
  const [simQuantity, setSimQuantity] = useState('1');
  const [simMemberLevelId, setSimMemberLevelId] = useState<string>('');
  const [simIsNewCustomer, setSimIsNewCustomer] = useState(true);
  const [simSelectedCouponIds, setSimSelectedCouponIds] = useState<number[]>([]);
  const [simOriginalYuan, setSimOriginalYuan] = useState('100.00');
  const [simCostYuan, setSimCostYuan] = useState('60.00');
  const [simActivityFold, setSimActivityFold] = useState('8.0');
  const [simMemberFold, setSimMemberFold] = useState('9.0');
  const [simCouponYuan, setSimCouponYuan] = useState('20.00');
  const [simResult, setSimResult] = useState<PricingSimulationResult | null>(null);

  // Shared catalogs
  const [products, setProducts] = useState<PromotionProductOption[]>([]);
  const [coupons, setCoupons] = useState<CouponTemplate[]>([]);
  const [activities, setActivities] = useState<DiscountActivity[]>([]);
  const [levels, setLevels] = useState<MemberLevelOption[]>([]);

  // Coupon form state
  const [editingCouponId, setEditingCouponId] = useState<number | null>(null);
  const [couponTitle, setCouponTitle] = useState('');
  const [couponKind, setCouponKind] = useState<'GENERAL' | 'NEW_CUSTOMER'>('NEW_CUSTOMER');
  const [couponDiscountType, setCouponDiscountType] = useState<'AMOUNT_OFF' | 'PERCENT_OFF'>('AMOUNT_OFF');
  const [couponHasThreshold, setCouponHasThreshold] = useState(false);
  const [minOrderYuan, setMinOrderYuan] = useState('0.00');
  const [discountAmountYuan, setDiscountAmountYuan] = useState('5.00');
  const [couponDiscountFold, setCouponDiscountFold] = useState('9.0');
  const [maxDiscountYuan, setMaxDiscountYuan] = useState('');
  const [couponScopeMode, setCouponScopeMode] = useState<'ALL' | 'SELECTED'>('ALL');
  const [couponProductIds, setCouponProductIds] = useState<number[]>([]);
  const [couponProductSearch, setCouponProductSearch] = useState('');
  const [totalStock, setTotalStock] = useState('200');
  const [perUserLimit, setPerUserLimit] = useState('1');
  const [receiveStartAt, setReceiveStartAt] = useState(() => defaultLocalDatetime(0));
  const [receiveEndAt, setReceiveEndAt] = useState(() => defaultLocalDatetime(30));
  const [validType, setValidType] = useState<'DAYS_AFTER_CLAIM' | 'FIXED_RANGE'>('DAYS_AFTER_CLAIM');
  const [validDays, setValidDays] = useState('7');
  const [validStartAt, setValidStartAt] = useState(() => defaultLocalDatetime(0));
  const [validEndAt, setValidEndAt] = useState(() => defaultLocalDatetime(30));

  // Discount activity form state
  const [editingActivityId, setEditingActivityId] = useState<number | null>(null);
  const [actTitle, setActTitle] = useState('');
  const [actStartAt, setActStartAt] = useState(() => defaultLocalDatetime(0));
  const [actEndAt, setActEndAt] = useState(() => defaultLocalDatetime(7));
  const [stackWithMemberPrice, setStackWithMemberPrice] = useState(false);
  const [actProductId, setActProductId] = useState<number>(0);
  const [actSkuId, setActSkuId] = useState<string>('');
  const [actDiscountType, setActDiscountType] = useState<'PERCENT_OFF' | 'FIXED_PRICE'>('PERCENT_OFF');
  const [actDiscountFold, setActDiscountFold] = useState('8.5');
  const [actFixedYuan, setActFixedYuan] = useState('59.00');

  const loadAll = async () => {
    setError('');
    try {
      const [rulesData, couponList, actList, levelList, prodList] = await Promise.all([
        adminFetch<PricingRuleSettings>('/api/admin/promotions/pricing-rules'),
        adminFetch<CouponTemplate[]>('/api/admin/coupons'),
        adminFetch<DiscountActivity[]>('/api/admin/discount-activities'),
        adminFetch<MemberLevelOption[]>('/api/admin/promotions/member-levels'),
        adminFetch<PromotionProductOption[]>('/api/admin/promotions/products')
      ]);
      setPricingRules(rulesData);
      setCoupons(couponList);
      setActivities(actList);
      setLevels(levelList);
      setProducts(prodList);

      if (prodList.length > 0 && actProductId === 0) {
        setActProductId(prodList[0].id);
        const firstSku = prodList.flatMap((p) => p.skus)[0];
        if (firstSku && simSkuId === 0) {
          setSimSkuId(firstSku.id);
        }
      } else if (prodList.length > 0 && simSkuId === 0) {
        const firstSku = prodList.flatMap((p) => p.skus)[0];
        if (firstSku) {
          setSimSkuId(firstSku.id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载活动数据失败');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleMoveCouponPriority = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= pricingRules.couponPriorityOrder.length) return;
    const copy = [...pricingRules.couponPriorityOrder];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setPricingRules({ ...pricingRules, couponPriorityOrder: copy });
  };

  const handleSavePricingRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    try {
      const updated = await adminFetch<PricingRuleSettings>('/api/admin/promotions/pricing-rules', {
        method: 'PUT',
        body: JSON.stringify(pricingRules)
      });
      setPricingRules(updated);
      setSuccessMsg('全局核价规则与优先级已保存，管理后台商品到手价与小程序下单实时生效');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存核价规则失败');
    }
  };

  const handleToggleSimCoupon = (couponId: number) => {
    setSimSelectedCouponIds((prev) =>
      prev.includes(couponId) ? prev.filter((id) => id !== couponId) : [...prev, couponId]
    );
  };

  const handleRunSimulation = async () => {
    setError('');
    try {
      const rulesOverride = {
        itemVsMemberMode: pricingRules.itemVsMemberMode,
        couponStackPolicy: pricingRules.couponStackPolicy,
        discountOrderMode: pricingRules.discountOrderMode,
        couponPriorityOrder: pricingRules.couponPriorityOrder,
        minPayRatioBps: pricingRules.minPayRatioBps
      };

      if (simMode === 'real') {
        if (!simSkuId) {
          throw new Error('请先选择一个现有商品规格');
        }
        const qty = Number(simQuantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
          throw new Error('购买件数必须为 1 ~ 999 的整数');
        }
        const res = await adminFetch<PricingSimulationResult>('/api/admin/promotions/simulate', {
          method: 'POST',
          body: JSON.stringify({
            skuId: simSkuId,
            quantity: qty,
            memberLevelId: simMemberLevelId ? Number(simMemberLevelId) : null,
            selectedCouponTemplateIds: simSelectedCouponIds,
            isNewCustomer: simIsNewCustomer,
            rulesOverride
          })
        });
        setSimResult(res);
        return;
      }

      const origCents = Math.round(Number(simOriginalYuan) * 100);
      const costCents =
        simCostYuan.trim() !== '' ? Math.round(Number(simCostYuan) * 100) : null;
      const actBps = Math.round(Number(simActivityFold) * 1000);
      const memBps = Math.round(Number(simMemberFold) * 1000);
      const cpnCents = Math.round(Number(simCouponYuan || '0') * 100);
      if (!Number.isFinite(origCents) || origCents <= 0) {
        throw new Error('请输入有效的模拟原价');
      }
      if (costCents !== null && (!Number.isFinite(costCents) || costCents < 0)) {
        throw new Error('模拟成本价必须为非负有效数字');
      }
      const res = await adminFetch<PricingSimulationResult>('/api/admin/promotions/simulate', {
        method: 'POST',
        body: JSON.stringify({
          originalPriceCents: origCents,
          costPriceCents: costCents,
          activityDiscountBps: actBps,
          memberDiscountBps: memBps,
          couponAmountOffCents: cpnCents,
          rulesOverride
        })
      });
      setSimResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '公式试算失败');
    }
  };

  const resetCouponForm = () => {
    setEditingCouponId(null);
    setCouponTitle('');
    setCouponKind('NEW_CUSTOMER');
    setCouponDiscountType('AMOUNT_OFF');
    setCouponHasThreshold(false);
    setMinOrderYuan('0.00');
    setDiscountAmountYuan('5.00');
    setCouponDiscountFold('9.0');
    setMaxDiscountYuan('');
    setCouponScopeMode('ALL');
    setCouponProductIds([]);
    setCouponProductSearch('');
    setTotalStock('200');
    setPerUserLimit('1');
    setReceiveStartAt(defaultLocalDatetime(0));
    setReceiveEndAt(defaultLocalDatetime(30));
    setValidType('DAYS_AFTER_CLAIM');
    setValidDays('7');
    setValidStartAt(defaultLocalDatetime(0));
    setValidEndAt(defaultLocalDatetime(30));
  };

  const selectCouponForEdit = (c: CouponTemplate) => {
    setError('');
    setSuccessMsg('');
    setEditingCouponId(c.id);
    setCouponTitle(c.title);
    setCouponKind(c.couponKind);
    setCouponDiscountType(c.discountType);
    setCouponHasThreshold(c.minOrderCents > 0);
    setMinOrderYuan(formatYuan(c.minOrderCents));
    setDiscountAmountYuan(
      c.discountAmountCents !== null ? formatYuan(c.discountAmountCents) : '5.00'
    );
    setCouponDiscountFold(
      c.discountBps !== null ? (c.discountBps / 1000).toFixed(1) : '9.0'
    );
    setMaxDiscountYuan(c.maxDiscountCents !== null ? formatYuan(c.maxDiscountCents) : '');
    const scoped = c.applicableProductIds ?? [];
    setCouponScopeMode(scoped.length > 0 ? 'SELECTED' : 'ALL');
    setCouponProductIds(scoped);
    setTotalStock(String(c.totalStock));
    setPerUserLimit(String(c.perUserLimit));
    setReceiveStartAt(isoToLocalDatetime(c.receiveStartAt, 0));
    setReceiveEndAt(isoToLocalDatetime(c.receiveEndAt, 30));
    setValidType(c.validType);
    setValidDays(String(c.validDays ?? 7));
    setValidStartAt(isoToLocalDatetime(c.validStartAt, 0));
    setValidEndAt(isoToLocalDatetime(c.validEndAt, 30));
  };

  const handleToggleCouponProduct = (productId: number) => {
    setCouponProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    try {
      const minOrderCents = couponHasThreshold ? Math.round(Number(minOrderYuan) * 100) : 0;
      const stockNum = Number(totalStock);
      const limitNum = Number(perUserLimit);
      if (couponHasThreshold && (!Number.isFinite(minOrderCents) || minOrderCents <= 0)) {
        throw new Error('选择满指定金额可用时，消费门槛必须大于 0');
      }
      if (!Number.isInteger(stockNum) || stockNum < -1) {
        throw new Error('发放总量需为整数（-1 代表不限量）');
      }
      if (!Number.isInteger(limitNum) || limitNum < 1) {
        throw new Error('每人限领张数至少为 1');
      }
      if (couponScopeMode === 'SELECTED' && couponProductIds.length === 0) {
        throw new Error('已选择「仅限指定商品可用」，请至少勾选一款商品');
      }

      const discountAmountCents =
        couponDiscountType === 'AMOUNT_OFF' ? Math.round(Number(discountAmountYuan) * 100) : null;
      const discountBps =
        couponDiscountType === 'PERCENT_OFF' ? Math.round(Number(couponDiscountFold) * 1000) : null;
      const maxDiscountCents =
        couponDiscountType === 'PERCENT_OFF' && maxDiscountYuan.trim()
          ? Math.round(Number(maxDiscountYuan) * 100)
          : null;

      const existingCoupon = editingCouponId
        ? coupons.find((c) => c.id === editingCouponId)
        : undefined;

      const payload = {
        title: couponTitle.trim(),
        couponKind,
        discountType: couponDiscountType,
        minOrderCents,
        discountAmountCents,
        discountBps,
        maxDiscountCents,
        applicableProductIds: couponScopeMode === 'SELECTED' ? couponProductIds : [],
        totalStock: stockNum,
        perUserLimit: limitNum,
        receiveStartAt: toIsoStrict(receiveStartAt, '领券开始时间'),
        receiveEndAt: toIsoStrict(receiveEndAt, '领券截止时间'),
        validType,
        validStartAt: validType === 'FIXED_RANGE' ? toIsoStrict(validStartAt, '用券开始时间') : null,
        validEndAt: validType === 'FIXED_RANGE' ? toIsoStrict(validEndAt, '用券截止时间') : null,
        validDays: validType === 'DAYS_AFTER_CLAIM' ? Number(validDays) : null,
        isActive: existingCoupon ? existingCoupon.isActive : true
      };

      if (editingCouponId !== null) {
        await adminFetch(`/api/admin/coupons/${editingCouponId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        setSuccessMsg('优惠券活动修改已保存');
      } else {
        await adminFetch('/api/admin/coupons', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        setSuccessMsg('优惠券活动已发布');
      }

      resetCouponForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存优惠券失败');
    }
  };

  const handleToggleCoupon = async (c: CouponTemplate) => {
    setError('');
    try {
      await adminFetch(`/api/admin/coupons/${c.id}/toggle`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !c.isActive })
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleDeleteCoupon = async (c: CouponTemplate) => {
    if (!window.confirm(`确认删除优惠券「${c.title}」吗？删除后不可恢复。`)) return;
    setError('');
    setSuccessMsg('');
    try {
      await adminFetch(`/api/admin/coupons/${c.id}`, { method: 'DELETE' });
      if (editingCouponId === c.id) {
        resetCouponForm();
      }
      setSuccessMsg(`优惠券「${c.title}」已删除`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除优惠券失败');
    }
  };

  const resetActivityForm = () => {
    setEditingActivityId(null);
    setActTitle('');
    setActStartAt(defaultLocalDatetime(0));
    setActEndAt(defaultLocalDatetime(7));
    setStackWithMemberPrice(false);
    setActSkuId('');
    setActDiscountType('PERCENT_OFF');
    setActDiscountFold('8.5');
    setActFixedYuan('59.00');
  };

  const selectActivityForEdit = (a: DiscountActivity) => {
    setError('');
    setSuccessMsg('');
    setEditingActivityId(a.id);
    setActTitle(a.title);
    setActStartAt(isoToLocalDatetime(a.startAt, 0));
    setActEndAt(isoToLocalDatetime(a.endAt, 7));
    setStackWithMemberPrice(a.stackWithMemberPrice);
    const firstItem = a.items[0];
    if (firstItem) {
      setActProductId(firstItem.productId);
      setActSkuId(firstItem.skuId ? String(firstItem.skuId) : '');
      setActDiscountType(firstItem.discountType);
      setActDiscountFold(
        firstItem.discountBps !== null ? (firstItem.discountBps / 1000).toFixed(1) : '8.5'
      );
      setActFixedYuan(
        firstItem.discountPriceCents !== null ? formatYuan(firstItem.discountPriceCents) : '59.00'
      );
    }
  };

  const handleSaveActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    try {
      if (!actProductId) throw new Error('请选择参与活动的商品');
      const discountBps =
        actDiscountType === 'PERCENT_OFF' ? Math.round(Number(actDiscountFold) * 1000) : null;
      const discountPriceCents =
        actDiscountType === 'FIXED_PRICE' ? Math.round(Number(actFixedYuan) * 100) : null;

      const existingAct = editingActivityId
        ? activities.find((a) => a.id === editingActivityId)
        : undefined;

      const payload = {
        title: actTitle.trim(),
        startAt: toIsoStrict(actStartAt, '活动开始时间'),
        endAt: toIsoStrict(actEndAt, '活动截止时间'),
        stackWithMemberPrice,
        isActive: existingAct ? existingAct.isActive : true,
        items: [
          {
            productId: actProductId,
            skuId: actSkuId ? Number(actSkuId) : null,
            discountType: actDiscountType,
            discountPriceCents,
            discountBps
          }
        ]
      };

      if (editingActivityId !== null) {
        await adminFetch(`/api/admin/discount-activities/${editingActivityId}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        setSuccessMsg('单品折扣活动修改已保存');
      } else {
        await adminFetch('/api/admin/discount-activities', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        setSuccessMsg('单品折扣活动已发布');
      }
      resetActivityForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存单品折扣活动失败');
    }
  };

  const handleToggleActivity = async (a: DiscountActivity) => {
    setError('');
    try {
      await adminFetch(`/api/admin/discount-activities/${a.id}/toggle`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !a.isActive })
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换活动状态失败');
    }
  };

  const handleDeleteActivity = async (a: DiscountActivity) => {
    if (!window.confirm(`确认删除单品折扣活动「${a.title}」吗？`)) return;
    setError('');
    try {
      await adminFetch(`/api/admin/discount-activities/${a.id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除活动失败');
    }
  };

  const selectedActivityProduct = products.find((p) => p.id === actProductId);

  return (
    <div className="admin-page">
      <div className="admin-header flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="admin-h1">营销活动与核价策略中心</h1>
          <p className="admin-subtitle">
            统一管理优惠券、新客专享券、单品限时折扣及全店算价优先级；会员等级、客户台账与人工调级已独立迁移至「会员管理」模块
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: 'rules', label: '核价优先级与算式规则' },
              { key: 'coupons', label: '优惠券 / 新客券' },
              { key: 'activities', label: '单品折扣活动' }
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setSubTab(t.key);
                setSuccessMsg('');
              }}
              className={`rounded-full h-10 px-5 text-sm font-bold cursor-pointer transition ${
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
        <div className="rounded-[24px] bg-rose-500/10 p-4 text-sm font-medium text-rose-600">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-[24px] bg-emerald-500/10 p-4 text-sm font-medium text-emerald-700">
          {successMsg}
        </div>
      )}

      {subTab === 'rules' && (
        <div className="space-y-6">
          <form onSubmit={handleSavePricingRules} className="admin-card space-y-5">
            <h2 className="admin-h2">全店优惠优先级与计算顺序定义</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="admin-label">
                  1. 商品层优先级（单品折扣 vs 会员价）
                </div>
                <select
                  value={pricingRules.itemVsMemberMode}
                  onChange={(e) =>
                    setPricingRules({
                      ...pricingRules,
                      itemVsMemberMode: e.target.value as PricingRuleSettings['itemVsMemberMode']
                    })
                  }
                  className="admin-input w-full h-12"
                >
                  <option value="LOWEST_ONLY">互斥自动取最优惠价（推荐，不叠算除非活动单独勾选）</option>
                  <option value="ACTIVITY_FIRST">单品折扣第一优先（有单品活动时忽略会员价）</option>
                  <option value="MEMBER_FIRST">会员价第一优先（有效会员优先走会员价）</option>
                  <option value="STACK_ACTIVITY_FIRST">折上叠加：先算单品折扣，再乘会员折扣</option>
                  <option value="STACK_MEMBER_FIRST">折上叠加：先算会员价，再乘单品折扣</option>
                </select>
              </div>

              <div>
                <div className="admin-label">
                  2. 跨层叠加控制（活动/会员价 vs 优惠券）
                </div>
                <select
                  value={pricingRules.couponStackPolicy}
                  onChange={(e) =>
                    setPricingRules({
                      ...pricingRules,
                      couponStackPolicy: e.target.value as PricingRuleSettings['couponStackPolicy']
                    })
                  }
                  className="admin-input w-full h-12"
                >
                  <option value="ALLOW_WITH_DISCOUNTS">允许在单品折扣/会员价基础上再用 1 张券</option>
                  <option value="EXCLUDE_ACTIVITY_ITEMS">已享单品折扣的商品禁止再用优惠券（防亏本）</option>
                  <option value="EXCLUSIVE_BEST">促销价与优惠券二选一互斥（自动取最优惠）</option>
                </select>
              </div>

              <div>
                <div className="admin-label">
                  3. 百分比折扣 vs 立减/新客券金额顺序（核心算式）
                </div>
                <select
                  value={pricingRules.discountOrderMode}
                  onChange={(e) =>
                    setPricingRules({
                      ...pricingRules,
                      discountOrderMode: e.target.value as PricingRuleSettings['discountOrderMode']
                    })
                  }
                  className="admin-input w-full h-12"
                >
                  <option value="PERCENT_THEN_AMOUNT">
                    先算折扣百分比，再减新客/立减券金额（例：¥100×0.8-20 = ¥60）
                  </option>
                  <option value="AMOUNT_THEN_PERCENT">
                    先减新客/立减券金额，再算折扣百分比（例：(¥100-20)×0.8 = ¥64）
                  </option>
                </select>
              </div>

              <div>
                <div className="admin-label">
                  4. 全店商品最低折后底线保护（%原价，0=仅保底¥0.01）
                </div>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={Math.round(pricingRules.minPayRatioBps / 100)}
                  onChange={(e) => {
                    const pct = Math.max(0, Math.min(99, Number(e.target.value) || 0));
                    setPricingRules({ ...pricingRules, minPayRatioBps: pct * 100 });
                  }}
                  placeholder="例如 50 表示最终成交商品价最低不低于原价 50%"
                  className="admin-input w-full h-12 tabular-nums"
                />
              </div>
            </div>

            <div>
              <div className="admin-label">
                5. 优惠券推荐与计算权重顺序（首位即为第一优先券，单笔限用 1 张）
              </div>
              <div className="flex flex-wrap gap-3">
                {pricingRules.couponPriorityOrder.map((kind, idx) => (
                  <div
                    key={kind}
                    className="rounded-2xl bg-slate-100 px-4 py-2 text-sm font-medium text-slate-800 flex items-center gap-2.5"
                  >
                    <span className="rounded-full bg-slate-900 text-white w-6 h-6 inline-flex items-center justify-center text-xs font-bold tabular-nums">
                      {idx + 1}
                    </span>
                    <span>{COUPON_PRIORITY_LABEL[kind] ?? kind}</span>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => handleMoveCouponPriority(idx, -1)}
                        className="text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                      >
                        ↑
                      </button>
                    )}
                    {idx < pricingRules.couponPriorityOrder.length - 1 && (
                      <button
                        type="button"
                        onClick={() => handleMoveCouponPriority(idx, 1)}
                        className="text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                      >
                        ↓
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button type="submit" className="admin-btn-primary">
                保存全局核价规则
              </button>
            </div>
          </form>

          <div className="admin-card space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="admin-h2">核价公式实时沙盘模拟器（保存前即可验证结果与亏本风险）</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  支持直接选用现有商品与多张优惠券试算真实到手价，自动核算成本与毛利
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSimMode('real');
                    setSimResult(null);
                  }}
                  className={`rounded-full h-9 px-4 text-xs font-bold cursor-pointer transition ${
                    simMode === 'real'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-300 text-slate-700 bg-white'
                  }`}
                >
                  选现有商品 + 多券试算
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimMode('manual');
                    setSimResult(null);
                  }}
                  className={`rounded-full h-9 px-4 text-xs font-bold cursor-pointer transition ${
                    simMode === 'manual'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-300 text-slate-700 bg-white'
                  }`}
                >
                  手动数值快速试算
                </button>
              </div>
            </div>

            {simMode === 'real' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                  <div className="md:col-span-2">
                    <div className="admin-label">选择测试商品与 SKU 规格</div>
                    <SkuPicker
                      products={products}
                      selectedSkuId={simSkuId}
                      showCost
                      onChange={setSimSkuId}
                    />
                  </div>
                  <div>
                    <div className="admin-label">购买件数</div>
                    <input
                      type="number"
                      min="1"
                      max="999"
                      value={simQuantity}
                      onChange={(e) => setSimQuantity(e.target.value)}
                      className="admin-input w-full h-12 tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="admin-label">模拟买家身份</div>
                    <select
                      value={simMemberLevelId}
                      onChange={(e) => setSimMemberLevelId(e.target.value)}
                      className="admin-input w-full h-12"
                    >
                      <option value="">普通非会员</option>
                      {levels.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({formatDiscountLabel(l.discountBps)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="admin-label mb-0">
                      勾选要叠加测试的优惠券（可多选，共选 {simSelectedCouponIds.length} 张，按上方优先级规则竞价）
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={simIsNewCustomer}
                          onChange={(e) => setSimIsNewCustomer(e.target.checked)}
                        />
                        模拟新客首单资格
                      </label>
                      {coupons.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSimSelectedCouponIds(
                              simSelectedCouponIds.length === coupons.length
                                ? []
                                : coupons.map((c) => c.id)
                            )
                          }
                          className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {simSelectedCouponIds.length === coupons.length ? '清空所选券' : '全选所有券'}
                        </button>
                      )}
                    </div>
                  </div>
                  {coupons.length === 0 ? (
                    <div className="text-sm text-slate-500">
                      暂无已创建的优惠券，可先在「优惠券 / 新客券」标签页创建
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {coupons.map((c) => {
                        const checked = simSelectedCouponIds.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            className={`rounded-2xl border px-3.5 py-2 text-sm cursor-pointer inline-flex items-center gap-2 transition ${
                              checked
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-dashed border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleSimCoupon(c.id)}
                              className="sr-only"
                            />
                            <span className="font-bold">{c.title}</span>
                            <span className={checked ? 'text-slate-300 text-xs' : 'text-slate-500 text-xs'}>
                              {c.couponKind === 'NEW_CUSTOMER' ? '新客券' : '通用券'} ·{' '}
                              {c.discountType === 'AMOUNT_OFF'
                                ? `满¥${formatYuan(c.minOrderCents)}减¥${formatYuan(c.discountAmountCents ?? 0)}`
                                : `满¥${formatYuan(c.minOrderCents)}打${((c.discountBps ?? 10000) / 1000).toFixed(1)}折`}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleRunSimulation}
                    className="admin-btn-primary"
                  >
                    实时预览真实核价结果
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
                <div>
                  <div className="admin-label">模拟商品原价(元)</div>
                  <input
                    type="number"
                    step="0.01"
                    value={simOriginalYuan}
                    onChange={(e) => setSimOriginalYuan(e.target.value)}
                    className="admin-input w-full tabular-nums"
                  />
                </div>
                <div>
                  <div className="admin-label">模拟成本价(元, 可空)</div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={simCostYuan}
                    onChange={(e) => setSimCostYuan(e.target.value)}
                    className="admin-input w-full tabular-nums"
                  />
                </div>
                <div>
                  <div className="admin-label">单品折扣(折, 10=无)</div>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="10"
                    value={simActivityFold}
                    onChange={(e) => setSimActivityFold(e.target.value)}
                    className="admin-input w-full tabular-nums"
                  />
                </div>
                <div>
                  <div className="admin-label">会员折扣(折, 10=无)</div>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="10"
                    value={simMemberFold}
                    onChange={(e) => setSimMemberFold(e.target.value)}
                    className="admin-input w-full tabular-nums"
                  />
                </div>
                <div>
                  <div className="admin-label">新客/立减券(元)</div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={simCouponYuan}
                    onChange={(e) => setSimCouponYuan(e.target.value)}
                    className="admin-input w-full tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRunSimulation}
                  className="admin-btn-primary"
                >
                  实时预览算价
                </button>
              </div>
            )}

            {simResult && (
              <div className="space-y-3">
                <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-4 text-sm space-y-1.5 tabular-nums">
                  {simResult.skuSummary && (
                    <div className="text-xs font-bold text-slate-500">
                      试算商品：{simResult.skuSummary.productTitle} ({simResult.skuSummary.specName}) ×{' '}
                      {simResult.skuSummary.quantity} 件
                      {simResult.skuSummary.appliedPriceLabel
                        ? ` · 命中优惠：${simResult.skuSummary.appliedPriceLabel}`
                        : ' · 按原价基准'}
                    </div>
                  )}
                  <div className="text-base font-bold text-slate-900">
                    最终买家实付商品价：¥{formatYuan(simResult.finalPayableCents)}
                    <span className="ml-2 text-sm text-slate-500 font-normal">
                      （商品原价 ¥{formatYuan(simResult.originalItemsAmountCents)}）
                    </span>
                  </div>
                  <div className="text-slate-600">
                    活动折扣减免：-¥{formatYuan(simResult.activityDiscountCents)} · 会员减免：-¥
                    {formatYuan(simResult.memberDiscountCents)} · 优惠券抵扣：-¥
                    {formatYuan(simResult.couponDiscountCents)}
                    {simResult.selectedCouponTitle
                      ? `（已选中：${simResult.selectedCouponTitle}）`
                      : '（当前无生效优惠券）'}
                  </div>
                </div>

                {simResult.totalCostCents === null ? (
                  <div className="rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
                    当前规格尚未录入成本价，如需核算多重优惠是否亏本，请在「商品管理」中补充 SKU 成本价。
                  </div>
                ) : simResult.isLoss ? (
                  <div className="rounded-2xl bg-rose-500/10 border border-dashed border-rose-300 px-4 py-3 text-sm font-bold text-rose-700 tabular-nums">
                    亏本风险预警：本单总成本 ¥{formatYuan(simResult.totalCostCents)}，多重优惠后买家实付仅 ¥
                    {formatYuan(simResult.finalPayableCents)}，单单预计亏损 -¥
                    {formatYuan(Math.abs(simResult.grossProfitCents ?? 0))}！建议提高「最低折后底线保护」或调整叠加策略。
                  </div>
                ) : (
                  <div className="rounded-2xl bg-emerald-500/10 border border-dashed border-emerald-300 px-4 py-3 text-sm font-bold text-emerald-700 tabular-nums">
                    利润测算安全：本单总成本 ¥{formatYuan(simResult.totalCostCents)}，买家实付 ¥
                    {formatYuan(simResult.finalPayableCents)}，预计毛利 +¥
                    {formatYuan(simResult.grossProfitCents ?? 0)}
                  </div>
                )}

                {simResult.couponEvaluations.length > 0 && (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-4 space-y-2">
                    <div className="text-xs font-bold text-slate-500">
                      所选优惠券按优先级逐张核价明细（同笔限用 1 张）
                    </div>
                    <div className="space-y-1.5">
                      {simResult.couponEvaluations.map((ev) => (
                        <div
                          key={ev.templateId}
                          className="flex flex-wrap justify-between items-center gap-2 text-sm tabular-nums"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`admin-badge ${
                                ev.chosen
                                  ? 'bg-emerald-500/10 text-emerald-700'
                                  : ev.applied
                                    ? 'bg-amber-500/10 text-amber-700'
                                    : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {ev.chosen ? '优先命中' : ev.applied ? '备选未用' : '不可用'}
                            </span>
                            <span className="font-bold text-slate-900">{ev.title}</span>
                          </div>
                          <div className="text-slate-600">
                            {ev.applied
                              ? `可抵扣 -¥${formatYuan(ev.discountCents)}（折后实付 ¥${formatYuan(ev.finalPayableCents)}）· `
                              : ''}
                            {ev.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'coupons' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveCoupon} className="admin-card space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="admin-h2">
                  {editingCouponId !== null
                    ? `编辑优惠券 #${editingCouponId}`
                    : '创建优惠券 / 新客直减券'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  新客券默认无门槛直减，可自由设置满减门槛并指定适用的商品范围
                </p>
              </div>
              {editingCouponId !== null && (
                <button
                  type="button"
                  onClick={resetCouponForm}
                  className="admin-btn-secondary h-9"
                >
                  取消编辑（切回新建）
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <div className="admin-label">券名称（必填）</div>
                <input
                  value={couponTitle}
                  onChange={(e) => setCouponTitle(e.target.value)}
                  placeholder="如：新客首单直减5元"
                  className="admin-input w-full h-12"
                  required
                />
              </div>
              <div>
                <div className="admin-label">领券人群类型</div>
                <select
                  value={couponKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as 'GENERAL' | 'NEW_CUSTOMER';
                    setCouponKind(nextKind);
                    if (editingCouponId === null) {
                      if (nextKind === 'NEW_CUSTOMER') {
                        setCouponHasThreshold(false);
                        setMinOrderYuan('0.00');
                      } else {
                        setCouponHasThreshold(true);
                        setMinOrderYuan('50.00');
                      }
                    }
                  }}
                  className="admin-input w-full h-12"
                >
                  <option value="NEW_CUSTOMER">新客专享券（限首单）</option>
                  <option value="GENERAL">全员通用券</option>
                </select>
              </div>
              <div>
                <div className="admin-label">优惠方式</div>
                <select
                  value={couponDiscountType}
                  onChange={(e) => setCouponDiscountType(e.target.value as 'AMOUNT_OFF' | 'PERCENT_OFF')}
                  className="admin-input w-full h-12"
                >
                  <option value="AMOUNT_OFF">直减 / 满减金额（元）</option>
                  <option value="PERCENT_OFF">百分比折扣券（几折）</option>
                </select>
              </div>
              <div>
                <div className="admin-label">使用门槛规则</div>
                <select
                  value={couponHasThreshold ? 'THRESHOLD' : 'NO_THRESHOLD'}
                  onChange={(e) => {
                    const has = e.target.value === 'THRESHOLD';
                    setCouponHasThreshold(has);
                    setMinOrderYuan(has ? (Number(minOrderYuan) > 0 ? minOrderYuan : '50.00') : '0.00');
                  }}
                  className="admin-input w-full h-12"
                >
                  <option value="NO_THRESHOLD">无门槛直接可用</option>
                  <option value="THRESHOLD">消费满指定金额可用</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              {couponHasThreshold && (
                <div>
                  <div className="admin-label">消费满多少可用（元）</div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={minOrderYuan}
                    onChange={(e) => setMinOrderYuan(e.target.value)}
                    placeholder="如 50.00"
                    className="admin-input w-full h-12 tabular-nums"
                    required
                  />
                </div>
              )}

              {couponDiscountType === 'AMOUNT_OFF' ? (
                <div>
                  <div className="admin-label">
                    {couponHasThreshold ? '立减金额（元）' : '无门槛直减金额（元）'}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={discountAmountYuan}
                    onChange={(e) => setDiscountAmountYuan(e.target.value)}
                    placeholder="如 5.00 或 10.00"
                    className="admin-input w-full h-12 tabular-nums"
                    required
                  />
                </div>
              ) : (
                <>
                  <div>
                    <div className="admin-label">折扣比例（如 9.0 = 9折）</div>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="9.9"
                      value={couponDiscountFold}
                      onChange={(e) => setCouponDiscountFold(e.target.value)}
                      placeholder="如 9.0 表示 9折"
                      className="admin-input w-full h-12 tabular-nums"
                      required
                    />
                  </div>
                  <div>
                    <div className="admin-label">最高封顶抵扣（元，留空=不封顶）</div>
                    <input
                      type="number"
                      step="0.01"
                      value={maxDiscountYuan}
                      onChange={(e) => setMaxDiscountYuan(e.target.value)}
                      placeholder="留空不封顶"
                      className="admin-input w-full h-12 tabular-nums"
                    />
                  </div>
                </>
              )}

              <div>
                <div className="admin-label">总发放张数（-1 = 不限量）</div>
                <input
                  type="number"
                  value={totalStock}
                  onChange={(e) => setTotalStock(e.target.value)}
                  placeholder="如 200"
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
              <div>
                <div className="admin-label">每人限领张数</div>
                <input
                  type="number"
                  min="1"
                  value={perUserLimit}
                  onChange={(e) => setPerUserLimit(e.target.value)}
                  placeholder="如 1"
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-700">适用商品范围</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    限制本券只能用于勾选的商品（非指定商品不参与凑门槛与抵扣）
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCouponScopeMode('ALL')}
                    className={`rounded-full h-9 px-4 text-xs font-bold cursor-pointer transition ${
                      couponScopeMode === 'ALL'
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    全店商品通用
                  </button>
                  <button
                    type="button"
                    onClick={() => setCouponScopeMode('SELECTED')}
                    className={`rounded-full h-9 px-4 text-xs font-bold cursor-pointer transition ${
                      couponScopeMode === 'SELECTED'
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    仅限指定商品（已选 {couponProductIds.length}）
                  </button>
                </div>
              </div>

              {couponScopeMode === 'SELECTED' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={couponProductSearch}
                      onChange={(e) => setCouponProductSearch(e.target.value)}
                      placeholder="按商品名称搜索..."
                      className="admin-input flex-1 min-w-[200px] h-10 bg-white border border-slate-200"
                    />
                    {products.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setCouponProductIds(products.map((p) => p.id))}
                          className="admin-btn-secondary h-9 px-3.5 text-xs"
                        >
                          全选商品
                        </button>
                        <button
                          type="button"
                          onClick={() => setCouponProductIds([])}
                          className="admin-btn-secondary h-9 px-3.5 text-xs"
                        >
                          清空
                        </button>
                      </>
                    )}
                  </div>
                  {products.length === 0 ? (
                    <div className="text-sm text-slate-500">暂无可选商品</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                      {products
                        .filter(
                          (p) =>
                            !couponProductSearch.trim() ||
                            p.title.toLowerCase().includes(couponProductSearch.trim().toLowerCase())
                        )
                        .map((p) => {
                          const checked = couponProductIds.includes(p.id);
                          const minPrice =
                            p.skus.length > 0 ? Math.min(...p.skus.map((s) => s.priceCents)) : 0;
                          return (
                            <label
                              key={p.id}
                              className={`rounded-2xl border p-2.5 flex items-center gap-2.5 cursor-pointer transition ${
                                checked
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleCouponProduct(p.id)}
                                className="sr-only"
                              />
                              <img
                                src={p.coverUrl}
                                alt={p.title}
                                className="w-10 h-10 rounded-xl object-cover bg-slate-100 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold truncate">{p.title}</div>
                                <div
                                  className={`text-xs truncate tabular-nums ${
                                    checked ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  售价 ¥{formatYuan(minPrice)} 起
                                </div>
                              </div>
                            </label>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <div className="admin-label">领券开始时间</div>
                <input
                  type="datetime-local"
                  value={receiveStartAt}
                  onChange={(e) => setReceiveStartAt(e.target.value)}
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
              <div>
                <div className="admin-label">领券截止时间</div>
                <input
                  type="datetime-local"
                  value={receiveEndAt}
                  onChange={(e) => setReceiveEndAt(e.target.value)}
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
              <div>
                <div className="admin-label">用券有效期模式</div>
                <select
                  value={validType}
                  onChange={(e) => setValidType(e.target.value as 'DAYS_AFTER_CLAIM' | 'FIXED_RANGE')}
                  className="admin-input w-full h-12"
                >
                  <option value="DAYS_AFTER_CLAIM">领取后 N 天有效</option>
                  <option value="FIXED_RANGE">固定起止日期</option>
                </select>
              </div>
              {validType === 'DAYS_AFTER_CLAIM' ? (
                <div>
                  <div className="admin-label">有效天数</div>
                  <input
                    type="number"
                    min="1"
                    value={validDays}
                    onChange={(e) => setValidDays(e.target.value)}
                    className="admin-input w-full h-12 tabular-nums"
                    required
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="admin-label">用券开始</div>
                    <input
                      type="datetime-local"
                      value={validStartAt}
                      onChange={(e) => setValidStartAt(e.target.value)}
                      className="admin-input w-full h-12 px-3 tabular-nums"
                      required
                    />
                  </div>
                  <div>
                    <div className="admin-label">用券截止</div>
                    <input
                      type="datetime-local"
                      value={validEndAt}
                      onChange={(e) => setValidEndAt(e.target.value)}
                      className="admin-input w-full h-12 px-3 tabular-nums"
                      required
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              {editingCouponId !== null && (
                <button type="button" onClick={resetCouponForm} className="admin-btn-secondary">
                  取消
                </button>
              )}
              <button type="submit" className="admin-btn-primary">
                {editingCouponId !== null ? '保存修改' : '发布优惠券活动'}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {coupons.map((c) => {
              const isSelected = editingCouponId === c.id;
              const claimedCount = c._count?.userCoupons ?? c.issuedCount;
              const scopedProducts = (c.applicableProductIds ?? [])
                .map((pid) => products.find((p) => p.id === pid))
                .filter((p): p is PromotionProductOption => Boolean(p));

              return (
                <div
                  key={c.id}
                  onClick={() => selectCouponForEdit(c)}
                  className={`rounded-[24px] border p-5 flex flex-wrap justify-between items-center gap-4 cursor-pointer transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-50 ring-2 ring-slate-900/15'
                      : 'border-dashed border-slate-300 bg-white hover:border-slate-400'
                  }`}
                >
                  <div className="space-y-2 flex-1 min-w-[260px]">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-base font-bold text-slate-900">{c.title}</span>
                      <span className="admin-badge bg-slate-900/10 text-slate-800">
                        {c.couponKind === 'NEW_CUSTOMER' ? '新客首单券' : '通用券'}
                      </span>
                      <span
                        className={`admin-badge ${
                          c.isActive
                            ? 'bg-emerald-500/10 text-emerald-700'
                            : 'bg-rose-500/10 text-rose-700'
                        }`}
                      >
                        {c.isActive ? '进行中' : '已停用'}
                      </span>
                      <span className="admin-badge bg-sky-500/10 text-sky-700">
                        {(c.applicableProductIds?.length ?? 0) > 0
                          ? `限 ${c.applicableProductIds.length} 款指定商品`
                          : '全店通用'}
                      </span>
                      {isSelected && (
                        <span className="admin-badge bg-slate-900 text-white">正在编辑</span>
                      )}
                    </div>
                    <div className="text-sm text-slate-600 tabular-nums">
                      优惠：<strong className="text-slate-900">{formatCouponBenefitText(c)}</strong>
                      {' · '}已领 {c.issuedCount} / {c.totalStock < 0 ? '不限量' : c.totalStock}
                      {' · '}领券窗：{formatDateTimeShort(c.receiveStartAt)} ~{' '}
                      {formatDateTimeShort(c.receiveEndAt)}
                    </div>
                    {scopedProducts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {scopedProducts.map((p) => (
                          <span
                            key={p.id}
                            className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                          >
                            <img
                              src={p.coverUrl}
                              alt={p.title}
                              className="w-4 h-4 rounded object-cover"
                            />
                            <span>{p.title}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div
                    className="flex flex-wrap gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => (isSelected ? resetCouponForm() : selectCouponForEdit(c))}
                      className="admin-btn-secondary"
                    >
                      {isSelected ? '取消编辑' : '编辑'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleCoupon(c)}
                      className="admin-btn-secondary"
                    >
                      {c.isActive ? '停用' : '恢复启用'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCoupon(c)}
                      disabled={claimedCount > 0}
                      title={
                        claimedCount > 0
                          ? `已有 ${claimedCount} 张被用户领取，请改用「停用」`
                          : '删除此优惠券'
                      }
                      className="admin-btn-danger"
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'activities' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveActivity} className="admin-card space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="admin-h2">
                {editingActivityId !== null
                  ? `编辑单品限时折扣活动 #${editingActivityId}`
                  : '创建单品限时折扣活动'}
              </h2>
              {editingActivityId !== null && (
                <button
                  type="button"
                  onClick={resetActivityForm}
                  className="admin-btn-secondary h-9"
                >
                  取消编辑
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <div className="admin-label">活动标题</div>
                <input
                  value={actTitle}
                  onChange={(e) => setActTitle(e.target.value)}
                  placeholder="如：周末直降8.5折"
                  className="admin-input w-full h-12"
                  required
                />
              </div>
              <div>
                <div className="admin-label">活动开始时间</div>
                <input
                  type="datetime-local"
                  value={actStartAt}
                  onChange={(e) => setActStartAt(e.target.value)}
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
              <div>
                <div className="admin-label">活动截止时间</div>
                <input
                  type="datetime-local"
                  value={actEndAt}
                  onChange={(e) => setActEndAt(e.target.value)}
                  className="admin-input w-full h-12 tabular-nums"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
              <ProductPicker
                products={products}
                selectedProductId={actProductId}
                onChange={(nextId) => {
                  setActProductId(nextId);
                  setActSkuId('');
                }}
              />
              <select
                value={actSkuId}
                onChange={(e) => setActSkuId(e.target.value)}
                className="admin-input h-12"
              >
                <option value="">整款商品全部规格</option>
                {(selectedActivityProduct?.skus ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    指定规格：{s.specName} (¥{formatYuan(s.priceCents)})
                  </option>
                ))}
              </select>
              <select
                value={actDiscountType}
                onChange={(e) => setActDiscountType(e.target.value as 'PERCENT_OFF' | 'FIXED_PRICE')}
                className="admin-input h-12"
              >
                <option value="PERCENT_OFF">按折扣率（几折）</option>
                <option value="FIXED_PRICE">指定活动特价（元）</option>
              </select>
              {actDiscountType === 'PERCENT_OFF' ? (
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="9.9"
                  value={actDiscountFold}
                  onChange={(e) => setActDiscountFold(e.target.value)}
                  placeholder="折扣（如 8.5 表示 8.5折）"
                  className="admin-input h-12 tabular-nums"
                  required
                />
              ) : (
                <input
                  type="number"
                  step="0.01"
                  value={actFixedYuan}
                  onChange={(e) => setActFixedYuan(e.target.value)}
                  placeholder="固定活动价（元）"
                  className="admin-input h-12 tabular-nums"
                  required
                />
              )}
            </div>

            <div className="flex flex-wrap justify-between items-center gap-3">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stackWithMemberPrice}
                  onChange={(e) => setStackWithMemberPrice(e.target.checked)}
                />
                允许与会员价折上折叠加（不勾选则自动取更优惠价）
              </label>
              <button type="submit" className="admin-btn-primary">
                {editingActivityId !== null ? '保存修改' : '发布单品活动'}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {activities.map((a) => {
              const isSelected = editingActivityId === a.id;
              return (
                <div
                  key={a.id}
                  onClick={() => selectActivityForEdit(a)}
                  className={`rounded-[24px] border p-5 space-y-2.5 cursor-pointer transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-50 ring-2 ring-slate-900/15'
                      : 'border-dashed border-slate-300 bg-white hover:border-slate-400'
                  }`}
                >
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-base font-bold text-slate-900">{a.title}</span>
                      <span
                        className={`admin-badge ${
                          a.isActive
                            ? 'bg-emerald-500/10 text-emerald-700'
                            : 'bg-rose-500/10 text-rose-700'
                        }`}
                      >
                        {a.isActive ? '进行中' : '已暂停'}
                      </span>
                      {a.stackWithMemberPrice && (
                        <span className="admin-badge bg-amber-500/10 text-amber-700">
                          可叠加会员价
                        </span>
                      )}
                      {isSelected && (
                        <span className="admin-badge bg-slate-900 text-white">正在编辑</span>
                      )}
                    </div>
                    <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          isSelected ? resetActivityForm() : selectActivityForEdit(a)
                        }
                        className="admin-btn-secondary"
                      >
                        {isSelected ? '取消编辑' : '编辑'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActivity(a)}
                        className="admin-btn-secondary"
                      >
                        {a.isActive ? '暂停' : '启用'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteActivity(a)}
                        className="admin-btn-danger"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                  <div className="text-sm text-slate-600 tabular-nums">
                    活动时间：{formatDateTimeShort(a.startAt)} ~ {formatDateTimeShort(a.endAt)}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {a.items.map((item) => (
                      <span
                        key={item.id}
                        className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 tabular-nums inline-flex items-center gap-2"
                      >
                        <img
                          src={item.sku?.specImageUrl || item.product.coverUrl}
                          alt={item.product.title}
                          className="w-6 h-6 rounded-lg object-cover bg-white border border-slate-200 shrink-0"
                        />
                        <span>
                          {item.product.title}
                          {item.sku ? ` (${item.sku.specName})` : ' (全部规格)'}：
                          {item.discountType === 'FIXED_PRICE'
                            ? `特价 ¥${formatYuan(item.discountPriceCents ?? 0)}`
                            : `${((item.discountBps ?? 10000) / 1000).toFixed(1)} 折`}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
