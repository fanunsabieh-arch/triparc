import React, { useEffect, useState } from 'react';
import {
  X,
  KeyRound,
  Wallet,
  RotateCcw,
  Eye,
  EyeOff,
  Check,
  Calendar,
  ExternalLink,
  Smartphone,
  Download,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { CURRENCY_META, CurrencyCode } from '../types/trip';
import type { CloudSyncController } from '../hooks/useCloudSyncController';
import { CloudSyncSection } from './CloudSyncSection';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  cloud: CloudSyncController;
  deferredInstallPrompt?: BeforeInstallPromptEvent | null;
  onTriggerInstall?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  cloud,
  deferredInstallPrompt,
  onTriggerInstall,
}) => {
  const trip = useActiveTrip();

  const geoapifyApiKey = useTripStore((s) => s.geoapifyApiKey);
  const setGeoapifyApiKey = useTripStore((s) => s.setGeoapifyApiKey);
  const setBaseCurrency = useTripStore((s) => s.setBaseCurrency);
  const updateExchangeRate = useTripStore((s) => s.updateExchangeRate);
  const resetExchangeRates = useTripStore((s) => s.resetExchangeRates);
  const updateTripMeta = useTripStore((s) => s.updateTripMeta);

  const [keyDraft, setKeyDraft] = useState(geoapifyApiKey);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (open) {
      setKeyDraft(geoapifyApiKey);
    }
  }, [open, geoapifyApiKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const currencies = Object.keys(CURRENCY_META) as CurrencyCode[];

  return (
    <div className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div className="relative w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-10 max-h-[90dvh] flex flex-col safe-bottom">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <h3 className="text-sm font-bold text-slate-900">
            行程设置与 API 增强
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Section 0: Supabase Cloud Sync & Muse API */}
          <CloudSyncSection cloud={cloud} />

          {/* Section 1: Trip Info */}
          <section className="space-y-2.5 pt-4 border-t border-slate-100">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Calendar className="w-4 h-4 text-indigo-500" />
              当前行程信息
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">
                  行程名称
                </label>
                <input
                  type="text"
                  value={trip.title}
                  onChange={(e) => updateTripMeta({ title: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  出发日期
                </label>
                <input
                  type="date"
                  value={trip.startDate}
                  onChange={(e) =>
                    updateTripMeta({ startDate: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </section>

          {/* Section 2: Currency & Exchange Rates */}
          <section className="space-y-2.5 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Wallet className="w-4 h-4 text-emerald-600" />
                结算币种与自定义汇率
              </div>
              <button
                type="button"
                onClick={resetExchangeRates}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-indigo-600 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                重置参考汇率
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-500 shrink-0">主结算币种：</span>
              <div className="flex items-center gap-1 flex-wrap">
                {currencies.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setBaseCurrency(code)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      trip.baseCurrency === code
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {code} ({CURRENCY_META[code].symbol})
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {currencies
                .filter((c) => c !== trip.baseCurrency)
                .map((code) => (
                  <div
                    key={code}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80"
                  >
                    <span className="font-medium text-slate-700 shrink-0">
                      1 {code} =
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.0001"
                        min="0.00001"
                        value={trip.exchangeRates[code] ?? ''}
                        onChange={(e) => {
                          const val = Number.parseFloat(e.target.value);
                          if (Number.isFinite(val) && val > 0) {
                            updateExchangeRate(code, val);
                          }
                        }}
                        className="w-20 px-2 py-1 text-right rounded-lg border border-slate-200 bg-white tabular-nums focus:outline-none focus:border-indigo-500"
                      />
                      <span className="text-slate-400 text-[11px]">
                        {trip.baseCurrency}
                      </span>
                    </div>
                  </div>
                ))}
            </div>
          </section>

          {/* Section 3: Optional Geoapify API Key */}
          <section className="space-y-2.5 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <KeyRound className="w-4 h-4 text-indigo-600" />
                Geoapify API Key（可选免费增强）
              </div>
              <a
                href="https://www.geoapify.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline"
              >
                申请免费 Key
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Key 仅保存在当前浏览器的{' '}
              <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">
                localStorage
              </code>
              ，不会上传至任何第三方服务器。填写后自动开启：
              <strong>Geoapify 智能地点联想搜索</strong> +{' '}
              <strong>一键拉取真实贴路步行/驾车折线并本地缓存</strong>。
            </p>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="粘贴你的 Geoapify API Key（留空则使用免费 Photon）"
                  className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 font-mono text-xs focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showKey ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setGeoapifyApiKey(keyDraft)}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-medium shadow-xs transition cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                保存 Key
              </button>
            </div>

            {geoapifyApiKey && (
              <div className="flex items-center justify-between text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                <span>✓ 当前已启用 Geoapify 搜索与实路缓存功能</span>
                <button
                  type="button"
                  onClick={() => {
                    setKeyDraft('');
                    setGeoapifyApiKey('');
                  }}
                  className="text-rose-600 hover:underline cursor-pointer"
                >
                  清除 Key
                </button>
              </div>
            )}
          </section>

          {/* Section 4: Install as Android & iOS Mobile App (PWA) */}
          <section className="space-y-2.5 pt-4 border-t border-slate-100">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Smartphone className="w-4 h-4 text-indigo-600" />
              添加到手机桌面（Android / iOS 通用）
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2 text-[11px] text-slate-600 leading-relaxed">
              {deferredInstallPrompt && onTriggerInstall && (
                <button
                  type="button"
                  onClick={onTriggerInstall}
                  className="w-full mb-1.5 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  一键安装到手机桌面（像原生 App 一样全屏运行）
                </button>
              )}
              <div>
                <strong className="text-slate-800">iOS（iPhone / iPad Safari）：</strong>
                点击浏览器底部中间的「分享」图标（带向上箭头），下滑选择「添加到主屏幕」，即可像原生 App 一样全屏使用。
              </div>
              <div>
                <strong className="text-slate-800">Android（Chrome / Edge / 夸克）：</strong>
                点击浏览器右上角菜单，选择「安装应用」或「添加到主屏幕」。
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/80 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
