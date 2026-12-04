import { useCallback, useEffect, useState } from 'react';
import { MemberAccountTable } from '../components/members/MemberAccountTable';
import { MemberAdjustModal } from '../components/members/MemberAdjustModal';
import { MemberLevelManager } from '../components/members/MemberLevelManager';
import { MemberSkuPriceSection } from '../components/members/MemberSkuPriceSection';
import { adminFetch } from '../lib/api';
import type {
  MemberAccountFilter,
  MemberAccountListResponse,
  MemberAccountRow,
  MemberLevel,
  PromotionProductOption,
  SkuMemberPriceRecord
} from '../types';

type MemberTab = 'accounts' | 'levels';

const EMPTY_ACCOUNT_RESPONSE: MemberAccountListResponse = {
  summary: {
    totalUsers: 0,
    activeMemberCount: 0,
    nonMemberCount: 0,
    expiredMemberCount: 0
  },
  pagination: { page: 1, pageSize: 20, total: 0 },
  items: []
};

export function MembersPage() {
  const [subTab, setSubTab] = useState<MemberTab>('accounts');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [levels, setLevels] = useState<MemberLevel[]>([]);
  const [skuMemberPrices, setSkuMemberPrices] = useState<SkuMemberPriceRecord[]>([]);
  const [products, setProducts] = useState<PromotionProductOption[]>([]);

  const [accountsData, setAccountsData] = useState<MemberAccountListResponse>(EMPTY_ACCOUNT_RESPONSE);
  const [filter, setFilter] = useState<MemberAccountFilter>('all');
  const [levelIdFilter, setLevelIdFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [recalculating, setRecalculating] = useState(false);

  const [adjustingUser, setAdjustingUser] = useState<MemberAccountRow | null>(null);

  const loadConfigData = useCallback(async () => {
    const [lvlRes, mpRes, prodRes] = await Promise.all([
      adminFetch<MemberLevel[]>('/api/admin/member-levels'),
      adminFetch<SkuMemberPriceRecord[]>('/api/admin/member-prices'),
      adminFetch<PromotionProductOption[]>('/api/admin/members/products')
    ]);
    setLevels(lvlRes);
    setSkuMemberPrices(mpRes);
    setProducts(prodRes);
  }, []);

  const loadAccounts = useCallback(async () => {
    const params = new URLSearchParams({
      filter,
      page: String(page),
      pageSize: '20'
    });
    if (levelIdFilter) params.set('levelId', levelIdFilter);
    if (appliedSearch.trim()) params.set('search', appliedSearch.trim());

    const res = await adminFetch<MemberAccountListResponse>(`/api/admin/members?${params.toString()}`);
    setAccountsData(res);
  }, [filter, levelIdFilter, appliedSearch, page]);

  useEffect(() => {
    setError('');
    Promise.all([loadConfigData(), loadAccounts()]).catch((err) => {
      setError(err instanceof Error ? err.message : '加载会员中心数据失败');
    });
  }, [loadConfigData, loadAccounts]);

  const handleRecalculate = async () => {
    setError('');
    setSuccessMsg('');
    if (!window.confirm('将根据当前已启用的自动晋级规则，对历史上所有存在已成交（COMPLETED）订单的用户执行升级重算（已有更高等级不会被降级），是否继续？')) {
      return;
    }
    setRecalculating(true);
    try {
      const res = await adminFetch<{ scannedCount: number; upgradedCount: number }>(
        '/api/admin/members/recalculate',
        { method: 'POST', body: '{}' }
      );
      setSuccessMsg(`重算完成：共扫描 ${res.scannedCount} 位有成交记录客户，自动晋级 ${res.upgradedCount} 位`);
      await Promise.all([loadConfigData(), loadAccounts()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量重算失败');
    } finally {
      setRecalculating(false);
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-header flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="admin-h1">会员体系与客户账户中心</h1>
          <p className="admin-subtitle">
            未购买及未成交买家严格归为非会员；确认收货交易成功后按规则自动定级，支持人工调级与全流程审计追溯
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab('accounts')}
            className={`rounded-full h-10 px-4 text-sm font-bold cursor-pointer transition ${
              subTab === 'accounts'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-300 text-slate-700'
            }`}
          >
            会员账户台账与调级
          </button>
          <button
            type="button"
            onClick={() => setSubTab('levels')}
            className={`rounded-full h-10 px-4 text-sm font-bold cursor-pointer transition ${
              subTab === 'levels'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-300 text-slate-700'
            }`}
          >
            等级门槛与专属会员价
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-dashed border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-2xl bg-emerald-50 border border-dashed border-emerald-200 px-4 py-3 text-sm font-medium text-emerald-700">
          {successMsg}
        </div>
      )}

      {subTab === 'accounts' && (
        <MemberAccountTable
          data={accountsData}
          levels={levels}
          filter={filter}
          levelIdFilter={levelIdFilter}
          searchInput={searchInput}
          recalculating={recalculating}
          onChangeFilter={(next) => {
            setFilter(next);
            setPage(1);
          }}
          onChangeLevelIdFilter={(next) => {
            setLevelIdFilter(next);
            setPage(1);
          }}
          onChangeSearchInput={setSearchInput}
          onSearchSubmit={(e) => {
            e.preventDefault();
            setAppliedSearch(searchInput);
            setPage(1);
          }}
          onPageChange={setPage}
          onOpenAdjust={(row) => {
            setError('');
            setSuccessMsg('');
            setAdjustingUser(row);
          }}
          onRecalculate={handleRecalculate}
        />
      )}

      {subTab === 'levels' && (
        <div className="space-y-6">
          <MemberLevelManager
            levels={levels}
            onRefresh={async () => {
              await Promise.all([loadConfigData(), loadAccounts()]);
            }}
            onError={setError}
            onSuccess={setSuccessMsg}
          />
          <MemberSkuPriceSection
            products={products}
            levels={levels}
            skuMemberPrices={skuMemberPrices}
            onRefresh={loadConfigData}
            onError={setError}
            onSuccess={setSuccessMsg}
          />
        </div>
      )}

      {adjustingUser && (
        <MemberAdjustModal
          account={adjustingUser}
          levels={levels}
          onClose={() => setAdjustingUser(null)}
          onSaved={async (msg) => {
            setAdjustingUser(null);
            setSuccessMsg(msg);
            await Promise.all([loadConfigData(), loadAccounts()]);
          }}
        />
      )}
    </div>
  );
}
