import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Compass,
  ChevronDown,
  Plus,
  Trash2,
  Settings,
  Download,
  Calendar,
  Wallet,
  KeyRound,
  RotateCcw,
  Share2,
  Cloud,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { CURRENCY_META, CurrencyCode } from '../types/trip';
import { convertToBaseCurrency } from '../utils/geo';

interface TopHeaderProps {
  onOpenSettings: () => void;
  onOpenExport: () => void;
  onOpenShare: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  onOpenSettings,
  onOpenExport,
  onOpenShare,
}) => {
  const trips = useTripStore((s) => s.trips);
  const geoapifyApiKey = useTripStore((s) => s.geoapifyApiKey);
  const cloudUser = useTripStore((s) => s.cloudUser);
  const cloudSyncStatus = useTripStore((s) => s.cloudSyncStatus);
  const requestCloudPull = useTripStore((s) => s.requestCloudPull);
  const setActiveTrip = useTripStore((s) => s.setActiveTrip);
  const createTrip = useTripStore((s) => s.createTrip);
  const deleteTrip = useTripStore((s) => s.deleteTrip);
  const resetDemoTrip = useTripStore((s) => s.resetDemoTrip);

  const trip = useActiveTrip();

  const [menuOpen, setMenuOpen] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [newDays, setNewDays] = useState(3);
  const [newCurrency, setNewCurrency] = useState<CurrencyCode>('CNY');

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setShowCreateForm(false);
      }
    };
    window.addEventListener('mousedown', onClickOutside);
    return () => window.removeEventListener('mousedown', onClickOutside);
  }, [menuOpen]);

  const { totalMainPlaces, totalBudgetBase } = useMemo(() => {
    let places = 0;
    let budget = 0;
    for (const day of trip.days) {
      for (const item of day.items) {
        if (item.isPlanB) continue;
        places += 1;
        budget += convertToBaseCurrency(
          item.cost,
          item.currency,
          trip.exchangeRates
        );
      }
    }
    return { totalMainPlaces: places, totalBudgetBase: budget };
  }, [trip]);

  const handleCreateTrip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    createTrip({
      title: newTitle.trim(),
      startDate: newDate,
      dayCount: newDays,
      baseCurrency: newCurrency,
    });
    setNewTitle('');
    setShowCreateForm(false);
    setMenuOpen(false);
  };

  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;

  return (
    <header className="no-print safe-top shrink-0 bg-white border-b border-slate-200 z-30">
      <div className="h-10 sm:h-12 px-2.5 sm:px-4 flex items-center justify-between gap-2">
        {/* Left: Brand & Trip Selector */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
              <Compass className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <span className="font-bold text-sm tracking-tight text-slate-900 hidden md:inline">
              拾途
            </span>
          </div>

          <span className="text-slate-300 hidden md:inline">/</span>

          {/* Trip Switcher Dropdown */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                setMenuOpen((o) => {
                  const next = !o;
                  if (next && cloudUser) {
                    requestCloudPull();
                  }
                  return next;
                });
              }}
              className="flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg hover:bg-slate-100 text-[13px] sm:text-sm font-semibold text-slate-800 transition max-w-[190px] sm:max-w-[260px] cursor-pointer"
            >
            <span className="truncate">{trip.title}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {menuOpen && (
            <div className="absolute left-0 top-full mt-1.5 w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2 z-50">
              <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <span>{cloudUser ? '我的行程（云同步已开启）' : '我的行程（本地存储）'}</span>
                {cloudUser && cloudSyncStatus === 'syncing' && (
                  <Loader2 className="w-3 h-3 animate-spin text-indigo-500" />
                )}
              </div>
              <div className="max-h-52 overflow-y-auto space-y-0.5 my-1">
                {trips.map((t) => {
                  const active = t.id === trip.id;
                  return (
                    <div
                      key={t.id}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition ${
                        active
                          ? 'bg-indigo-50 text-indigo-900 font-semibold'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTrip(t.id);
                          setMenuOpen(false);
                        }}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="truncate">{t.title}</div>
                        <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                          {t.startDate} · {t.days.length} 天 ·{' '}
                          {t.days.reduce((s, d) => s + d.items.length, 0)} 站
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`确定删除行程「${t.title}」吗？`)) {
                            deleteTrip(t.id);
                          }
                        }}
                        title="删除行程"
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-slate-100 pt-2 mt-1">
                {!showCreateForm ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowCreateForm(true)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      新建行程
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetDemoTrip();
                        setMenuOpen(false);
                      }}
                      title="恢复东京三日示例行程"
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      示例
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleCreateTrip} className="space-y-2 p-1">
                    <input
                      type="text"
                      autoFocus
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="行程名称（如：首尔四日美食游）"
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      <input
                        type="date"
                        value={newDate}
                        onChange={(e) => setNewDate(e.target.value)}
                        className="col-span-2 px-2 py-1 text-xs rounded-lg border border-slate-200"
                      />
                      <input
                        type="number"
                        min={1}
                        max={21}
                        value={newDays}
                        onChange={(e) => setNewDays(Number(e.target.value))}
                        className="px-2 py-1 text-xs rounded-lg border border-slate-200"
                        title="行程天数"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={newCurrency}
                        onChange={(e) =>
                          setNewCurrency(e.target.value as CurrencyCode)
                        }
                        className="px-2 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                      >
                        {(Object.keys(CURRENCY_META) as CurrencyCode[]).map(
                          (c) => (
                            <option key={c} value={c}>
                              结算：{c}
                            </option>
                          )
                        )}
                      </select>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setShowCreateForm(false)}
                          className="px-2.5 py-1 text-xs rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          className="px-3 py-1 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                        >
                          创建
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center: Quick Trip Summary Pills */}
      <div className="hidden lg:flex items-center gap-2 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/80 text-slate-600">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span className="tabular-nums">{trip.startDate}</span>
          <span className="text-slate-300">·</span>
          <span>
            {trip.days.length} 天 / {totalMainPlaces} 站
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/80 text-emerald-800 font-medium">
          <Wallet className="w-3.5 h-3.5 text-emerald-600" />
          <span>总预算</span>
          <span className="tabular-nums font-semibold">
            {baseSymbol}
            {Math.round(totalBudgetBase).toLocaleString()} {trip.baseCurrency}
          </span>
        </span>
      </div>

      {/* Right: Share, Settings & Export */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenShare}
          className="flex items-center gap-1 px-2.5 py-1 sm:py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition cursor-pointer"
          title="分享行程链接、二维码、长图海报或微信文字版给好友"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>分享</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200/80 transition cursor-pointer"
          title={
            cloudUser
              ? `已登录 ${cloudUser.email} · 云同步与设置`
              : '云同步登录、汇率、Muse API 与设置'
          }
        >
          {cloudSyncStatus === 'conflict' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
          ) : cloudSyncStatus === 'syncing' ? (
            <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
          ) : cloudUser ? (
            <Cloud className="w-3.5 h-3.5 text-emerald-600" />
          ) : geoapifyApiKey ? (
            <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
          ) : (
            <Settings className="w-3.5 h-3.5 text-slate-500" />
          )}
          <span className="hidden sm:inline">
            {cloudUser ? '云同步 / 设置' : '设置'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white shadow-xs transition cursor-pointer"
          title="JSON 导入导出、Markdown 行程单与打印/PDF"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden md:inline">导出 / 导入</span>
        </button>
      </div>
      </div>
    </header>
  );
};
