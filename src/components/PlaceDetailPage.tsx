import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ArrowUpCircle,
  BedDouble,
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  Copy,
  CornerUpLeft,
  ExternalLink,
  FolderTree,
  Globe,
  Landmark,
  Layers,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  ShoppingBag,
  SlidersHorizontal,
  TrainFront,
  Trash2,
  Utensils,
  Wallet,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  BOOKING_STATUS_META,
  CATEGORY_META,
  CURRENCY_META,
  DayPlan,
  PlaceCategory,
  PlaceItem,
  TRANSIT_MODE_META,
} from '../types/trip';
import {
  buildDayHierarchy,
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
} from '../utils/geo';
import { getPlaceNoteCards, getPlaceNoteSummary } from '../utils/noteCards';
import { getTransitLegs } from '../utils/transitLegs';
import {
  getAppleMapsPlaceUrl,
  getGoogleMapsPlaceUrl,
  getLegNavigationUrls,
  getNaverMapSearchUrl,
} from '../utils/externalMaps';
import { NoteCardsEditor } from './NoteCardsSection';
import {
  TRANSIT_MODE_BADGE_CLASS,
  TransitModeIcon,
} from './TransitModeIcon';
import { TransitLegsModal } from './TransitLegsModal';

const CATEGORY_ICONS: Record<
  PlaceCategory,
  React.FC<{ className?: string }>
> = {
  attraction: Landmark,
  food: Utensils,
  hotel: BedDouble,
  shopping: ShoppingBag,
  transport: TrainFront,
  other: MapPin,
};

/**
 * Full-screen Place Detail Page (TriLex Excerpt-inspired notebook experience).
 * Mounted as a `fixed inset-0 z-40` layer over the intact map/timeline shell so
 * returning restores the exact scroll position, selected day, and bottom-sheet snap.
 */
