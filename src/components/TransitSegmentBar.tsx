import React, { useState } from 'react';
import {
  Footprints,
  TrainFront,
  Car,
  Plane,
  RotateCcw,
  Navigation,
  Route,
  Loader2,
  Check,
  X,
} from 'lucide-react';
import { useTripStore } from '../store/useTripStore';
import {
  PlaceItem,
  TransitMode,
  TRANSIT_MODE_META,
} from '../types/trip';
import { formatDistance } from '../utils/geo';
import {
  getAppleMapsDirectionsUrl,
  getGoogleMapsDirectionsUrl,
  getNaverMapDirectionsUrl,
} from '../utils/externalMaps';
import { fetchGeoapifyRoute } from '../services/searchService';

interface TransitSegmentBarProps {
  dayId: string;
  dayColor: string;
  from: PlaceItem;
  to: PlaceItem;
  nextSeqNumber?: number;
  skippedPlanB?: boolean;
}

const MODE_ICONS: Record<TransitMode, React.FC<{ className?: string }>> = {
  walk: Footprints,
  transit: TrainFront,
  drive: Car,
  flight: Plane,
};

export const TransitSegmentBar: React.FC<TransitSegmentBarProps> = ({
  dayId,
  dayColor,
  from,
  to,
  nextSeqNumber,
  skippedPlanB = false,
}) => {
  const geoapifyApiKey = useTripStore((s) => s.geoapifyApiKey);
  const updateTransitMode = useTripStore((s) => s.updateTransitMode);
  const updateTransitDuration = useTripStore((s) => s.updateTransitDuration);
  const resetTransitManualOverride = useTripStore(
    (s) => s.resetTransitManualOverride
  );
  const cacheGeoapifyRoute = useTripStore((s) => s.cacheGeoapifyRoute);
  const clearCachedRoute = useTripStore((s) => s.clearCachedRoute);
  const showToast = useTripStore((s) => s.showToast);

  const transit = from.transitToNext;
  const [editingDuration, setEditingDuration] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [draftMinutes, setDraftMinutes] = useState(
    String(transit?.durationMinutes ?? 15)
  );
  const [fetchingRoute, setFetchingRoute] = useState(false);

  if (!transit) return null;

  const ModeIcon = MODE_ICONS[transit.mode];
  const hasRealRoute = Boolean(
    transit.routeGeoJson && transit.routeTargetId === to.id
  );

  const commitDuration = () => {
    const val = Number.parseInt(draftMinutes, 10);
    if (Number.isFinite(val) && val > 0) {
      updateTransitDuration(dayId, from.id, val);
    }
    setEditingDuration(false);
  };

  const handleFetchRealRoute = async () => {
    if (!geoapifyApiKey || fetchingRoute) return;
    setFetchingRoute(true);
    try {
      const result = await fetchGeoapifyRoute(
        { lat: from.lat, lng: from.lng },
        { lat: to.lat, lng: to.lng },
        transit.mode,
        geoapifyApiKey
      );
      cacheGeoapifyRoute(dayId, from.id, {
        routeGeoJson: result.routeGeoJson,
        distanceMeters: result.distanceMeters,
        durationMinutes: result.durationMinutes,
        targetId: to.id,
      });
    } catch (err) {
      showToast((err as Error).message || '拉取真实路线失败', 'error');
    } finally {
      setFetchingRoute(false);
    }
  };

  return (
    <div className="relative pl-6 py-1 flex items-center gap-2">
      {/* Vertical connector line */}
      <div
        className="absolute left-[18px] top-0 bottom-0 w-0.5 rounded-full opacity-45"
        style={{ backgroundColor: dayColor }}
      />

      <div className="flex-1 min-w-0 flex items-center justify-between gap-2 flex-wrap bg-slate-100/80 hover:bg-slate-100 border border-slate-200/70 rounded-lg px-2.5 py-1 text-[11px] text-slate-600 transition">
        {/* Left: Mode selector (custom button so iOS mobile never enlarges font-size to 16px) + Distance + Duration */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <div className="relative inline-flex items-center">
            <button
              type="button"
              aria-label="选择交通方式"
              onClick={() => setModeMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white border border-slate-200/70 font-medium text-slate-700 text-[11px] cursor-pointer transition"
            >
              <ModeIcon className="w-3 h-3 text-slate-500 shrink-0" />
              <span>{TRANSIT_MODE_META[transit.mode].shortLabel}</span>
            </button>
            {modeMenuOpen && (
              <div className="absolute left-0 top-full mt-1 z-30 bg-white rounded-xl shadow-lg border border-slate-200 p-1 flex items-center gap-0.5 whitespace-nowrap">
                {(Object.keys(TRANSIT_MODE_META) as TransitMode[]).map((m) => {
                  const Icon = MODE_ICONS[m];
                  const active = transit.mode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        updateTransitMode(dayId, from.id, m);
                        setModeMenuOpen(false);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition ${
                        active
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {TRANSIT_MODE_META[m].shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <span className="text-slate-300">·</span>

          <span className="tabular-nums text-slate-500">
            {hasRealRoute ? '实路 ' : '约 '}
            {formatDistance(transit.distanceMeters)}
          </span>

          <span className="text-slate-300">·</span>

          {editingDuration ? (
            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={1440}
                autoFocus
                value={draftMinutes}
                onChange={(e) => setDraftMinutes(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitDuration();
                  if (e.key === 'Escape') setEditingDuration(false);
                }}
                onBlur={commitDuration}
                className="w-14 px-1.5 py-0.5 text-[11px] bg-white border border-indigo-400 rounded text-slate-800 tabular-nums focus:outline-none"
              />
              <span>分钟</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftMinutes(String(transit.durationMinutes));
                setEditingDuration(true);
              }}
              title="点击手动修改耗时"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition cursor-pointer tabular-nums ${
                transit.isManualOverride
                  ? 'bg-indigo-100 text-indigo-700 font-semibold'
                  : 'hover:bg-white text-slate-700 font-medium'
              }`}
            >
              <span>{transit.durationMinutes} 分钟</span>
              {transit.isManualOverride && (
                <span className="text-[9px] uppercase tracking-tight">手动</span>
              )}
            </button>
          )}

          {transit.isManualOverride && (
            <button
              type="button"
              onClick={() => resetTransitManualOverride(dayId, from.id)}
              title="恢复自动距离估算"
              className="p-0.5 rounded text-slate-400 hover:text-indigo-600 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}

          {skippedPlanB && nextSeqNumber && (
            <span className="text-[10px] text-slate-400 truncate max-w-[140px]">
              → #{nextSeqNumber} {to.name}
            </span>
          )}
        </div>

        {/* Right: Geoapify Real Route + External Directions Links */}
        <div className="flex items-center gap-1.5 shrink-0">
          {geoapifyApiKey &&
            transit.mode !== 'flight' &&
            (hasRealRoute ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                <Check className="w-3 h-3" />
                已缓存实路
                <button
                  type="button"
                  onClick={() => clearCachedRoute(dayId, from.id)}
                  title="清除缓存折线，恢复贝塞尔弧线"
                  className="ml-0.5 hover:text-rose-600 cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={fetchingRoute}
                onClick={handleFetchRealRoute}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-medium transition cursor-pointer disabled:opacity-60"
                title="使用 Geoapify 拉取真实贴路折线并缓存到本地"
              >
                {fetchingRoute ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Route className="w-3 h-3" />
                )}
                拉取实路
              </button>
            ))}

          <a
            href={getGoogleMapsDirectionsUrl(from, to, transit.mode)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white hover:bg-blue-50 hover:text-blue-700 border border-slate-200/80 text-[10px] font-medium text-slate-600 transition"
            title="在 Google Maps 打开本段路线导航"
          >
            <Navigation className="w-2.5 h-2.5" />
            Google
          </a>
          <a
            href={getAppleMapsDirectionsUrl(from, to, transit.mode)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white hover:bg-slate-200/60 border border-slate-200/80 text-[10px] font-medium text-slate-600 transition"
            title="在 Apple Maps 打开本段路线"
          >
            Apple
          </a>
          <a
            href={getNaverMapDirectionsUrl(from, to, transit.mode)}
            target="_blank"
            rel="noopener noreferrer"
            data-testid={`naver-route-link-${from.id}`}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200/80 text-[10px] font-medium text-slate-600 transition"
            title="在 Naver Map 打开本段路线规划"
          >
            Naver
          </a>
        </div>
      </div>
    </div>
  );
};
