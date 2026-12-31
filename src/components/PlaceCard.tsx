import React, { useEffect, useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  GripVertical,
  Clock,
  Pencil,
  Trash2,
  Plus,
  ExternalLink,
  CalendarCheck,
  CalendarClock,
  Layers,
  ArrowUpCircle,
  ChevronDown,
  ChevronUp,
  Landmark,
  Utensils,
  BedDouble,
  ShoppingBag,
  TrainFront,
  MapPin,
  ShoppingCart,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  BOOKING_STATUS_META,
  CATEGORY_META,
  CURRENCY_META,
  DayPlan,
  NOTE_CARD_KIND_META,
  PlaceCategory,
  PlaceItem,
} from '../types/trip';
import { convertToBaseCurrency, formatDuration } from '../utils/geo';
import { getPlaceNoteSummary } from '../utils/noteCards';
import {
  getAppleMapsPlaceUrl,
  getGoogleMapsPlaceUrl,
  getNaverMapSearchUrl,
} from '../utils/externalMaps';
import { NoteCardKindIcon, NoteCardsInlineList } from './NoteCardsSection';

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

interface PlaceCardProps {
  place: PlaceItem;
  containerId: string;
  variant: 'day' | 'wishlist';
  dayColor?: string;
  seqNumber?: number;
  quickAddDay?: DayPlan;
  isOverlay?: boolean;
}