export const PlaceDetailPage: React.FC = () => {
  const trip = useActiveTrip();
  const sharedPreviewTrip = useTripStore((s) => s.sharedPreviewTrip);
  const viewingPlaceId = useTripStore((s) => s.viewingPlaceId);
  const editingPlaceId = useTripStore((s) => s.editingPlaceId);
  const openPlaceDetail = useTripStore((s) => s.openPlaceDetail);
  const openPlaceDrawer = useTripStore((s) => s.openPlaceDrawer);
  const updatePlace = useTripStore((s) => s.updatePlace);
  const deletePlace = useTripStore((s) => s.deletePlace);
  const togglePlanB = useTripStore((s) => s.togglePlanB);
  const setPlaceParent = useTripStore((s) => s.setPlaceParent);
  const reorderChildPlace = useTripStore((s) => s.reorderChildPlace);
  const selectPlaceFromList = useTripStore((s) => s.selectPlaceFromList);

  const [copiedLocal, setCopiedLocal] = useState(false);
  const [legsModalOpen, setLegsModalOpen] = useState(false);
  const [attachChildId, setAttachChildId] = useState('');

  // Esc closes Detail Page only when edit drawer & legs modal aren't layered on top
  useEffect(() => {
    if (!viewingPlaceId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingPlaceId && !legsModalOpen) {
        openPlaceDetail(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingPlaceId, editingPlaceId, legsModalOpen, openPlaceDetail]);

  useEffect(() => {
    setAttachChildId('');
    setLegsModalOpen(false);
  }, [viewingPlaceId]);

  if (!viewingPlaceId) return null;

  // Locate place & hierarchy context (Day, hierarchical seqLabel, parent, children, next stop)
  let place: PlaceItem | undefined;
  let ownerDay: DayPlan | null = null;
  let seqLabel: string | undefined;
  let parentPlace: PlaceItem | undefined;
  let childPlaces: PlaceItem[] = [];
  let nextMain: PlaceItem | undefined;
  let nextSeqLabel: string | undefined;
  let nextIsSibling = false;
  let attachablePlaces: PlaceItem[] = [];

  place = trip.wishlist.find((p) => p.id === viewingPlaceId);
  if (!place) {
    for (const day of trip.days) {
      const found = day.items.find((p) => p.id === viewingPlaceId);
      if (found) {
        place = found;
        ownerDay = day;
        const hierarchy = buildDayHierarchy(day.items);
        seqLabel = hierarchy.seqLabelById.get(found.id);
        parentPlace = hierarchy.parentById.get(found.id);
        childPlaces = hierarchy.childrenByParent.get(found.id) ?? [];
        const nextInfo = hierarchy.nextTargetById.get(found.id);
        if (nextInfo) {
          nextMain = nextInfo.target;
          nextSeqLabel = nextInfo.label;
          nextIsSibling = nextInfo.isSibling;
        }
        // Eligible top-level main stops in the same day that could be nested under this place
        if (!found.isPlanB && !parentPlace) {
          attachablePlaces = hierarchy.topLevelMain.filter(
            (candidate) =>
              candidate.id !== found.id &&
              (hierarchy.childrenByParent.get(candidate.id)?.length ?? 0) === 0
          );
        }
        break;
      }
    }
  }

  if (!place) return null;

  const isReadOnly = Boolean(sharedPreviewTrip);
  const cat = CATEGORY_META[place.category];
  const CategoryIcon = CATEGORY_ICONS[place.category];
  const booking = BOOKING_STATUS_META[place.bookingStatus];
  const origSymbol = CURRENCY_META[place.currency].symbol;
  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;
  const convertedCost = convertToBaseCurrency(
    place.cost,
    place.currency,
    trip.exchangeRates
  );
  const noteCards = getPlaceNoteCards(place);
  const transit = !place.isPlanB && nextMain ? place.transitToNext : undefined;
  const transitLegs =
    transit && nextMain ? getTransitLegs(transit, place, nextMain) : [];
  const childrenStaySum = childPlaces.reduce(
    (sum, c) => sum + (c.stayMinutes || 0),
    0
  );

  const handleCopyLocalName = async () => {
    const text = place!.localName || place!.name;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLocal(true);
      window.setTimeout(() => setCopiedLocal(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleLocateOnMap = () => {
    selectPlaceFromList(place!.id);
    openPlaceDetail(null);
  };

  const handleDelete = () => {
    if (isReadOnly) return;
    deletePlace(place!.id);
    openPlaceDetail(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${place.name} 地点详情`}
      data-testid="place-detail-page"
      className="no-print fixed inset-0 z-40 flex flex-col bg-slate-50 overflow-hidden"
    >
      {/* Top Sticky Sub-Navigation Bar (outer .safe-top never overridden by inner padding on iOS PWA) */}
      <header className="safe-top shrink-0 bg-white/95 backdrop-blur-md border-b border-slate-200 z-10">
        <div className="px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="place-detail-back-btn"
              onClick={() => openPlaceDetail(null)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition active:scale-95 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回
            </button>

            {ownerDay ? (
              place.isPlanB ? (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white truncate"
                  style={{
                    border: `1.5px dashed ${ownerDay.color}`,
                    color: ownerDay.color,
                  }}
                >
                  Day {ownerDay.dayIndex} · 备选 Plan B
                </span>
              ) : parentPlace ? (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white truncate"
                  style={{
                    border: `1.5px solid ${ownerDay.color}`,
                    color: ownerDay.color,
                  }}
                >
                  Day {ownerDay.dayIndex} · #{seqLabel}
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold text-white shadow-2xs truncate"
                  style={{ backgroundColor: ownerDay.color }}
                >
                  Day {ownerDay.dayIndex} · #{seqLabel}
                </span>
              )
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 text-[11px] font-semibold shrink-0">
                待选池 Wishlist
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleLocateOnMap}
              title="回到地图并定位此地点"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 text-xs font-medium transition cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">看地图</span>
            </button>

            {!isReadOnly && (
              <button
                type="button"
                data-testid="place-detail-header-edit-btn"
                onClick={() => openPlaceDrawer(place!.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                编辑信息
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Notebook Detail Body */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto w-full px-3.5 sm:px-5 py-4 space-y-4 pb-8">
          {sharedPreviewTrip && (
            <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-800">
              当前处于好友分享预览模式（只读）。返回后点击顶部「保存到我的行程」即可自由编辑与勾划清单。
            </div>
          )}

          {/* Parent Back-Link Banner (when viewing a nested sub-place) */}
          {parentPlace && ownerDay && (
            <div
              data-testid="detail-parent-banner"
              className="flex items-center justify-between gap-2 flex-wrap p-3 rounded-2xl bg-indigo-50/75 border border-indigo-200/80"
            >
              <button
                type="button"
                data-testid="detail-back-to-parent-btn"
                onClick={() => openPlaceDetail(parentPlace!.id)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-800 hover:text-indigo-950 cursor-pointer min-w-0"
              >
                <FolderTree className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="truncate">
                  返回父地点：{parentPlace.name}
                </span>
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  data-testid="detail-promote-child-btn"
                  onClick={() => setPlaceParent(ownerDay!.id, place!.id, null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-200 text-[11px] font-semibold text-indigo-700 transition cursor-pointer shrink-0"
                >
                  <CornerUpLeft className="w-3 h-3" />
                  移出为独立地点
                </button>
              )}
            </div>
          )}

          {/* 1. Place Header Info Card */}
          <section className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug break-words min-w-0">
                  {place.name}
                </h1>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold shrink-0 ${cat.bgClass} ${cat.textClass}`}
                >
                  <CategoryIcon className="w-3 h-3" />
                  {cat.label}
                </span>
              </div>

              {place.localName && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="text-xs text-slate-500 break-words min-w-0">
                    {place.localName}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyLocalName}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-medium text-slate-600 transition cursor-pointer shrink-0"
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
                </div>
              )}
            </div>

            {/* Key Metadata Badges */}
            <div className="flex items-center gap-2 flex-wrap text-xs">
              {childPlaces.length > 0 ? (
                <span
                  data-testid="detail-parent-stay-rollup"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200/70 font-semibold tabular-nums"
                >
                  <Clock className="w-3.5 h-3.5 text-indigo-500" />
                  总停留 {formatDuration(place.stayMinutes + childrenStaySum)}
                  <span className="text-[11px] font-normal text-indigo-600/85">
                    (自身 {formatDuration(place.stayMinutes)} +{' '}
                    {childPlaces.length} 子地点{' '}
                    {formatDuration(childrenStaySum)})
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700 font-medium tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  停留 {formatDuration(place.stayMinutes)}
                </span>
              )}

              {place.cost > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200/70 font-semibold tabular-nums">
                  <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                  {origSymbol}
                  {place.cost.toLocaleString()} {place.currency}
                  {place.currency !== trip.baseCurrency && (
                    <span className="text-[11px] font-normal text-emerald-700/80">
                      (≈{baseSymbol}
                      {Math.round(convertedCost).toLocaleString()})
                    </span>
                  )}
                </span>
              )}

              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium ${booking.badgeClass}`}
              >
                {place.bookingStatus === 'booked' ? (
                  <CalendarCheck className="w-3.5 h-3.5" />
                ) : (
                  <CalendarClock className="w-3.5 h-3.5" />
                )}
                {booking.label}
              </span>

              {ownerDay && (
                <span className="text-[11px] text-slate-400 truncate max-w-full">
                  {ownerDay.title}
                </span>
              )}
            </div>

            {/* Opening Hours & External Link */}
            {(place.openingHoursNote || place.externalUrl) && (
              <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
                {place.openingHoursNote && (
                  <div className="text-slate-600 leading-relaxed break-words">
                    <span className="font-semibold text-slate-500">
                      开放时间：
                    </span>
                    {place.openingHoursNote}
                  </div>
                )}

                {place.externalUrl && (
                  <div>
                    <a
                      href={place.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium transition"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      打开攻略 / 订票链接
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. Nested Sub-Places Section (for top-level main places in a day) */}
          {ownerDay &&
            !place.isPlanB &&
            !parentPlace &&
            (childPlaces.length > 0 ||
              (!isReadOnly && attachablePlaces.length > 0)) && (
              <section
                data-testid="detail-children-section"
                className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <FolderTree className="w-4 h-4 text-indigo-600" />
                    <span>子地点 ({childPlaces.length})</span>
                  </div>
                  {childPlaces.length > 0 && (
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      子地点停留合计 {formatDuration(childrenStaySum)}
                    </span>
                  )}
                </div>

                {childPlaces.length > 0 && (
                  <div className="space-y-1.5">
                    {childPlaces.map((child, idx) => {
                      const childNote = getPlaceNoteSummary(child);
                      const childLabel = `${seqLabel}-${idx + 1}`;
                      return (
                        <div
                          key={child.id}
                          data-testid={`detail-child-row-${child.id}`}
                          className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50/50 border border-slate-200/80 transition"
                        >
                          <button
                            type="button"
                            onClick={() => openPlaceDetail(child.id)}
                            className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <span
                              className="min-w-[30px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center bg-white shrink-0 tabular-nums"
                              style={{
                                border: `1.5px solid ${ownerDay!.color}`,
                                color: ownerDay!.color,
                              }}
                            >
                              {childLabel}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-800 truncate">
                                {child.name}
                              </div>
                              <div className="text-[10.5px] text-slate-400 flex items-center gap-2">
                                <span>
                                  停留 {formatDuration(child.stayMinutes)}
                                </span>
                                {childNote.totalCards > 0 && (
                                  <span>{childNote.totalCards} 张备注</span>
                                )}
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          </button>

                          {!isReadOnly && (
                            <div className="flex items-center gap-0.5 shrink-0 border-l border-slate-200 pl-1.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() =>
                                  reorderChildPlace(ownerDay!.id, child.id, -1)
                                }
                                title="上移"
                                className="p-1 rounded text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === childPlaces.length - 1}
                                onClick={() =>
                                  reorderChildPlace(ownerDay!.id, child.id, 1)
                                }
                                title="下移"
                                className="p-1 rounded text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPlaceParent(ownerDay!.id, child.id, null)
                                }
                                title="移出为独立地点"
                                className="p-1 rounded text-slate-400 hover:text-indigo-700 cursor-pointer"
                              >
                                <CornerUpLeft className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Quick attach existing place in same day as child */}
                {!isReadOnly && attachablePlaces.length > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <select
                      data-testid="detail-attach-child-select"
                      value={attachChildId}
                      onChange={(e) => setAttachChildId(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">
                        选择当天其他地点归入为子地点...
                      </option>
                      {attachablePlaces.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!attachChildId}
                      data-testid="detail-attach-child-btn"
                      onClick={() => {
                        if (!attachChildId) return;
                        setPlaceParent(ownerDay!.id, attachChildId, place!.id);
                        setAttachChildId('');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold transition cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      归入
                    </button>
                  </div>
                )}
              </section>
            )}

          {/* 3. Place-Level Navigation Section (Google / Naver / Apple) */}
          <section className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-2">
            <div className="text-xs font-semibold text-slate-500">
              地图导航与评价（地点直达）
            </div>
            <div className="grid grid-cols-3 gap-2">
              <a
                href={getGoogleMapsPlaceUrl(place.lat, place.lng)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="detail-place-google-link"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition"
              >
                Google
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
              <a
                href={getNaverMapSearchUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="detail-place-naver-link"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-700 transition"
              >
                Naver
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
              <a
                href={getAppleMapsPlaceUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="detail-place-apple-link"
                className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-slate-50 hover:bg-slate-200/70 border border-slate-200 hover:border-slate-400 text-xs font-semibold text-slate-700 hover:text-slate-900 transition"
              >
                Apple
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            </div>
          </section>

          {/* 4. Notebook-Style Note Cards Section (full CRUD + live line-by-line shopping checklist) */}
          <section className="space-y-2">
            <NoteCardsEditor
              cards={noteCards}
              readOnly={isReadOnly}
              onChange={(nextCards) =>
                updatePlace(place!.id, { noteCards: nextCards })
              }
            />
          </section>

          {/* 5. Multi-Leg Transit to Next Stop Section */}
          {transit && nextMain && ownerDay && (
            <section
              data-testid="detail-transit-section"
              className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-400">
                    {nextIsSibling ? '前往下一子地点' : '下一段交通'}
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 truncate mt-0.5">
                    → #{nextSeqLabel} {nextMain.name}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    data-testid="detail-transit-total"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-semibold tabular-nums"
                  >
                    {transitLegs.length > 1
                      ? `${transitLegs.length}段 · 共${formatDuration(transit.durationMinutes)}`
                      : `共 ${formatDuration(transit.durationMinutes)}`}
                  </span>

                  {!isReadOnly && (
                    <button
                      type="button"
                      data-testid="detail-edit-legs-btn"
                      onClick={() => setLegsModalOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 text-[11px] font-semibold transition cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      编辑多段
                    </button>
                  )}
                </div>
              </div>

              {/* Per-Leg Cards */}
              <div className="space-y-2">
                {transitLegs.map((leg, idx) => {
                  const urls = getLegNavigationUrls(
                    leg,
                    idx,
                    transitLegs.length,
                    place!,
                    nextMain!
                  );
                  const isSingle = transitLegs.length === 1;
                  const badgeClass =
                    TRANSIT_MODE_BADGE_CLASS[leg.mode] ??
                    TRANSIT_MODE_BADGE_CLASS.transit;

                  return (
                    <div
                      key={leg.id}
                      data-testid={`detail-transit-leg-${idx}`}
                      className="rounded-xl border border-slate-200/85 bg-slate-50/70 p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {!isSingle && (
                            <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold shrink-0 ${badgeClass}`}
                          >
                            <TransitModeIcon
                              mode={leg.mode}
                              className="w-3.5 h-3.5"
                            />
                            {TRANSIT_MODE_META[leg.mode].label}
                          </span>
                        </div>

                        <div className="text-xs font-semibold text-slate-700 tabular-nums shrink-0">
                          {formatDuration(leg.durationMinutes)}
                          {leg.distanceMeters !== undefined &&
                            leg.distanceMeters > 0 && (
                              <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                                约 {formatDistance(leg.distanceMeters)}
                              </span>
                            )}
                        </div>
                      </div>

                      {/* From -> To names */}
                      <div className="flex items-center gap-1.5 text-xs text-slate-700 flex-wrap">
                        <span className="font-medium break-words">
                          {leg.fromName || place!.name}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-medium break-words">
                          {leg.toName || nextMain!.name}
                        </span>
                      </div>

                      {leg.note && (
                        <div className="text-[11px] text-slate-500 bg-white/80 rounded-lg px-2 py-1 border border-slate-200/70 break-words">
                          {leg.note}
                        </div>
                      )}

                      {/* Per-leg Route Navigation Buttons */}
                      <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                        <a
                          href={urls.google}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={
                            isSingle
                              ? 'detail-transit-google-link'
                              : `detail-leg-${idx}-google`
                          }
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-[11px] font-semibold text-slate-700 hover:text-blue-700 transition"
                        >
                          <Navigation className="w-3 h-3" />
                          Google
                        </a>
                        <a
                          href={urls.naver}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={
                            isSingle
                              ? 'detail-transit-naver-link'
                              : `detail-leg-${idx}-naver`
                          }
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-emerald-50/75 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-semibold text-emerald-800 transition"
                        >
                          <Navigation className="w-3 h-3" />
                          Naver 路线
                        </a>
                        <a
                          href={urls.apple}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={
                            isSingle
                              ? 'detail-transit-apple-link'
                              : `detail-leg-${idx}-apple`
                          }
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white hover:bg-slate-200/70 border border-slate-200 text-[11px] font-semibold text-slate-700 transition"
                        >
                          <Navigation className="w-3 h-3" />
                          Apple
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 6. Bottom Action Bar */}
      {!isReadOnly && (
        <footer className="safe-bottom shrink-0 bg-white border-t border-slate-200 px-3.5 py-2.5 z-10">
          <div className="max-w-2xl mx-auto flex items-center gap-2">
            <button
              type="button"
              data-testid="place-detail-edit-btn"
              onClick={() => openPlaceDrawer(place!.id)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-2xs transition cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              编辑地点
            </button>

            {ownerDay && !parentPlace && (
              <button
                type="button"
                data-testid="place-detail-planb-btn"
                onClick={() => togglePlanB(place!.id)}
                className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition cursor-pointer shrink-0 ${
                  place.isPlanB
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {place.isPlanB ? (
                  <>
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    转主行程
                  </>
                ) : (
                  <>
                    <Layers className="w-3.5 h-3.5" />
                    设为 Plan B
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              data-testid="place-detail-delete-btn"
              onClick={handleDelete}
              title="删除此地点"
              className="inline-flex items-center justify-center gap-1 py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200/80 text-rose-600 text-xs font-semibold transition cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              删除
            </button>
          </div>
        </footer>
      )}

      {/* Multi-Leg Transit Editor Modal */}
      {legsModalOpen && ownerDay && nextMain && (
        <TransitLegsModal
          open={legsModalOpen}
          onClose={() => setLegsModalOpen(false)}
          dayId={ownerDay.id}
          from={place}
          to={nextMain}
          initialLegs={transitLegs}
        />
      )}
    </div>
  );
};
