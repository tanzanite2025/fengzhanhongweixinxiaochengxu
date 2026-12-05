import { useEffect, useState } from 'react';
import { QrCodeBox } from '../components/QrCodeBox';
import { adminFetch } from '../lib/api';
import type { AdminUserRecord } from '../types';

const PERMISSION_LABELS: Record<string, string> = {
  'dashboard:view': '运营看板',
  'products:manage': '商品管理',
  'categories:manage': '分类管理',
  'storefront:manage': '首页装修',
  'shipping:manage': '运费模板',
  'promotions:manage': '活动中心',
  'members:manage': '会员管理',
  'orders:manage': '订单与发货',
  'after_sales:manage': '售后退款',
  'admin_users:manage': '角色权限矩阵'
};

export function AdminUsersPage({ allPermissions }: { allPermissions: string[] }) {
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [selectedPerms, setSelectedPerms] = useState<string[]>(['dashboard:view', 'orders:manage']);

  // WeChat binding modal & reset-password modal state
  const [bindModal, setBindModal] = useState<{
    scene: string;
    expiresAt: string;
    targetAdmin: { id: number; username: string; displayName: string };
  } | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<AdminUserRecord | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');

  const loadUsers = async () => {
    setError('');
    try {
      const list = await adminFetch<AdminUserRecord[]>('/api/admin/users');
      setUsers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载管理员列表失败');
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleToggleUserPerm = async (user: AdminUserRecord, perm: string) => {
    setError('');
    const nextPerms = user.permissions.includes(perm)
      ? user.permissions.filter((p) => p !== perm)
      : [...user.permissions, perm];
    try {
      await adminFetch(`/api/admin/users/${user.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: nextPerms, isActive: user.isActive })
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新权限失败');
    }
  };

  const handleToggleActive = async (user: AdminUserRecord) => {
    setError('');
    try {
      await adminFetch(`/api/admin/users/${user.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: user.permissions, isActive: !user.isActive })
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换状态失败');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    try {
      await adminFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          displayName,
          role: 'OPERATOR',
          permissions: selectedPerms
        })
      });
      setUsername('');
      setPassword('');
      setDisplayName('');
      setSuccessMsg('操作员账号已创建，可立即为其生成微信绑定码');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建管理员失败');
    }
  };

  const handleGenerateBindToken = async (user: AdminUserRecord) => {
    setError('');
    setSuccessMsg('');
    try {
      const res = await adminFetch<{
        scene: string;
        expiresAt: string;
        targetAdmin: { id: number; username: string; displayName: string };
      }>(`/api/admin/users/${user.id}/wechat-bind-token`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setBindModal(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成微信绑定码失败');
    }
  };

  const handleUnbindWechat = async (user: AdminUserRecord) => {
    if (!window.confirm(`确认解除「${user.displayName} (${user.username})」的微信绑定吗？`)) return;
    setError('');
    setSuccessMsg('');
    try {
      await adminFetch(`/api/admin/users/${user.id}/wechat-bind`, { method: 'DELETE' });
      setSuccessMsg(`已解除「${user.displayName}」的微信绑定`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : '解绑微信失败');
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwdUser) return;
    setError('');
    setSuccessMsg('');
    try {
      await adminFetch(`/api/admin/users/${resetPwdUser.id}/reset-password`, {
        method: 'PUT',
        body: JSON.stringify({ newPassword: resetPwdValue })
      });
      setSuccessMsg(`已重置「${resetPwdUser.displayName}」的登录密码，旧登录凭证已失效`);
      setResetPwdUser(null);
      setResetPwdValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '重置密码失败');
    }
  };

  return (
    <div className="admin-page">
      <div className="admin-header">
        <h1 className="admin-h1">角色权限矩阵</h1>
        <p className="admin-subtitle">
          唯一入口权限控制：每个后台账户的网页后台及绑定的微信小程序员工工作台操作完全依据矩阵勾选
        </p>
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

      <form onSubmit={handleCreateUser} className="admin-card space-y-4">
        <div>
          <h2 className="admin-h2">新增操作员账号</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            强密码规则：至少 8 位且必须同时包含字母与数字；建号后可点击下方列表「绑定微信」让员工扫码绑定
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="admin-label">登录账号</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="3~32位字母/数字/下划线"
              className="admin-input w-full h-12"
              required
            />
          </div>
          <div>
            <label className="admin-label">初始密码（字母+数字，至少8位）</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="如 Aa123456"
              className="admin-input w-full h-12"
              required
            />
          </div>
          <div>
            <label className="admin-label">员工显示姓名</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="如 张客服"
              className="admin-input w-full h-12"
              required
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          {allPermissions.map((perm) => (
            <label key={perm} className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedPerms.includes(perm)}
                onChange={() =>
                  setSelectedPerms((prev) =>
                    prev.includes(perm) ? prev.filter((x) => x !== perm) : [...prev, perm]
                  )
                }
              />
              <span>{PERMISSION_LABELS[perm] ?? perm}</span>
            </label>
          ))}
        </div>
        <button type="submit" className="admin-btn-primary">
          创建操作员
        </button>
      </form>

      <div className="admin-card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs font-bold text-slate-500 border-b border-dashed border-slate-200">
              <th className="py-3 pr-4">账号</th>
              <th className="py-3 pr-4">状态</th>
              <th className="py-3 pr-4">微信小程序绑定</th>
              {allPermissions.map((p) => (
                <th key={p} className="py-3 px-2 text-center">
                  {PERMISSION_LABELS[p] ?? p}
                </th>
              ))}
              <th className="py-3 pl-4 text-right">账号安全操作</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-dashed border-slate-100">
                <td className="py-3 pr-4 font-bold text-slate-900 whitespace-nowrap">
                  {u.displayName}{' '}
                  <span className="font-mono text-xs font-normal text-slate-500">({u.username})</span>
                </td>
                <td className="py-3 pr-4 whitespace-nowrap">
                  <button
                    onClick={() => handleToggleActive(u)}
                    className={`admin-badge cursor-pointer ${
                      u.isActive
                        ? 'bg-emerald-500/10 text-emerald-700'
                        : 'bg-rose-500/10 text-rose-700'
                    }`}
                  >
                    {u.isActive ? '启用中' : '已禁用'}
                  </button>
                </td>
                <td className="py-3 pr-4 whitespace-nowrap">
                  {u.boundUserId ? (
                    <div className="flex items-center gap-2">
                      <span className="admin-badge bg-emerald-500/10 text-emerald-700">
                        已绑定 {u.boundWechatNickname || `微信用户#${u.boundUserId}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUnbindWechat(u)}
                        className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                      >
                        解绑
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleGenerateBindToken(u)}
                      className="rounded-full h-8 px-3 border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      绑定微信
                    </button>
                  )}
                </td>
                {allPermissions.map((p) => (
                  <td key={p} className="py-3 px-2 text-center">
                    <input
                      type="checkbox"
                      checked={u.permissions.includes(p)}
                      onChange={() => handleToggleUserPerm(u, p)}
                      className="cursor-pointer"
                    />
                  </td>
                ))}
                <td className="py-3 pl-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      setResetPwdUser(u);
                      setResetPwdValue('');
                    }}
                    className="rounded-full h-8 px-3 border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    重置密码
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {bindModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md rounded-[32px] bg-white p-8 shadow-2xl space-y-4">
            <h2 className="admin-h2">
              绑定微信小程序 · {bindModal.targetAdmin.displayName} ({bindModal.targetAdmin.username})
            </h2>
            <QrCodeBox
              value={bindModal.scene}
              hint="请员工用本人微信打开小程序 → 我的 → 员工工作台 → 扫码或输入口令绑定（5分钟内有效）"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  setBindModal(null);
                  await loadUsers();
                }}
                className="admin-btn-primary"
              >
                完成并刷新状态
              </button>
            </div>
          </div>
        </div>
      )}

      {resetPwdUser && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleResetPasswordSubmit}
            className="w-full max-w-md rounded-[32px] bg-white p-8 shadow-2xl space-y-4"
          >
            <h2 className="admin-h2">
              重置密码 · {resetPwdUser.displayName} ({resetPwdUser.username})
            </h2>
            <div>
              <label className="admin-label">新密码（8~64位，必须含字母和数字）</label>
              <input
                type="password"
                value={resetPwdValue}
                onChange={(e) => setResetPwdValue(e.target.value)}
                placeholder="如 NewPass@2026"
                className="admin-input w-full h-12"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetPwdUser(null)}
                className="admin-btn-secondary"
              >
                取消
              </button>
              <button type="submit" className="admin-btn-primary">
                确认重置密码
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
