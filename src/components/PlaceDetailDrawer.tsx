import React, { useEffect, useState } from 'react';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  Trash2,
  MapPin,
  Clock,
  Wallet,
  CalendarCheck,
  Layers,
  Globe,
  FolderTree,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  BOOKING_STATUS_META,
  BookingStatus,
  CATEGORY_META,
  CURRENCY_META,
  CurrencyCode,
  DayPlan,
  PlaceCategory,
  PlaceItem,
} from '../types/trip';
import { buildDayHierarchy, convertToBaseCurrency } from '../utils/geo';
import { getPlaceNoteCards } from '../utils/noteCards';
import {
  getAppleMapsPlaceUrl,
  getGoogleMapsPlaceUrl,
  getNaverMapSearchUrl,
} from '../utils/externalMaps';
import { NoteCardsEditor } from './NoteCardsSection';

const STAY_PRESETS = [30, 45, 60, 90, 120, 180];

export const PlaceDetailDrawer: React.FC = () => {
  const trip = useActiveTrip();
  const sharedPreviewTrip = useTripStore((s) => s.sharedPreviewTrip);
  const viewingPlaceId = useTripStore((s) => s.viewingPlaceId);
  const editingPlaceId = useTripStore((s) => s.editingPlaceId);
  const openPlaceDrawer = useTripStore((s) => s.openPlaceDrawer);
  const updatePlace = useTripStore((s) => s.updatePlace);
  const deletePlace = useTripStore((s) => s.deletePlace);
  const togglePlanB = useTripStore((s) => s.togglePlanB);
  const setPlaceParent = useTripStore((s) => s.setPlaceParent);
  const movePlaceBetweenContainers = useTripStore(
    (s) => s.movePlaceBetweenContainers
  );
  const selectPlaceFromList = useTripStore((s) => s.selectPlaceFromList);

  const [copiedLocal, setCopiedLocal] = useState(false);

  // Locate place & whether it lives in a day or wishlist
  let place: PlaceItem | undefined;
  let ownerDay: DayPlan | null = null;
  let currentContainerId = 'wishlist';
  let inDayLabel: string | null = null;
  let dayColor = '#4F46E5';

  if (editingPlaceId) {
    place = trip.wishlist.find((p) => p.id === editingPlaceId);
    if (!place) {
      for (const d of trip.days) {
        const found = d.items.find((p) => p.id === editingPlaceId);
        if (found) {
          place = found;
          ownerDay = d;
          currentContainerId = d.id;
          inDayLabel = `Day ${d.dayIndex} · ${d.title}`;
          dayColor = d.color;
          break;
        }
      }
    }
  }

  useEffect(() => {
    if (!editingPlaceId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') openPlaceDrawer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingPlaceId, openPlaceDrawer]);

  if (!editingPlaceId || !place) return null;

  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;
  const converted = convertToBaseCurrency(
    place.cost,
    place.currency,
    trip.exchangeRates
  );

  const handleCopyLocalName = async () => {
    const text = place!.localName || place!.name;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLocal(true);
      window.setTimeout(() => setCopiedLocal(false), 1800);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/25 backdrop-blur-[1px] transition-opacity"
        onClick={() => openPlaceDrawer(null)}
      />

      {/* Drawer Panel */}
      <div className="relative w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col z-10">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium">
              {inDayLabel ? (
                <span
                  className="px-2 py-0.5 rounded-full text-white font-semibold"
                  style={{ backgroundColor: dayColor }}
                >
                  {inDayLabel}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                  待选池 Wishlist
                </span>
              )}
              {place.isPlanB && inDayLabel && (
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-dashed border-amber-400">
                  备选 Plan B
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-slate-900 truncate mt-1">
              地点详情编辑
            </h3>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => selectPlaceFromList(place!.id)}
              title="在地图上定位该地点"
              className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
            >
              <MapPin className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => openPlaceDrawer(null)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {sharedPreviewTrip && (
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-800">
              当前处于好友分享预览模式，请先点击页面顶部「保存到我的行程」即可修改并持久化保存。
            </div>
          )}
          {/* Name & Local Name */}
          <div className="space-y-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                地点名称
              </label>
              <input
                type="text"
                value={place.name}
                onChange={(e) =>
                  updatePlace(place!.id, { name: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">
                  当地原名 / 地址（打车、搜本地地图用）
                </label>
                {(place.localName || place.name) && (
                  <button
                    type="button"
                    onClick={handleCopyLocalName}
                    className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:text-indigo-800 cursor-pointer"
                  >
                    {copiedLocal ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-600">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        复制原名
                      </>
                    )}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={place.localName}
                onChange={(e) =>
                  updatePlace(place!.id, { localName: e.target.value })
                }
                placeholder="如：東京スカイツリー / 〒131-0045..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Native External Maps Launcher */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
            <div className="text-[11px] font-semibold text-slate-500 mb-2">
              一键外跳原生地图（落地导航 / 查看评价）
            </div>
            <div className="grid grid-cols-3 gap-2">
              <a
                href={getGoogleMapsPlaceUrl(place.lat, place.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:border-blue-300 hover:text-blue-700 font-medium text-slate-700 shadow-2xs transition"
              >
                Google
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
              <a
                href={getNaverMapSearchUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:border-emerald-300 hover:text-emerald-700 font-medium text-slate-700 shadow-2xs transition"
              >
                Naver
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
              <a
                href={getAppleMapsPlaceUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:border-slate-400 hover:text-slate-900 font-medium text-slate-700 shadow-2xs transition"
              >
                Apple
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            </div>
          </div>

          {/* Quick Day Assignment (great on mobile phones without needing cross-day drag) */}
          {!sharedPreviewTrip && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">
                所属日程（一键移至其他天或待选池）
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    if (currentContainerId !== 'wishlist') {
                      movePlaceBetweenContainers(
                        place!.id,
                        currentContainerId,
                        'wishlist'
                      );
                    }
                  }}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer ${
                    currentContainerId === 'wishlist'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  待选池
                </button>
                {trip.days.map((d) => {
                  const active = currentContainerId === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        if (!active) {
                          movePlaceBetweenContainers(
                            place!.id,
                            currentContainerId,
                            d.id
                          );
                        }
                      }}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer ${
                        active
                          ? 'text-white border-transparent shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                      style={active ? { backgroundColor: d.color } : undefined}
                    >
                      Day {d.dayIndex}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Nested Parent Assignment (when inside a Day and not Plan B) */}
          {!sharedPreviewTrip && ownerDay && !place.isPlanB && (() => {
            const hierarchy = buildDayHierarchy(ownerDay.items);
            const ownChildren = hierarchy.childrenByParent.get(place.id) ?? [];
            const eligibleParents = hierarchy.topLevelMain.filter(
              (p) => p.id !== place!.id
            );
            if (ownChildren.length === 0 && eligibleParents.length === 0) {
              return null;
            }
            return (
              <div className="p-3 rounded-xl border border-indigo-200/70 bg-indigo-50/40 space-y-1.5">
                <label className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <FolderTree className="w-3.5 h-3.5 text-indigo-600" />
                  嵌套归属（所属父地点）
                </label>
                {ownChildren.length > 0 ? (
                  <p className="text-[11px] text-slate-500">
                    当前地点下已有 {ownChildren.length} 个子地点，如需设为其他地点的子地点请先移出子地点。
                  </p>
                ) : (
                  <>
                    <select
                      data-testid="drawer-parent-select"
                      value={place.parentId ?? ''}
                      onChange={(e) =>
                        setPlaceParent(
                          ownerDay!.id,
                          place!.id,
                          e.target.value ? e.target.value : null
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">独立地点（顶级主行程）</option>
                      {eligibleParents.map((p) => (
                        <option key={p.id} value={p.id}>
                          挂在「{p.name}」下作为子地点
                        </option>
                      ))}
                    </select>
                    <p className="text-[10.5px] text-slate-500">
                      设为子地点后将缩进显示在父地点下方（编号如 3-1、3-2），删除父地点时会自动提升保留。
                    </p>
                  </>
                )}
              </div>
            );
          })()}

          {/* Category */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1.5">
              地点分类
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(CATEGORY_META) as PlaceCategory[]).map((cat) => {
                const meta = CATEGORY_META[cat];
                const active = place!.category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => updatePlace(place!.id, { category: cat })}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl border text-xs font-medium transition cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-800 shadow-2xs'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Plan B Switch (only when assigned to a Day) */}
          {inDayLabel && (
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/80">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-indigo-500" />
                  设为备选替补位（Plan B）
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  不参与主路线连线、顺序编号及当日总耗时统计，地图呈虚线半透明
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={place.isPlanB}
                onClick={() => togglePlanB(place!.id)}
                className={`relative w-10 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                  place.isPlanB ? 'bg-indigo-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white shadow-sm transform transition-transform mt-1 ${
                    place.isPlanB ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Stay Minutes */}
          <div>
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              预计停留时长（分钟）
            </label>
            <div className="flex items-center gap-1.5 flex-wrap mb-2">
              {STAY_PRESETS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() =>
                    updatePlace(place!.id, { stayMinutes: mins })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer tabular-nums ${
                    place!.stayMinutes === mins
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
            <input
              type="number"
              min={5}
              max={1440}
              step={5}
              value={place.stayMinutes}
              onChange={(e) =>
                updatePlace(place!.id, {
                  stayMinutes: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 tabular-nums focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Booking Status */}
          <div>
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1.5">
              <CalendarCheck className="w-3.5 h-3.5 text-slate-400" />
              预约 / 购票状态
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(BOOKING_STATUS_META) as BookingStatus[]).map(
                (st) => {
                  const active = place!.bookingStatus === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() =>
                        updatePlace(place!.id, { bookingStatus: st })
                      }
                      className={`py-1.5 px-2 rounded-xl border text-xs font-medium transition cursor-pointer ${
                        active
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {BOOKING_STATUS_META[st].label}
                    </button>
                  );
                }
              )}
            </div>
          </div>

          {/* Cost & Currency */}
          <div>
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1.5">
              <Wallet className="w-3.5 h-3.5 text-slate-400" />
              预计花销（支持多币种自动折算）
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                step="any"
                value={place.cost || ''}
                onChange={(e) =>
                  updatePlace(place!.id, {
                    cost: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                placeholder="0"
                className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 tabular-nums focus:outline-none focus:border-indigo-500"
              />
              <select
                value={place.currency}
                onChange={(e) =>
                  updatePlace(place!.id, {
                    currency: e.target.value as CurrencyCode,
                  })
                }
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-medium"
              >
                {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((c) => (
                  <option key={c} value={c}>
                    {c} ({CURRENCY_META[c].symbol})
                  </option>
                ))}
              </select>
            </div>
            {place.cost > 0 && place.currency !== trip.baseCurrency && (
              <div className="mt-1 text-[11px] text-emerald-700 tabular-nums">
                按当前汇率折算 ≈ {baseSymbol}
                {converted.toFixed(1)} {trip.baseCurrency}
              </div>
            )}
          </div>

          {/* Opening Hours Note */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              营业时间 / 闭馆日备注
            </label>
            <input
              type="text"
              value={place.openingHoursNote}
              onChange={(e) =>
                updatePlace(place!.id, { openingHoursNote: e.target.value })
              }
              placeholder="如：10:00-20:00，周一休馆"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* External URL */}
          <div>
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              攻略 / 官网 / 订票链接
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={place.externalUrl}
                onChange={(e) =>
                  updatePlace(place!.id, { externalUrl: e.target.value })
                }
                placeholder="https://..."
                className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500"
              />
              {place.externalUrl && (
                <a
                  href={place.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-indigo-50 text-indigo-600 hover:bg-indigo-100 shrink-0"
                  title="打开链接"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>

          {/* Note Cards Editor (shown when opened directly from list; when opened from full-screen Detail Page, edit cards directly on the Detail Page) */}
          {viewingPlaceId === place.id ? (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-500">
              备注卡片与购物清单已移至「地点详情页」直接记事本式编辑与逐行勾划，点下方「完成」即可返回详情页继续操作。
            </div>
          ) : (
            <NoteCardsEditor
              cards={getPlaceNoteCards(place)}
              readOnly={Boolean(sharedPreviewTrip)}
              onChange={(nextCards) =>
                updatePlace(place!.id, { noteCards: nextCards })
              }
            />
          )}

          {/* Coordinates */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              精准经纬度（WGS84）
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-[10px] text-slate-400 block mb-0.5">
                  纬度 Latitude
                </span>
                <input
                  type="number"
                  step="0.000001"
                  value={place.lat}
                  onChange={(e) => {
                    const v = Number.parseFloat(e.target.value);
                    if (Number.isFinite(v) && v >= -90 && v <= 90) {
                      updatePlace(place!.id, { lat: v });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-[11px] tabular-nums"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block mb-0.5">
                  经度 Longitude
                </span>
                <input
                  type="number"
                  step="0.000001"
                  value={place.lng}
                  onChange={(e) => {
                    const v = Number.parseFloat(e.target.value);
                    if (Number.isFinite(v) && v >= -180 && v <= 180) {
                      updatePlace(place!.id, { lng: v });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-[11px] tabular-nums"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between shrink-0 safe-bottom">
          <button
            type="button"
            onClick={() => {
              deletePlace(place!.id);
              openPlaceDrawer(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            删除此地点
          </button>

          <button
            type="button"
            onClick={() => openPlaceDrawer(null)}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white shadow-xs transition cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
