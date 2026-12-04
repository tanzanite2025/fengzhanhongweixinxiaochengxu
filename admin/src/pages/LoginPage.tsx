import { useEffect, useState } from 'react';
import { QrCodeBox } from '../components/QrCodeBox';
import { adminFetch, setAdminToken } from '../lib/api';

interface LoginPageProps {
  notice?: string;
  onSuccess: () => void;
}

export function LoginPage({ notice, onSuccess }: LoginPageProps) {
  const [loginMode, setLoginMode] = useState<'password' | 'qr'>('password');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // QR login state
  const [qrScene, setQrScene] = useState('');
  const [qrStatus, setQrStatus] = useState<'LOADING' | 'PENDING' | 'CONFIRMED' | 'EXPIRED'>('LOADING');

  const initQrSession = async () => {
    setError('');
    setQrStatus('LOADING');
    try {
      const res = await adminFetch<{ scene: string; expiresAt: string }>(
        '/api/admin/auth/qr-login/init',
        { method: 'POST', body: JSON.stringify({}) }
      );
      setQrScene(res.scene);
      setQrStatus('PENDING');
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成扫码登录二维码失败');
      setQrStatus('EXPIRED');
    }
  };

  useEffect(() => {
    if (loginMode === 'qr') {
      initQrSession();
    } else {
      setQrScene('');
    }
  }, [loginMode]);

  useEffect(() => {
    if (loginMode !== 'qr' || !qrScene || qrStatus !== 'PENDING') return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const res = await adminFetch<{ status: string }>(
          `/api/admin/auth/qr-login/status?scene=${encodeURIComponent(qrScene)}`
        );
        if (!active) return;
        if (res.status === 'EXPIRED' || res.status === 'CANCELLED') {
          setQrStatus('EXPIRED');
        } else if (res.status === 'CONFIRMED') {
          setQrStatus('CONFIRMED');
          const auth = await adminFetch<{ token: string; adminId: number }>(
            '/api/admin/auth/qr-login/exchange',
            {
              method: 'POST',
              body: JSON.stringify({ scene: qrScene })
            }
          );
          if (!active) return;
          setAdminToken(auth.token);
          onSuccess();
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : '扫码状态轮询失败');
        setQrStatus('EXPIRED');
      }
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [loginMode, qrScene, qrStatus, onSuccess]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await adminFetch<{ token: string; adminId: number }>('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });
      setAdminToken(res.token);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-6">
      <div className="w-full max-w-md rounded-[32px] bg-white p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900/5 via-transparent pointer-events-none" />
        <h1 className="admin-h1">微信自研商城后台</h1>
        <p className="admin-subtitle mb-5">企业微信自研商城 · 商家管理控制台</p>

        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5 mb-5">
          <button
            type="button"
            onClick={() => {
              setLoginMode('password');
              setError('');
            }}
            className={`rounded-xl h-10 text-sm font-bold cursor-pointer transition ${
              loginMode === 'password'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            账号密码登录
          </button>
          <button
            type="button"
            onClick={() => {
              setLoginMode('qr');
              setError('');
            }}
            className={`rounded-xl h-10 text-sm font-bold cursor-pointer transition ${
              loginMode === 'qr'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            小程序扫码登录
          </button>
        </div>

        {(error || notice) && (
          <div className="mb-4 rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-600">
            {error || notice}
          </div>
        )}

        {loginMode === 'password' ? (
          <form onSubmit={handleSubmit}>
            <div className="space-y-4">
              <div>
                <label className="admin-label">管理员账号</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="admin-input w-full h-12"
                  required
                />
              </div>
              <div>
                <label className="admin-label">登录密码</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入管理员密码"
                  className="admin-input w-full h-12"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="admin-btn-primary mt-6 w-full"
            >
              {loading ? '正在验证身份...' : '登录管理后台'}
            </button>
          </form>
        ) : (
          <div className="py-2 flex flex-col items-center space-y-4">
            {qrStatus === 'LOADING' && (
              <div className="py-12 text-sm text-slate-500">正在生成授权二维码...</div>
            )}
            {qrStatus === 'PENDING' && qrScene && (
              <>
                <QrCodeBox
                  value={qrScene}
                  hint="打开微信小程序 → 我的 → 员工工作台，扫一扫或输入上方口令确认授权登录（5分钟内有效）"
                />
                <div className="text-xs font-bold text-slate-500">正在等待手机小程序扫码确认...</div>
              </>
            )}
            {qrStatus === 'CONFIRMED' && (
              <div className="py-10 text-sm font-bold text-emerald-700">
                已确认授权，正在进入管理后台...
              </div>
            )}
            {qrStatus === 'EXPIRED' && (
              <div className="py-8 flex flex-col items-center gap-3">
                <div className="text-sm font-bold text-slate-600">二维码已过期或失效</div>
                <button type="button" onClick={initQrSession} className="admin-btn-primary">
                  刷新二维码
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
