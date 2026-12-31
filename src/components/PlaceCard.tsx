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
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Landmark,
  Utensils,
  BedDouble,
  ShoppingBag,
  TrainFront,
  MapPin,
  ShoppingCart,
  FolderTree,
  CornerUpLeft,
  ArrowUp,
  ArrowDown,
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
import { NoteCardKindIcon } from './NoteCardsSection';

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
  seqLabel?: string;
  quickAddDay?: DayPlan;
  isOverlay?: boolean;
  /** Parent nesting metadata */
  nestedChildrenCount?: number;
  nestedChildrenNames?: string[];
  childrenTotalStayMinutes?: number;
  childrenExpanded?: boolean;
  onToggleChildren?: () => void;
  /** Child nesting metadata */
  isChild?: boolean;
  onPromoteFromParent?: () => void;
  onMoveChildOffset?: (delta: -1 | 1) => void;
  canMoveChildUp?: boolean;
  canMoveChildDown?: boolean;
}

export const PlaceCard: React.FC<PlaceCardProps> = ({
  place,
  containerId,
  variant,
  dayColor = '#4F46E5',
  seqNumber,
  seqLabel,
  quickAddDay,
  isOverlay = false,
  nestedChildrenCount = 0,
  nestedChildrenNames = [],
  childrenTotalStayMinutes = 0,
  childrenExpanded = true,
  onToggleChildren,
  isChild = false,
  onPromoteFromParent,
  onMoveChildOffset,
  canMoveChildUp = false,
  canMoveChildDown = false,
}) => {
  const trip = useActiveTrip();

  const selectedPlaceId = useTripStore((s) => s.selectedPlaceId);
  const scrollToPlaceRequest = useTripStore((s) => s.scrollToPlaceRequest);
  const selectPlaceFromList = useTripStore((s) => s.selectPlaceFromList);
  const openPlaceDetail = useTripStore((s) => s.openPlaceDetail);
  const openPlaceDrawer = useTripStore((s) => s.openPlaceDrawer);
  const deletePlace = useTripStore((s) => s.deletePlace);
  const togglePlanB = useTripStore((s) => s.togglePlanB);
  const moveWishlistToDay = useTripStore((s) => s.moveWishlistToDay);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [flashing, setFlashing] = useState(false);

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

  const displaySeq =
    seqLabel ?? (seqNumber !== undefined ? String(seqNumber) : undefined);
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
  const hasChildren = nestedChildrenCount > 0;
  const combinedStayMinutes = place.stayMinutes + childrenTotalStayMinutes;

  // Compact slim layout specifically for nested sub-place cards (code-indent feel, minimal vertical height)
  if (isChild && variant === 'day') {
    const showCompactSubRow =
      noteSummary.totalCards > 0 ||
      place.cost > 0 ||
      place.bookingStatus !== 'none';

    return (
      <div
        ref={setCombinedRef}
        style={style}
        data-place-card-id={place.id}
        data-is-child="true"
        data-seq-label={displaySeq ?? ''}
        onClick={() => {
          if (!isOverlay) openPlaceDetail(place.id);
        }}
        className={`group relative rounded-xl border transition-all select-none cursor-pointer px-2.5 py-2 ${
          isOverlay
            ? 'bg-white border-indigo-400 shadow-2xl ring-2 ring-indigo-500/20'
            : isDragging
              ? 'opacity-35 border-indigo-300 bg-indigo-50/40'
              : isSelected
                ? 'bg-indigo-50/50 border-indigo-400 ring-1 ring-indigo-500/20 shadow-2xs'
                : 'bg-slate-50/85 border-slate-200/85 hover:bg-white hover:border-slate-300'
        } ${flashing ? 'card-highlight-flash' : ''}`}
      >
        {/* Slim Primary Row */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            aria-label="拖拽排序"
            title="按住拖拽调整子地点顺序"
            className="p-0.5 -ml-1 rounded text-slate-300 hover:text-slate-600 cursor-grab active:cursor-grabbing touch-none shrink-0"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>

          <span
            data-testid={`place-seq-badge-${place.id}`}
            className="min-w-[28px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 bg-white tabular-nums"
            style={{
              border: `1.5px solid ${dayColor}`,
              color: dayColor,
            }}
            title={`子地点 #${displaySeq}`}
          >
            {displaySeq}
          </span>

          <h4 className="text-[12.5px] font-semibold text-slate-800 leading-snug truncate min-w-0 flex-1">
            {place.name}
          </h4>

          <span
            className={`inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${cat.bgClass} ${cat.textClass}`}
          >
            {cat.label}
          </span>

          <span className="text-[10.5px] text-slate-400 tabular-nums shrink-0">
            {formatDuration(place.stayMinutes)}
          </span>

          {/* Compact Child Quick Controls */}
          <div
            className="flex items-center gap-0.5 shrink-0 ml-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            {onMoveChildOffset && (
              <>
                <button
                  type="button"
                  disabled={!canMoveChildUp}
                  onClick={() => onMoveChildOffset(-1)}
                  title="子地点上移"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-25 transition cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={!canMoveChildDown}
                  onClick={() => onMoveChildOffset(1)}
                  title="子地点下移"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-25 transition cursor-pointer"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
              </>
            )}

            {onPromoteFromParent && (
              <button
                type="button"
                data-testid={`promote-child-${place.id}`}
                onClick={onPromoteFromParent}
                title="移出为独立地点"
                className="p-0.5 rounded text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 transition cursor-pointer"
              >
                <CornerUpLeft className="w-3 h-3" />
              </button>
            )}

            <button
              type="button"
              data-testid={`delete-place-${place.id}`}
              onClick={() => deletePlace(place.id)}
              title="删除子地点"
              className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Optional Single-Line Compact Meta / Note Teaser */}
        {showCompactSubRow && (
          <div className="mt-1.5 pl-[44px] flex items-center gap-1.5 text-[11px] text-slate-500 min-w-0">
            {place.bookingStatus !== 'none' && (
              <span
                className={`px-1 py-0 rounded text-[9.5px] font-medium shrink-0 ${booking.badgeClass}`}
              >
                {booking.label}
              </span>
            )}

            {place.cost > 0 && (
              <span className="tabular-nums text-slate-600 font-medium shrink-0">
                {origSymbol}
                {place.cost.toLocaleString()}
              </span>
            )}

            {noteSummary.totalCards > 0 && noteSummary.firstCard && (
              <div
                data-testid="place-note-summary"
                className="flex items-center gap-1 min-w-0 flex-1 text-slate-500"
              >
                <span
                  className={`shrink-0 ${
                    NOTE_CARD_KIND_META[noteSummary.firstCard.kind].iconClass
                  }`}
                >
                  <NoteCardKindIcon
                    kind={noteSummary.firstCard.kind}
                    className="w-2.5 h-2.5"
                  />
                </span>
                <span className="truncate flex-1 min-w-0">
                  {noteSummary.firstCard.title.trim()
                    ? `${noteSummary.firstCard.title.trim()} · ${noteSummary.firstLine}`
                    : noteSummary.firstLine}
                </span>
                {noteSummary.shoppingTotal > 0 && (
                  <span
                    data-testid="place-shopping-badge"
                    className={`inline-flex items-center gap-0.5 px-1 rounded text-[9.5px] font-medium tabular-nums shrink-0 ${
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
                  className="text-[9.5px] text-slate-400 tabular-nums shrink-0"
                >
                  {noteSummary.totalCards}张
                </span>
                <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={setCombinedRef}
      style={style}
      data-place-card-id={place.id}
      data-is-child={isChild ? 'true' : 'false'}
      data-seq-label={displaySeq ?? ''}
      onClick={() => {
        if (!isOverlay) openPlaceDetail(place.id);
      }}
      className={`group relative rounded-xl border transition-all select-none cursor-pointer ${
        isOverlay
          ? 'bg-white border-indigo-400 shadow-2xl ring-2 ring-indigo-500/20 rotate-[0.5deg]'
          : isDragging
            ? 'opacity-35 border-indigo-300 bg-indigo-50/40'
            : place.isPlanB && variant === 'day'
              ? isSelected
                ? 'bg-slate-50 border-dashed border-indigo-400 ring-2 ring-indigo-500/15 shadow-xs'
                : 'bg-slate-50/80 border-dashed border-slate-300 hover:border-slate-400'
              : isChild
                ? isSelected
                  ? 'bg-indigo-50/40 border-indigo-400 ring-2 ring-indigo-500/15 shadow-xs'
                  : 'bg-slate-50/75 border-slate-200/85 hover:bg-white hover:border-slate-300'
                : isSelected
                  ? 'bg-white border-indigo-400 ring-2 ring-indigo-500/15 shadow-sm'
                  : 'bg-white border-slate-200/90 hover:border-slate-300 hover:shadow-xs'
      } ${flashing ? 'card-highlight-flash' : ''}`}
    >
      <div
        className={`flex items-start gap-2 ${
          isChild ? 'p-1.5 sm:p-2' : 'p-2 sm:p-2.5'
        }`}
      >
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
            ) : isChild ? (
              <span
                data-testid={`place-seq-badge-${place.id}`}
                className="min-w-[30px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 bg-white tabular-nums"
                style={{
                  border: `1.5px solid ${dayColor}`,
                  color: dayColor,
                }}
                title={`子地点 #${displaySeq}`}
              >
                {displaySeq}
              </span>
            ) : (
              <span
                data-testid={`place-seq-badge-${place.id}`}
                className="w-6 h-6 rounded-full text-[11px] font-bold text-white flex items-center justify-center shrink-0 shadow-xs tabular-nums"
                style={{ backgroundColor: dayColor }}
              >
                {displaySeq}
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
                  className={`${
                    isChild ? 'text-[12.5px]' : 'text-[13px]'
                  } font-semibold leading-snug truncate ${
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

              {/* Child-specific controls: sibling reorder + promote out */}
              {isChild && onMoveChildOffset && (
                <>
                  <button
                    type="button"
                    disabled={!canMoveChildUp}
                    onClick={() => onMoveChildOffset(-1)}
                    title="子地点上移"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-25 transition cursor-pointer"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={!canMoveChildDown}
                    onClick={() => onMoveChildOffset(1)}
                    title="子地点下移"
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-25 transition cursor-pointer"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                </>
              )}

              {isChild && onPromoteFromParent && (
                <button
                  type="button"
                  data-testid={`promote-child-${place.id}`}
                  onClick={onPromoteFromParent}
                  title="移出为独立地点"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg text-[10px] font-medium text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 transition cursor-pointer"
                >
                  <CornerUpLeft className="w-3 h-3" />
                  <span className="hidden sm:inline">移出</span>
                </button>
              )}

              {variant === 'day' && !isChild && (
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
                onClick={() => selectPlaceFromList(place.id)}
                title="在地图上定位该地点"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => openPlaceDrawer(place.id)}
                title="快速编辑地点基础信息"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                data-testid={`delete-place-${place.id}`}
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
            {hasChildren ? (
              <span
                data-testid={`parent-stay-rollup-${place.id}`}
                className="inline-flex items-center gap-1 tabular-nums text-indigo-700 font-medium"
                title={`自身停留 ${formatDuration(place.stayMinutes)} + ${nestedChildrenCount} 个子地点共 ${formatDuration(childrenTotalStayMinutes)}`}
              >
                <Clock className="w-3 h-3 text-indigo-500 shrink-0" />
                <span>总 {formatDuration(combinedStayMinutes)}</span>
                <span className="text-[10px] font-normal text-slate-400">
                  (自身 {formatDuration(place.stayMinutes)} + 子地点{' '}
                  {formatDuration(childrenTotalStayMinutes)})
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="w-3 h-3 text-slate-400" />
                {formatDuration(place.stayMinutes)}
              </span>
            )}

            {hasChildren && onToggleChildren && (
              <button
                type="button"
                data-testid={`toggle-children-${place.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleChildren();
                }}
                title={
                  childrenExpanded
                    ? '点击收起下方子地点卡片'
                    : '点击展开查看子地点卡片'
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-semibold transition cursor-pointer ${
                  childrenExpanded
                    ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80'
                    : 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border-slate-200'
                }`}
              >
                <FolderTree className="w-3 h-3 shrink-0" />
                <span>
                  {childrenExpanded
                    ? `收起子地点 (${nestedChildrenCount})`
                    : `展开 ${nestedChildrenCount} 个子地点`}
                </span>
                {childrenExpanded ? (
                  <ChevronUp className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
              </button>
            )}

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

          {/* Opening hours + Compact Note Summary Pill */}
          {(place.openingHoursNote || noteSummary.totalCards > 0) && (
            <div className="mt-1.5 space-y-1 text-[11px] text-slate-500">
              {place.openingHoursNote && (
                <div className="truncate text-slate-500">
                  <span className="text-slate-400">营业：</span>
                  {place.openingHoursNote}
                </div>
              )}

              {noteSummary.totalCards > 0 && noteSummary.firstCard && (
                <div
                  data-testid="place-note-summary"
                  className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border bg-slate-50/90 group-hover:bg-indigo-50/50 border-slate-200/80 group-hover:border-indigo-200/80 text-slate-600 transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <span
                      className={`shrink-0 ${
                        NOTE_CARD_KIND_META[noteSummary.firstCard.kind]
                          .iconClass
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
                        data-testid="place-shopping-badge"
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
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 transition" />
                  </div>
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

          {/* Collapsed Children Quick Preview Strip */}
          {hasChildren && !childrenExpanded && onToggleChildren && (
            <button
              type="button"
              data-testid={`collapsed-children-preview-${place.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleChildren();
              }}
              className="mt-1.5 w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-50 hover:bg-indigo-50/70 border border-dashed border-slate-200/90 text-[10.5px] text-slate-500 hover:text-indigo-700 transition cursor-pointer text-left"
            >
              <span className="truncate">
                已收起 {nestedChildrenCount} 个子地点
                {nestedChildrenNames.length > 0
                  ? `：${nestedChildrenNames.join(' · ')}`
                  : ''}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-indigo-600 shrink-0">
                展开
                <ChevronDown className="w-3 h-3" />
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
