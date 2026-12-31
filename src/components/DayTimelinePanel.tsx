import React, { useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Sparkles,
  AlertTriangle,
  Clock,
  Wallet,
  Plus,
  Trash2,
  Route,
  Loader2,
  Calendar,
  RotateCcw,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { CURRENCY_META, DayPlan, PlaceItem } from '../types/trip';
import {
  buildDayHierarchy,
  convertToBaseCurrency,
  formatDuration,
} from '../utils/geo';
import { fetchGeoapifyRoute } from '../services/searchService';
import { PlaceCard } from './PlaceCard';
import { TransitSegmentBar } from './TransitSegmentBar';
import { OptimizeRouteModal } from './OptimizeRouteModal';

function addDaysToDate(startDate: string, offset: number): string {
  const parts = startDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + offset);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  return `${mm}/${dd} 周${weekdays[dt.getDay()]}`;
}

interface DayDropTabProps {
  day: DayPlan;
  active: boolean;
  onClick: () => void;
}

const DayDropTab: React.FC<DayDropTabProps> = ({ day, active, onClick }) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `tab-${day.id}`,
    data: { type: 'day-tab', containerId: day.id },
  });

  const mainCount = day.items.filter((i) => !i.isPlanB).length;

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
        isOver
          ? 'ring-2 ring-indigo-500 bg-indigo-50 text-indigo-700 scale-[1.03]'
          : active
            ? 'text-white shadow-xs'
            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
      }`}
      style={active && !isOver ? { backgroundColor: day.color } : undefined}
    >
      <span
        className="w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: active && !isOver ? '#fff' : day.color }}
      />
      <span>Day {day.dayIndex}</span>
      <span
        className={`text-[10px] tabular-nums ${
          active && !isOver ? 'text-white/85' : 'text-slate-400'
        }`}
      >
        {mainCount}
      </span>
    </button>
  );
};

interface DaySectionProps {
  day: DayPlan;
  canDelete: boolean;
  onRequestOptimize: (day: DayPlan) => void;
}

const DaySection: React.FC<DaySectionProps> = ({
  day,
  canDelete,
  onRequestOptimize,
}) => {
  const trip = useActiveTrip();

  const sharedPreviewTrip = useTripStore((s) => s.sharedPreviewTrip);
  const geoapifyApiKey = useTripStore((s) => s.geoapifyApiKey);
  const updateDayTitle = useTripStore((s) => s.updateDayTitle);
  const deleteDay = useTripStore((s) => s.deleteDay);
  const lastRouteOptimizeUndo = useTripStore((s) => s.lastRouteOptimizeUndo);
  const undoLastRouteOptimize = useTripStore((s) => s.undoLastRouteOptimize);
  const setPlaceParent = useTripStore((s) => s.setPlaceParent);
  const reorderChildPlace = useTripStore((s) => s.reorderChildPlace);
  const cacheGeoapifyRoute = useTripStore((s) => s.cacheGeoapifyRoute);
  const showToast = useTripStore((s) => s.showToast);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(day.title);
  const [batchRouting, setBatchRouting] = useState(false);
  const [collapsedParents, setCollapsedParents] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = window.localStorage.getItem('triparc-collapsed-parents');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const { setNodeRef, isOver } = useDroppable({
    id: day.id,
    data: { type: 'container', containerId: day.id },
  });

  const hierarchy = useMemo(() => buildDayHierarchy(day.items), [day.items]);

  // Top-level display order preserves Plan B interleaving while grouping children underneath each parent
  const topLevelItemsInOrder = useMemo(
    () => day.items.filter((item) => !hierarchy.parentById.has(item.id)),
    [day.items, hierarchy]
  );

  // Compute Day metrics (strictly excluding Plan B items; counting every parent & child once)
  const stats = useMemo(() => {
    let stayMinutes = 0;
    let transitMinutes = 0;
    let budgetBase = 0;
    let planBCount = 0;

    for (const item of day.items) {
      if (item.isPlanB) {
        planBCount += 1;
        continue;
      }
      stayMinutes += item.stayMinutes || 0;
      budgetBase += convertToBaseCurrency(
        item.cost,
        item.currency,
        trip.exchangeRates
      );
      if (hierarchy.nextTargetById.has(item.id)) {
        transitMinutes += item.transitToNext?.durationMinutes ?? 0;
      }
    }

    const totalMinutes = stayMinutes + transitMinutes;
    const isOverloaded = totalMinutes > 600; // > 10 hours anti-special-forces warning

    return {
      topMainItems: hierarchy.topLevelMain,
      stayMinutes,
      transitMinutes,
      totalMinutes,
      isOverloaded,
      budgetBase,
      planBCount,
    };
  }, [day.items, hierarchy, trip.exchangeRates]);

  // IDs actually rendered in the sortable list right now (respects collapsed parent groups)
  const visibleSortableIds = useMemo(() => {
    const ids: string[] = [];
    for (const top of topLevelItemsInOrder) {
      ids.push(top.id);
      const kids = hierarchy.childrenByParent.get(top.id) ?? [];
      if (kids.length > 0 && !collapsedParents[top.id]) {
        for (const kid of kids) {
          ids.push(kid.id);
        }
      }
    }
    return ids;
  }, [topLevelItemsInOrder, hierarchy, collapsedParents]);

  const persistCollapsedMap = (next: Record<string, boolean>) => {
    try {
      window.localStorage.setItem(
        'triparc-collapsed-parents',
        JSON.stringify(next)
      );
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleParentCollapse = (parentId: string) => {
    setCollapsedParents((prev) => {
      const next = { ...prev, [parentId]: !prev[parentId] };
      persistCollapsedMap(next);
      return next;
    });
  };

  const parentIdsWithKids = useMemo(
    () =>
      Array.from(hierarchy.childrenByParent.entries())
        .filter(([, kids]) => kids.length > 0)
        .map(([pid]) => pid),
    [hierarchy]
  );

  const allParentsCollapsed =
    parentIdsWithKids.length > 0 &&
    parentIdsWithKids.every((pid) => Boolean(collapsedParents[pid]));

  const toggleAllDayChildren = () => {
    setCollapsedParents((prev) => {
      const next = { ...prev };
      const targetCollapsed = !allParentsCollapsed;
      for (const pid of parentIdsWithKids) {
        next[pid] = targetCollapsed;
      }
      persistCollapsedMap(next);
      return next;
    });
  };

  const handleBatchRealRoutes = async () => {
    if (!geoapifyApiKey || batchRouting) return;
    const mainItems = stats.topMainItems;
    const pairs: Array<{ from: PlaceItem; to: PlaceItem }> = [];
    for (let i = 0; i < mainItems.length - 1; i++) {
      const from = mainItems[i];
      const to = mainItems[i + 1];
      const mode = from.transitToNext?.mode ?? 'walk';
      const isMultiLeg = (from.transitToNext?.legs?.length ?? 0) > 1;
      const alreadyCached =
        from.transitToNext?.routeGeoJson &&
        from.transitToNext.routeTargetId === to.id;
      if (!alreadyCached && !isMultiLeg && mode !== 'flight') {
        pairs.push({ from, to });
      }
    }

    if (pairs.length === 0) {
      showToast(`Day ${day.dayIndex} 所有可算路路段均已缓存本地`, 'info');
      return;
    }

    setBatchRouting(true);
    let successCount = 0;
    try {
      for (const { from, to } of pairs) {
        const mode = from.transitToNext?.mode ?? 'walk';
        const res = await fetchGeoapifyRoute(
          { lat: from.lat, lng: from.lng },
          { lat: to.lat, lng: to.lng },
          mode,
          geoapifyApiKey
        );
        cacheGeoapifyRoute(day.id, from.id, {
          routeGeoJson: res.routeGeoJson,
          distanceMeters: res.distanceMeters,
          durationMinutes: res.durationMinutes,
          targetId: to.id,
        });
        successCount += 1;
      }
      showToast(
        `Day ${day.dayIndex} 已缓存 ${successCount} 段真实贴路路线`,
        'success'
      );
    } catch (err) {
      showToast((err as Error).message || '批量算路中断', 'error');
    } finally {
      setBatchRouting(false);
    }
  };

  const commitTitle = () => {
    setEditingTitle(false);
    if (titleDraft.trim() && titleDraft.trim() !== day.title) {
      updateDayTitle(day.id, titleDraft.trim());
    } else {
      setTitleDraft(day.title);
    }
  };

  const canUndoThisDay =
    !sharedPreviewTrip &&
    lastRouteOptimizeUndo?.tripId === trip.id &&
    lastRouteOptimizeUndo?.dayId === day.id;

  const dateLabel = addDaysToDate(trip.startDate, day.dayIndex - 1);
  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;

  return (
    <section
      ref={setNodeRef}
      data-day-section-id={day.id}
      className={`rounded-2xl border bg-white/95 shadow-xs transition-all overflow-hidden ${
        isOver
          ? 'border-indigo-400 ring-2 ring-indigo-500/20 bg-indigo-50/30'
          : 'border-slate-200/90'
      }`}
    >
      {/* Day Header (compact 2-row layout on mobile so first place card fits cleanly!) */}
      <div className="px-2.5 py-2 sm:px-3.5 sm:py-2.5 border-b border-slate-100 bg-slate-50/70">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <span
              className="px-2 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-bold text-white shadow-xs shrink-0"
              style={{ backgroundColor: day.color }}
            >
              Day {day.dayIndex}
            </span>

            {dateLabel && (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums shrink-0">
                <Calendar className="w-3 h-3" />
                {dateLabel}
              </span>
            )}

            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') {
                    setTitleDraft(day.title);
                    setEditingTitle(false);
                  }
                }}
                className="px-2 py-0.5 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-indigo-400 rounded-md focus:outline-none min-w-[120px] flex-1"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(day.title);
                  setEditingTitle(true);
                }}
                title="点击编辑当天主题名称"
                className="text-[13px] sm:text-sm font-semibold text-slate-800 hover:text-indigo-700 truncate text-left cursor-text min-w-0"
              >
                {day.title}
              </button>
            )}
          </div>

          {/* Day Header Tools */}
          <div className="flex items-center gap-1 shrink-0">
            {parentIdsWithKids.length > 0 && (
              <button
                type="button"
                data-testid={`day-toggle-all-children-${day.id}`}
                onClick={toggleAllDayChildren}
                title={
                  allParentsCollapsed
                    ? '展开当天所有子地点卡片'
                    : '一键收起当天所有子地点卡片'
                }
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[11px] font-medium bg-white hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200 transition cursor-pointer shadow-2xs"
              >
                {allParentsCollapsed ? (
                  <>
                    <ChevronsUpDown className="w-3 h-3 text-indigo-500" />
                    <span>展开子卡</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="w-3 h-3 text-indigo-500" />
                    <span>收起子卡</span>
                  </>
                )}
              </button>
            )}

            {canUndoThisDay && (
              <button
                type="button"
                data-testid="day-undo-optimize-btn"
                onClick={() => undoLastRouteOptimize()}
                title="撤销上次顺路排序，恢复原顺序与交通段"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 transition cursor-pointer shadow-2xs"
              >
                <RotateCcw className="w-3 h-3" />
                <span>撤销顺路</span>
              </button>
            )}

            {!sharedPreviewTrip && (
              <button
                type="button"
                data-testid={`optimize-day-btn-${day.id}`}
                onClick={() => onRequestOptimize(day)}
                title="预览并按距离智能顺路排序（固定第 1 站，支持撤销）"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[11px] font-medium bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 transition cursor-pointer shadow-2xs"
              >
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-500" />
                <span className="sm:hidden">顺路</span>
                <span className="hidden sm:inline">顺路排序</span>
              </button>
            )}

            {geoapifyApiKey && stats.topMainItems.length >= 2 && (
              <button
                type="button"
                disabled={batchRouting}
                onClick={handleBatchRealRoutes}
                title="一键拉取本日所有未缓存路段的真实贴路折线"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[11px] font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/70 transition cursor-pointer disabled:opacity-60"
              >
                {batchRouting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Route className="w-3 h-3" />
                )}
                <span className="hidden sm:inline">实路路线</span>
              </button>
            )}

            {canDelete && !sharedPreviewTrip && (
              <button
                type="button"
                onClick={() => {
                  if (
                    day.items.length === 0 ||
                    window.confirm(
                      `确定删除 Day ${day.dayIndex} 吗？该天内的 ${day.items.length} 个地点会自动移回待选池。`
                    )
                  ) {
                    deleteDay(day.id);
                  }
                }}
                title="删除该天（地点会移回待选池）"
                className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Day Stats & Overload Warning Bar */}
        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap text-[10.5px] sm:text-[11px]">
          <span
            data-testid={`day-duration-${day.id}`}
            className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md tabular-nums ${
              stats.isOverloaded
                ? 'bg-amber-100 text-amber-900 font-semibold border border-amber-300'
                : 'bg-white text-slate-600 border border-slate-200/80'
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span>总计 {formatDuration(stats.totalMinutes)}</span>
            <span className="hidden sm:inline text-slate-400 font-normal">
              (玩 {formatDuration(stats.stayMinutes)} + 路{' '}
              {formatDuration(stats.transitMinutes)})
            </span>
          </span>

          {stats.isOverloaded && (
            <span className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-amber-500 text-white font-semibold shadow-2xs">
              <AlertTriangle className="w-3 h-3" />
              超 10h
            </span>
          )}

          <span className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-white border border-slate-200/80 text-slate-600 tabular-nums">
            <Wallet className="w-3 h-3 text-emerald-600" />
            {baseSymbol}
            {Math.round(stats.budgetBase).toLocaleString()}
            <span className="hidden sm:inline">{trip.baseCurrency}</span>
          </span>

          {stats.planBCount > 0 && (
            <span className="px-1.5 sm:px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-dashed border-slate-300">
              备选 {stats.planBCount}
            </span>
          )}
        </div>
      </div>

      {/* Sortable Day Items (with indented nested sub-place cards!) */}
      <div className="p-2 sm:p-3 space-y-1.5 min-h-[68px]">
        <SortableContext
          items={visibleSortableIds}
          strategy={verticalListSortingStrategy}
        >
          {day.items.length === 0 ? (
            <div className="h-20 border-2 border-dashed border-slate-200 rounded-xl flex items-center justify-center text-xs text-slate-400">
              从左侧搜索添加，或将待选池 / 其他天的卡片拖拽至此
            </div>
          ) : (
            topLevelItemsInOrder.map((place) => {
              const seqLabel = hierarchy.seqLabelById.get(place.id);
              const nextInfo = hierarchy.nextTargetById.get(place.id);
              const kids = hierarchy.childrenByParent.get(place.id) ?? [];
              const kidsTotalStay = kids.reduce(
                (sum, k) => sum + (k.stayMinutes || 0),
                0
              );
              const isExpanded = !collapsedParents[place.id];

              return (
                <React.Fragment key={place.id}>
                  <PlaceCard
                    place={place}
                    containerId={day.id}
                    variant="day"
                    dayColor={day.color}
                    seqLabel={seqLabel}
                    nestedChildrenCount={kids.length}
                    nestedChildrenNames={kids.map((k) => k.name)}
                    childrenTotalStayMinutes={kidsTotalStay}
                    childrenExpanded={isExpanded}
                    onToggleChildren={
                      kids.length > 0
                        ? () => toggleParentCollapse(place.id)
                        : undefined
                    }
                  />

                  {/* Indented Nested Sub-Places Block (slim code-indent style!) */}
                  {kids.length > 0 && isExpanded && (
                    <div
                      data-testid={`nested-children-${place.id}`}
                      className="ml-3 sm:ml-5 pl-2 sm:pl-2.5 py-1 space-y-1.5 border-l-2 rounded-bl-lg"
                      style={{ borderColor: `${day.color}60` }}
                    >
                      {kids.map((child, cIdx) => {
                        const childSeqLabel = hierarchy.seqLabelById.get(
                          child.id
                        );
                        const childNextInfo = hierarchy.nextTargetById.get(
                          child.id
                        );
                        return (
                          <React.Fragment key={child.id}>
                            <PlaceCard
                              place={child}
                              containerId={day.id}
                              variant="day"
                              dayColor={day.color}
                              seqLabel={childSeqLabel}
                              isChild
                              onPromoteFromParent={
                                !sharedPreviewTrip
                                  ? () => setPlaceParent(day.id, child.id, null)
                                  : undefined
                              }
                              onMoveChildOffset={
                                !sharedPreviewTrip
                                  ? (delta) =>
                                      reorderChildPlace(day.id, child.id, delta)
                                  : undefined
                              }
                              canMoveChildUp={cIdx > 0}
                              canMoveChildDown={cIdx < kids.length - 1}
                            />
                            {childNextInfo && (
                              <TransitSegmentBar
                                dayId={day.id}
                                dayColor={day.color}
                                from={child}
                                to={childNextInfo.target}
                                nextSeqLabel={childNextInfo.label}
                                indented
                              />
                            )}
                          </React.Fragment>
                        );
                      })}

                      {kids.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => toggleParentCollapse(place.id)}
                          className="w-full py-0.5 text-[10px] text-slate-400 hover:text-indigo-600 flex items-center justify-center gap-0.5 rounded hover:bg-indigo-50/50 transition cursor-pointer"
                        >
                          <ChevronUp className="w-3 h-3" />
                          收起 {kids.length} 个子地点
                        </button>
                      )}
                    </div>
                  )}

                  {/* Main Transit Bar to next top-level stop */}
                  {!place.isPlanB && nextInfo && (
                    <TransitSegmentBar
                      dayId={day.id}
                      dayColor={day.color}
                      from={place}
                      to={nextInfo.target}
                      nextSeqLabel={nextInfo.label}
                      skippedPlanB={nextInfo.skippedPlanB}
                    />
                  )}
                </React.Fragment>
              );
            })
          )}
        </SortableContext>
      </div>
    </section>
  );
};

export const DayTimelinePanel: React.FC<{ hideTopTabs?: boolean }> = ({
  hideTopTabs = false,
}) => {
  const trip = useActiveTrip();

  const selectedDayId = useTripStore((s) => s.selectedDayId);
  const setSelectedDayId = useTripStore((s) => s.setSelectedDayId);
  const addDay = useTripStore((s) => s.addDay);
  const optimizeDayRoute = useTripStore((s) => s.optimizeDayRoute);

  const [optimizeModalDayId, setOptimizeModalDayId] = useState<string | null>(
    null
  );

  const visibleDays = useMemo(() => {
    if (selectedDayId === 'all') return trip.days;
    const found = trip.days.filter((d) => d.id === selectedDayId);
    return found.length > 0 ? found : trip.days;
  }, [trip.days, selectedDayId]);

  const optimizeModalDay = useMemo(
    () => trip.days.find((d) => d.id === optimizeModalDayId) ?? null,
    [trip.days, optimizeModalDayId]
  );

  return (
    <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-50/80">
      {/* Timeline Sub-Header: Day Filter Tabs */}
      {!hideTopTabs && (
        <div className="px-3 sm:px-3.5 py-1.5 sm:py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedDayId('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition whitespace-nowrap cursor-pointer ${
                selectedDayId === 'all'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              全部天数 ({trip.days.length})
            </button>

            {trip.days.map((day) => (
              <DayDropTab
                key={day.id}
                day={day}
                active={selectedDayId === day.id}
                onClick={() => setSelectedDayId(day.id)}
              />
            ))}

            <button
              type="button"
              onClick={() => addDay()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-indigo-600 hover:bg-indigo-50 transition whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              加一天
            </button>
          </div>

          <span className="hidden xl:inline text-[11px] text-slate-400 shrink-0">
            支持卡片拖拽改序、跨天或拖入上方 Day 标签
          </span>
        </div>
      )}

      {/* Scrollable Days Timeline */}
      <div className="flex-1 overflow-y-auto p-2.5 sm:p-3.5 space-y-3 sm:space-y-4">
        {visibleDays.map((day) => (
          <DaySection
            key={day.id}
            day={day}
            canDelete={trip.days.length > 1}
            onRequestOptimize={(d) => setOptimizeModalDayId(d.id)}
          />
        ))}
      </div>

      {/* Smart Route Optimization Preview & Confirmation Modal */}
      <OptimizeRouteModal
        day={optimizeModalDay}
        onClose={() => setOptimizeModalDayId(null)}
        onConfirm={(dayId) => optimizeDayRoute(dayId)}
      />
    </main>
  );
};
