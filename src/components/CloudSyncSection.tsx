import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  LogIn,
  LogOut,
  UserPlus,
  RefreshCw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Plus,
  RotateCw,
  Trash2,
  Copy,
  Check,
  ShieldAlert,
  ChevronDown,
} from 'lucide-react';
import { useTripStore } from '../store/useTripStore';
import { isForbiddenServiceKey } from '../config/supabaseConfig';
import {
  isTriparcRpcMissingError,
  type CreatedTriparcApiToken,
  type TriparcApiTokenRecord,
} from '../services/museApi';
import type { CloudSyncController } from '../hooks/useCloudSyncController';

interface CloudSyncSectionProps {
  cloud: CloudSyncController;
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return '尚未同步';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatTokenTime(iso: string | null): string {
  if (!iso) return '尚未使用';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export const CloudSyncSection: React.FC<CloudSyncSectionProps> = ({
  cloud,
}) => {
  const cloudUser = useTripStore((s) => s.cloudUser);
  const cloudSyncStatus = useTripStore((s) => s.cloudSyncStatus);
  const cloudErrorMessage = useTripStore((s) => s.cloudErrorMessage);
  const lastCloudSyncAt = useTripStore((s) => s.lastCloudSyncAt);
  const dirtyTripIds = useTripStore((s) => s.dirtyTripIds);
  const deletedTripIds = useTripStore((s) => s.deletedTripIds);
  const supabaseUrlOverride = useTripStore((s) => s.supabaseUrlOverride);
  const supabaseAnonKeyOverride = useTripStore(
    (s) => s.supabaseAnonKeyOverride
  );
  const setSupabaseOverrides = useTripStore((s) => s.setSupabaseOverrides);
  const showToast = useTripStore((s) => s.showToast);

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  // Optional Supabase config override UI
  const [showConfig, setShowConfig] = useState(!cloud.configured);
  const [urlDraft, setUrlDraft] = useState(supabaseUrlOverride);
  const [keyDraft, setKeyDraft] = useState(supabaseAnonKeyOverride);
  const [configError, setConfigError] = useState<string | null>(null);

  // Muse API Token Management (logged-in only; plaintext strictly in volatile React state!)
  const [tokens, setTokens] = useState<TriparcApiTokenRecord[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [tokenLabel, setTokenLabel] = useState('Muse');
  const [tokenBusy, setTokenBusy] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] =
    useState<CreatedTriparcApiToken | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const userId = cloudUser?.id ?? null;

  const refreshTokens = useCallback(async () => {
    if (!userId) return;
    setTokensLoading(true);
    setTokensError(null);
    try {
      const list = await cloud.listApiTokens();
      setTokens(list);
    } catch (err) {
      const msg = (err as Error).message || '获取令牌列表失败';
      setTokensError(
        isTriparcRpcMissingError(msg)
          ? '尚未在 Supabase 执行 supabase_triparc.sql，请先运行建表与 RPC 脚本后点刷新。'
          : msg
      );
    } finally {
      setTokensLoading(false);
    }
  }, [userId, cloud]);

  useEffect(() => {
    if (!userId) {
      setTokens([]);
      setRevealedToken(null);
      setTokensError(null);
      return;
    }
    void refreshTokens();
  }, [userId, refreshTokens]);

  const activeTokens = tokens.filter((t) => !t.is_revoked);
  const pendingCount = dirtyTripIds.length + deletedTripIds.length;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setAuthError('请输入邮箱和密码');
      return;
    }
    if (authMode === 'signup' && password.length < 6) {
      setAuthError('密码至少需要 6 位字符');
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      if (authMode === 'login') {
        await cloud.signIn(trimmedEmail, password);
        setPassword('');
      } else {
        const res = await cloud.signUp(trimmedEmail, password);
        setPassword('');
        if (res.needsEmailConfirm) {
          setAuthInfo('注册成功！请前往邮箱点击确认链接后再登录。');
        } else {
          setAuthInfo('注册并登录成功，本地行程已自动合并上云。');
        }
      }
    } catch (err) {
      setAuthError((err as Error).message || '认证失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveConfig = () => {
    const u = urlDraft.trim();
    const k = keyDraft.trim();
    if (k && isForbiddenServiceKey(k)) {
      setConfigError(
        '检测到 service_role / secret 密钥！前端只允许使用 anon / publishable key。'
      );
      return;
    }
    if (u && !/^https?:\/\/.+/.test(u)) {
      setConfigError('Supabase URL 需以 https:// 开头');
      return;
    }
    setConfigError(null);
    setSupabaseOverrides(u, k);
    showToast(
      u && k ? '已保存自定义 Supabase 配置' : '已恢复使用默认 Supabase 项目常量',
      'success'
    );
    if (u && k) setShowConfig(false);
  };

  const handleCreateToken = async () => {
    setTokenBusy('create');
    setTokensError(null);
    setCopiedToken(false);
    try {
      const created = await cloud.createApiToken(tokenLabel.trim() || 'Muse');
      setRevealedToken(created);
      await refreshTokens();
      showToast('已生成 TripArc Muse 令牌，请立即复制保存（仅显示一次）', 'success');
    } catch (err) {
      const msg = (err as Error).message || '生成令牌失败';
      setTokensError(
        isTriparcRpcMissingError(msg)
          ? '尚未在 Supabase 执行 supabase_triparc.sql，请先运行建表脚本。'
          : msg
      );
    } finally {
      setTokenBusy(null);
    }
  };

  const handleRegenerateToken = async () => {
    const label = tokenLabel.trim() || activeTokens[0]?.label || 'Muse';
    const matching = activeTokens.filter((t) => t.label === label);
    const toRevoke = matching.length > 0 ? matching : activeTokens.slice(0, 1);

    setTokenBusy('regenerate');
    setTokensError(null);
    setCopiedToken(false);
    try {
      // Create new token first so user is never left without a valid token if creation fails
      const created = await cloud.createApiToken(label);
      for (const old of toRevoke) {
        try {
          await cloud.revokeApiToken(old.id);
        } catch {
          // Continue even if already revoked
        }
      }
      setRevealedToken(created);
      await refreshTokens();
      showToast('已重新生成令牌并吊销旧令牌，请立即复制保存', 'success');
    } catch (err) {
      const msg = (err as Error).message || '重新生成令牌失败';
      setTokensError(
        isTriparcRpcMissingError(msg)
          ? '尚未在 Supabase 执行 supabase_triparc.sql。'
          : msg
      );
    } finally {
      setTokenBusy(null);
    }
  };

  const handleRevokeToken = async (tok: TriparcApiTokenRecord) => {
    setTokenBusy(tok.id);
    setTokensError(null);
    try {
      await cloud.revokeApiToken(tok.id);
      if (revealedToken?.id === tok.id) {
        setRevealedToken(null);
      }
      await refreshTokens();
      showToast(`已吊销令牌「${tok.label}」`, 'info');
    } catch (err) {
      setTokensError((err as Error).message || '吊销令牌失败');
    } finally {
      setTokenBusy(null);
    }
  };

  const handleCopyToken = async () => {
    if (!revealedToken) return;
    try {
      await navigator.clipboard.writeText(revealedToken.token);
      setCopiedToken(true);
      showToast('已复制明文令牌，请妥善保存到 Muse 配置中', 'success');
      window.setTimeout(() => setCopiedToken(false), 2200);
    } catch {
      showToast('复制失败，请长按手动选择复制', 'warning');
    }
  };

  const statusMeta = {
    local: {
      label: '仅本地模式',
      cls: 'bg-slate-100 text-slate-600',
    },
    syncing: {
      label: '同步中...',
      cls: 'bg-indigo-50 text-indigo-700',
    },
    synced: {
      label: '已与云端同步',
      cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    },
    offline: {
      label: pendingCount > 0 ? `离线（待同步 ${pendingCount} 项）` : '离线缓存模式',
      cls: 'bg-amber-50 text-amber-800 border border-amber-200',
    },
    conflict: {
      label: '存在版本冲突',
      cls: 'bg-rose-50 text-rose-700 border border-rose-200',
    },
    error: {
      label: '同步异常',
      cls: 'bg-rose-50 text-rose-700 border border-rose-200',
    },
  }[cloudSyncStatus];

  return (
    <section className="space-y-3">
      {/* Section Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
          {cloudUser ? (
            <Cloud className="w-4 h-4 text-indigo-600" />
          ) : (
            <CloudOff className="w-4 h-4 text-slate-400" />
          )}
          <span>Supabase 云同步与 Muse API</span>
        </div>
        <span
          data-testid="cloud-sync-status-badge"
          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusMeta.cls}`}
        >
          {statusMeta.label}
        </span>
      </div>

      {cloud.keyRejected && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            检测到 service_role / secret 密钥已被自动拦截！前端仅允许填写 anon / publishable key。
          </span>
        </div>
      )}

      {/* Logged-in Account Card */}
      {cloudUser ? (
        <div className="space-y-3">
          <div className="p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <div
                  data-testid="cloud-user-email"
                  className="font-semibold text-slate-900 truncate"
                >
                  {cloudUser.email}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  上次同步：{formatSyncTime(lastCloudSyncAt)}
                  {pendingCount > 0 ? ` · 待推送 ${pendingCount} 项` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={cloudSyncStatus === 'syncing'}
                  onClick={() => void cloud.syncNow()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-medium cursor-pointer disabled:opacity-50"
                >
                  {cloudSyncStatus === 'syncing' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  立即同步
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRevealedToken(null);
                    setTokens([]);
                    void cloud.signOut();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-600 hover:text-rose-600 font-medium cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  退出
                </button>
              </div>
            </div>

            {cloudErrorMessage && (
              <div className="flex items-start gap-1.5 text-[11px] text-rose-700 bg-white/90 border border-rose-200 rounded-xl px-2.5 py-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{cloudErrorMessage}</span>
              </div>
            )}
          </div>

          {/* Muse API Block (strictly shown ONLY when logged in!) */}
          <div
            data-testid="muse-api-section"
            className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <KeyRound className="w-4 h-4 text-violet-600" />
                <span>Muse API（外部程序令牌读写）</span>
              </div>
              <button
                type="button"
                disabled={tokensLoading}
                onClick={() => void refreshTokens()}
                title="刷新令牌列表"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-white cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${tokensLoading ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              TripArc 独立令牌（与 TriLex 令牌隔离、互不通用）。请求头携带{' '}
              <code className="px-1 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                x-triparc-token
              </code>{' '}
              即可通过 RPC 读写你的云端行程。
            </p>

            {/* Generate / Regenerate Controls */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <input
                type="text"
                value={tokenLabel}
                onChange={(e) => setTokenLabel(e.target.value)}
                placeholder="令牌备注名（如 Muse）"
                className="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={tokenBusy !== null}
                onClick={() => void handleCreateToken()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {tokenBusy === 'create' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                生成令牌
              </button>
              {activeTokens.length > 0 && (
                <button
                  type="button"
                  disabled={tokenBusy !== null}
                  onClick={() => void handleRegenerateToken()}
                  title="生成新令牌并自动吊销同名/最近旧令牌"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium transition cursor-pointer disabled:opacity-50"
                >
                  {tokenBusy === 'regenerate' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCw className="w-3.5 h-3.5" />
                  )}
                  重新生成
                </button>
              )}
            </div>

            {/* One-time plaintext token reveal banner (never saved to localStorage!) */}
            {revealedToken && (
              <div
                data-testid="muse-revealed-token-box"
                className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-amber-950 text-[11px]">
                    ⚠️ 新令牌明文（仅展示这一次，请立即复制！）
                  </span>
                  <button
                    type="button"
                    onClick={() => setRevealedToken(null)}
                    className="text-[10px] text-amber-700 hover:underline cursor-pointer"
                  >
                    已保存，隐藏
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <code
                    data-testid="muse-plaintext-token"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 font-mono text-[11px] text-slate-900 break-all select-all"
                  >
                    {revealedToken.token}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyToken()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    {copiedToken ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        复制
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {tokensError && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-2">
                {tokensError}
              </div>
            )}

            {/* Token List */}
            {tokens.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {tokens.map((tok) => (
                  <div
                    key={tok.id}
                    className="px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800 truncate">
                          {tok.label}
                        </span>
                        {tok.is_revoked ? (
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-400 text-[10px]">
                            已吊销
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 text-[10px]">
                            生效中
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                        创建 {formatTokenTime(tok.created_at)} · 最近使用{' '}
                        {formatTokenTime(tok.last_used_at)}
                      </div>
                    </div>

                    {!tok.is_revoked && (
                      <button
                        type="button"
                        disabled={tokenBusy !== null}
                        onClick={() => void handleRevokeToken(tok)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 font-medium shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {tokenBusy === tok.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        吊销
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Logged-out Auth Form (Local mode keeps working 100% unchanged) */
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-slate-600 leading-relaxed">
              未登录时所有行程保存在本地浏览器。登录与 TriLex 相同的邮箱账号后，自动合并上传并开启多端同步与 Muse API。
            </p>
          </div>

          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthError(null);
                setAuthInfo(null);
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                authMode === 'login'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              邮箱登录
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup');
                setAuthError(null);
                setAuthInfo(null);
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                authMode === 'signup'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              新账号注册
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-2">
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="邮箱地址"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-indigo-500"
            />
            <input
              type="password"
              required
              autoComplete={
                authMode === 'login' ? 'current-password' : 'new-password'
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={authMode === 'login' ? '密码' : '设置密码（至少 6 位）'}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-indigo-500"
            />

            {authError && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
                {authError}
              </div>
            )}
            {authInfo && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{authInfo}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !cloud.configured}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : authMode === 'login' ? (
                <LogIn className="w-4 h-4" />
              ) : (
                <UserPlus className="w-4 h-4" />
              )}
              {authMode === 'login' ? '登录并合并本地行程' : '注册并开启云同步'}
            </button>
          </form>
        </div>
      )}

      {/* Collapsible Supabase Project URL / Anon Key Override */}
      <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between text-[11px] text-slate-500 hover:bg-slate-50 cursor-pointer"
        >
          <span>
            Supabase 项目连接（当前：
            {cloud.config.source === 'settings'
              ? '自定义覆盖'
              : cloud.config.source === 'page-constant'
                ? '页面内置常量 · 与 TriLex 共用'
                : '未配置'}
            ）
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${
              showConfig ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showConfig && (
          <div className="p-3 border-t border-slate-100 space-y-2 bg-slate-50/50">
            <div className="text-[10px] text-slate-400 font-mono truncate">
              生效 URL：{cloud.config.url || '（未填）'}
            </div>
            <input
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="可选覆盖 Project URL（留空使用页面顶部常量）"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
            />
            <input
              type="text"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="可选覆盖 anon / publishable key（严禁填 service_role）"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
            />
            {configError && (
              <div className="text-[11px] text-rose-600">{configError}</div>
            )}
            <div className="flex justify-end gap-1.5">
              {(supabaseUrlOverride || supabaseAnonKeyOverride) && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlDraft('');
                    setKeyDraft('');
                    setSupabaseOverrides('', '');
                    showToast('已恢复页面默认 Supabase 常量', 'info');
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] text-slate-500 hover:bg-slate-200/70 cursor-pointer"
                >
                  恢复默认
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveConfig}
                className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium cursor-pointer"
              >
                保存配置
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
