import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpCircle,
  BedDouble,
  CalendarCheck,
  CalendarClock,
  Car,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Footprints,
  Globe,
  Landmark,
  Layers,
  MapPin,
  Navigation,
  Pencil,
  Plane,
  ShoppingBag,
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
  TransitMode,
} from '../types/trip';
import {
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
} from '../utils/geo';
import { getPlaceNoteCards } from '../utils/noteCards';
import {
  getAppleMapsDirectionsUrl,
  getAppleMapsPlaceUrl,
  getGoogleMapsDirectionsUrl,
  getGoogleMapsPlaceUrl,
  getNaverMapDirectionsUrl,
  getNaverMapSearchUrl,
} from '../utils/externalMaps';
import { NoteCardsEditor } from './NoteCardsSection';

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

const TRANSIT_ICONS: Record<TransitMode, React.FC<{ className?: string }>> = {
  walk: Footprints,
  transit: TrainFront,
  drive: Car,
  flight: Plane,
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
  const selectPlaceFromList = useTripStore((s) => s.selectPlaceFromList);

  const [copiedLocal, setCopiedLocal] = useState(false);

  // Esc closes Detail Page only when edit drawer isn't currently layered on top
  useEffect(() => {
    if (!viewingPlaceId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingPlaceId) {
        openPlaceDetail(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingPlaceId, editingPlaceId, openPlaceDetail]);

  if (!viewingPlaceId) return null;

  // Locate place & context (Day, sequence number, next main stop)
  let place: PlaceItem | undefined;
  let ownerDay: DayPlan | null = null;
  let seqNumber: number | undefined;
  let nextMain: PlaceItem | undefined;
  let nextSeqNumber: number | undefined;

  place = trip.wishlist.find((p) => p.id === viewingPlaceId);
  if (!place) {
    for (const day of trip.days) {
      const found = day.items.find((p) => p.id === viewingPlaceId);
      if (found) {
        place = found;
        ownerDay = day;
        if (!found.isPlanB) {
          const mainItems = day.items.filter((i) => !i.isPlanB);
          const idx = mainItems.findIndex((i) => i.id === found.id);
          if (idx >= 0) {
            seqNumber = idx + 1;
            if (idx < mainItems.length - 1) {
              nextMain = mainItems[idx + 1];
              nextSeqNumber = idx + 2;
            }
          }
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
  const TransitIcon = transit ? TRANSIT_ICONS[transit.mode] : null;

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
              ) : (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold text-white shadow-2xs truncate"
                  style={{ backgroundColor: ownerDay.color }}
                >
                  Day {ownerDay.dayIndex} · #{seqNumber}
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
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700 font-medium tabular-nums">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                停留 {formatDuration(place.stayMinutes)}
              </span>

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

          {/* 2. Place-Level Navigation Section (Google / Naver / Apple) */}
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

          {/* 3. Notebook-Style Note Cards Section (full CRUD + live line-by-line shopping checklist) */}
          <section className="space-y-2">
            <NoteCardsEditor
              cards={noteCards}
              readOnly={isReadOnly}
              onChange={(nextCards) =>
                updatePlace(place!.id, { noteCards: nextCards })
              }
            />
          </section>

          {/* 4. Transit to Next Stop Section (when applicable) */}
          {transit && nextMain && TransitIcon && (
            <section
              data-testid="detail-transit-section"
              className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-semibold shrink-0">
                    <TransitIcon className="w-3.5 h-3.5" />
                    {TRANSIT_MODE_META[transit.mode].label}
                  </span>
                  <span className="text-xs font-semibold text-slate-800 truncate">
                    → #{nextSeqNumber} {nextMain.name}
                  </span>
                </div>
                <span className="text-xs text-slate-500 tabular-nums shrink-0">
                  约 {formatDistance(transit.distanceMeters)} ·{' '}
                  <strong className="text-slate-700">
                    {transit.durationMinutes} 分钟
                  </strong>
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <a
                  href={getGoogleMapsDirectionsUrl(place, nextMain, transit.mode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="detail-transit-google-link"
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition"
                >
                  <Navigation className="w-3 h-3" />
                  Google
                </a>
                <a
                  href={getNaverMapDirectionsUrl(place, nextMain, transit.mode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="detail-transit-naver-link"
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-emerald-50/70 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold text-emerald-800 transition"
                >
                  <Navigation className="w-3 h-3" />
                  Naver 路线
                </a>
                <a
                  href={getAppleMapsDirectionsUrl(place, nextMain, transit.mode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="detail-transit-apple-link"
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-slate-50 hover:bg-slate-200/70 border border-slate-200 text-xs font-semibold text-slate-700 transition"
                >
                  <Navigation className="w-3 h-3" />
                  Apple
                </a>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 5. Bottom Action Bar */}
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

            {ownerDay && (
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
    </div>
  );
};