export const PlaceCard: React.FC<PlaceCardProps> = ({
  place,
  containerId,
  variant,
  dayColor = '#4F46E5',
  seqNumber,
  quickAddDay,
  isOverlay = false,
}) => {
  const trip = useActiveTrip();
  const sharedPreviewTrip = useTripStore((s) => s.sharedPreviewTrip);

  const selectedPlaceId = useTripStore((s) => s.selectedPlaceId);
  const scrollToPlaceRequest = useTripStore((s) => s.scrollToPlaceRequest);
  const selectPlaceFromList = useTripStore((s) => s.selectPlaceFromList);
  const openPlaceDrawer = useTripStore((s) => s.openPlaceDrawer);
  const updatePlace = useTripStore((s) => s.updatePlace);
  const deletePlace = useTripStore((s) => s.deletePlace);
  const togglePlanB = useTripStore((s) => s.togglePlanB);
  const moveWishlistToDay = useTripStore((s) => s.moveWishlistToDay);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [notesExpanded, setNotesExpanded] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: place.id,
    data: {
      type: 'place',
      containerId,
      place,
    },
    disabled: isOverlay,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // Scroll card into view when user clicks its marker on the map
  useEffect(() => {
    if (
      !isOverlay &&
      scrollToPlaceRequest &&
      scrollToPlaceRequest.placeId === place.id
    ) {
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashing(true);
      const t = window.setTimeout(() => setFlashing(false), 1200);
      return () => window.clearTimeout(t);
    }
  }, [scrollToPlaceRequest, place.id, isOverlay]);

  const setCombinedRef = (node: HTMLDivElement | null) => {
    setNodeRef(node);
    cardRef.current = node;
  };

  const isSelected = selectedPlaceId === place.id;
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
  const noteSummary = getPlaceNoteSummary(place);

  const handleToggleShoppingDone = (cardId: string) => {
    if (sharedPreviewTrip) return;
    const nextCards = noteSummary.cards.map((c) =>
      c.id === cardId && c.kind === 'shopping' ? { ...c, done: !c.done } : c
    );
    updatePlace(place.id, { noteCards: nextCards });
  };

  return (
    <div
      ref={setCombinedRef}
      style={style}
      data-place-card-id={place.id}
      onClick={() => {
        if (!isOverlay) selectPlaceFromList(place.id);
      }}
      onDoubleClick={(e) => {
        if (isOverlay) return;
        e.stopPropagation();
        openPlaceDrawer(place.id);
      }}
      className={`group relative rounded-xl border transition-all select-none ${
        isOverlay
          ? 'bg-white border-indigo-400 shadow-2xl ring-2 ring-indigo-500/20 rotate-[0.5deg]'
          : isDragging
            ? 'opacity-35 border-indigo-300 bg-indigo-50/40'
            : place.isPlanB && variant === 'day'
              ? isSelected
                ? 'bg-slate-50 border-dashed border-indigo-400 ring-2 ring-indigo-500/15 shadow-xs'
                : 'bg-slate-50/80 border-dashed border-slate-300 hover:border-slate-400'
              : isSelected
                ? 'bg-white border-indigo-400 ring-2 ring-indigo-500/15 shadow-sm'
                : 'bg-white border-slate-200/90 hover:border-slate-300 hover:shadow-xs'
      } ${flashing ? 'card-highlight-flash' : ''}`}
    >
      <div className="flex items-start gap-2 p-2 sm:p-2.5">
        {/* Drag Handle + Sequence/PlanB/Category Marker */}
        <div className="flex items-center gap-1 pt-0.5 shrink-0">
          <button
            type="button"
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            aria-label="拖拽排序"
            title="按住拖拽排序或跨天移动"
            className="p-0.5 -ml-1 rounded text-slate-300 hover:text-slate-600 hover:bg-slate-100 cursor-grab active:cursor-grabbing touch-none"
          >
            <GripVertical className="w-4 h-4" />
          </button>

          {variant === 'day' ? (
            place.isPlanB ? (
              <span
                className="w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 bg-white"
                style={{
                  border: `2px dashed ${dayColor}`,
                  color: dayColor,
                }}
                title="备选替补位（Plan B）"
              >
                B
              </span>
            ) : (
              <span
                className="w-6 h-6 rounded-full text-[11px] font-bold text-white flex items-center justify-center shrink-0 shadow-xs tabular-nums"
                style={{ backgroundColor: dayColor }}
              >
                {seqNumber}
              </span>
            )
          ) : (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 ml-0.5"
              style={{ backgroundColor: cat.color }}
            />
          )}
        </div>

        {/* Main Content */}
        <div className="flex-1 min-w-0">
          {/* Title Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4
                  className={`text-[13px] font-semibold leading-snug truncate ${
                    place.isPlanB && variant === 'day'
                      ? 'text-slate-600'
                      : 'text-slate-900'
                  }`}
                >
                  {place.name}
                </h4>
                <span
                  className={`inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${cat.bgClass} ${cat.textClass}`}
                >
                  <CategoryIcon className="w-2.5 h-2.5 shrink-0" />
                  {cat.label}
                </span>
                {place.isPlanB && variant === 'day' && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 border border-dashed border-slate-400/70 shrink-0">
                    备选 Plan B
                  </span>
                )}
              </div>

              {place.localName && (
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  {place.localName}
                </div>
              )}
            </div>

            {/* Quick Action Icons */}
            <div
              className="flex items-center gap-0.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {variant === 'wishlist' && quickAddDay && (
                <button
                  type="button"
                  onClick={() => moveWishlistToDay(place.id, quickAddDay.id)}
                  className="flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium text-white shadow-xs transition hover:opacity-90 cursor-pointer mr-0.5"
                  style={{ backgroundColor: quickAddDay.color }}
                  title={`加入 Day ${quickAddDay.dayIndex}`}
                >
                  <Plus className="w-3 h-3" />
                  D{quickAddDay.dayIndex}
                </button>
              )}

              {variant === 'day' && (
                <button
                  type="button"
                  onClick={() => togglePlanB(place.id)}
                  title={
                    place.isPlanB
                      ? '转为主行程站点（恢复连线与耗时统计）'
                      : '设为备选 (Plan B)，不参与主连线和耗时统计'
                  }
                  className={`flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    place.isPlanB
                      ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                      : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {place.isPlanB ? (
                    <>
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">转主行程</span>
                    </>
                  ) : (
                    <>
                      <Layers className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">备选</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => openPlaceDrawer(place.id)}
                title="编辑地点详情"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => deletePlace(place.id)}
                title="删除地点"
                className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Metadata Badges Row */}
          <div className="mt-1 sm:mt-1.5 flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3 h-3 text-slate-400" />
              {formatDuration(place.stayMinutes)}
            </span>

            {place.bookingStatus !== 'none' && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium ${booking.badgeClass}`}
              >
                {place.bookingStatus === 'booked' ? (
                  <CalendarCheck className="w-3 h-3" />
                ) : (
                  <CalendarClock className="w-3 h-3" />
                )}
                {booking.label}
              </span>
            )}

            {place.cost > 0 && (
              <span className="inline-flex items-center gap-1 tabular-nums text-slate-600 font-medium">
                {origSymbol}
                {place.cost.toLocaleString()} {place.currency}
                {place.currency !== trip.baseCurrency && (
                  <span className="text-[10px] font-normal text-slate-400">
                    (≈{baseSymbol}
                    {Math.round(convertedCost).toLocaleString()})
                  </span>
                )}
              </span>
            )}
          </div>

          {/* Opening hours + Collapsed Note Cards Summary / Expanded Cards (applies to BOTH day & wishlist!) */}
          {(place.openingHoursNote || noteSummary.totalCards > 0) && (
            <div className="mt-1.5 space-y-1 text-[11px] text-slate-500">
              {place.openingHoursNote && (
                <div className="truncate text-slate-500">
                  <span className="text-slate-400">营业：</span>
                  {place.openingHoursNote}
                </div>
              )}

              {noteSummary.totalCards > 0 && noteSummary.firstCard && (
                <div>
                  <button
                    type="button"
                    data-testid="place-note-summary"
                    aria-expanded={notesExpanded}
                    onClick={(e) => {
                      e.stopPropagation();
                      setNotesExpanded((v) => !v);
                    }}
                    className={`w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border text-left transition cursor-pointer ${
                      notesExpanded
                        ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900'
                        : 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/80 text-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span
                        className={`shrink-0 ${
                          NOTE_CARD_KIND_META[noteSummary.firstCard.kind].iconClass
                        }`}
                      >
                        <NoteCardKindIcon
                          kind={noteSummary.firstCard.kind}
                          className="w-3 h-3"
                        />
                      </span>
                      <span className="truncate text-[11px] leading-snug">
                        {noteSummary.firstCard.title.trim()
                          ? `${noteSummary.firstCard.title.trim()} · ${noteSummary.firstLine}`
                          : noteSummary.firstLine}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {noteSummary.shoppingTotal > 0 && (
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium tabular-nums ${
                            noteSummary.shoppingDone === noteSummary.shoppingTotal
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-pink-100/80 text-pink-700'
                          }`}
                        >
                          <ShoppingCart className="w-2.5 h-2.5" />
                          {noteSummary.shoppingDone}/{noteSummary.shoppingTotal}
                        </span>
                      )}
                      <span
                        data-testid="place-note-count-badge"
                        className="px-1.5 py-0.2 rounded bg-white border border-slate-200/80 text-[10px] font-semibold text-slate-600 tabular-nums"
                      >
                        {noteSummary.totalCards} 张备注
                      </span>
                      {notesExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {notesExpanded && (
                    <NoteCardsInlineList
                      cards={noteSummary.cards}
                      readOnly={Boolean(sharedPreviewTrip)}
                      onToggleShoppingDone={handleToggleShoppingDone}
                      onOpenEditor={() => openPlaceDrawer(place.id)}
                      onCollapse={() => setNotesExpanded(false)}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* External Maps Quick Launch Row */}
          <div
            className="mt-1.5 sm:mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              <a
                href={getGoogleMapsPlaceUrl(place.lat, place.lng)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-[10px] font-medium text-slate-600 transition"
              >
                Google
                <ExternalLink className="w-2.5 h-2.5 opacity-70" />
              </a>
              <a
                href={getNaverMapSearchUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-[10px] font-medium text-slate-600 transition"
              >
                Naver
                <ExternalLink className="w-2.5 h-2.5 opacity-70" />
              </a>
              <a
                href={getAppleMapsPlaceUrl(place)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 hover:text-slate-900 text-[10px] font-medium text-slate-600 transition"
              >
                Apple
                <ExternalLink className="w-2.5 h-2.5 opacity-70" />
              </a>
              {place.externalUrl && (
                <a
                  href={place.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-[10px] font-medium text-indigo-700 transition"
                >
                  攻略/订票
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>

            {place.isPlanB && variant === 'day' && (
              <span className="text-[10px] text-slate-400">
                不计入主路线与总时长
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
