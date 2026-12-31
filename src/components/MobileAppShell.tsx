import React, { useEffect, useRef, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  CollisionDetection,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  CalendarDays,
  Search,
  Share2,
  Download,
  Map as MapIcon,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { PlaceItem, Trip } from '../types/trip';
import { SearchAndWishlistPanel } from './SearchAndWishlistPanel';
import { DayTimelinePanel } from './DayTimelinePanel';
import { PlaceCard } from './PlaceCard';

type SheetSnap = 'peek' | 'half' | 'full';

const SNAP_HEIGHTS: Record<SheetSnap, number> = {
  peek: 18,
  half: 52,
  full: 86,
};

function findContainerOfPlace(trip: Trip, placeId: string): string | null {
  if (trip.wishlist.some((p) => p.id === placeId)) return 'wishlist';
  for (const day of trip.days) {
    if (day.items.some((p) => p.id === placeId)) return day.id;
  }
  return null;
}

function findPlaceById(trip: Trip, placeId: string): PlaceItem | null {
  const w = trip.wishlist.find((p) => p.id === placeId);
  if (w) return w;
  for (const day of trip.days) {
    const p = day.items.find((i) => i.id === placeId);
    if (p) return p;
  }
  return null;
}

const mobileCollisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  const tabHit = pointerHits.find(
    (c) => c.data?.droppableContainer?.data?.current?.type === 'day-tab'
  );
  if (tabHit) return [tabHit];
  const corners = closestCorners(args);
  return corners.length > 0 ? corners : pointerHits;
};

interface MobileAppShellProps {
  mapSlot: React.ReactNode;
  mapCenter: { lat: number; lng: number } | null;
  onOpenShare: () => void;
  onOpenExport: () => void;
}

export const MobileAppShell: React.FC<MobileAppShellProps> = ({
  mapSlot,
  mapCenter,
  onOpenShare,
  onOpenExport,
}) => {
  const trip = useActiveTrip();
  const isPickingOnMap = useTripStore((s) => s.isPickingOnMap);
  const selectedDayId = useTripStore((s) => s.selectedDayId);
  const setSelectedDayId = useTripStore((s) => s.setSelectedDayId);
  const flyToRequest = useTripStore((s) => s.flyToRequest);
  const scrollToPlaceRequest = useTripStore((s) => s.scrollToPlaceRequest);
  const movePlaceBetweenContainers = useTripStore(
    (s) => s.movePlaceBetweenContainers
  );

  const [activeTab, setActiveTab] = useState<'timeline' | 'search'>('timeline');
  const [snap, setSnap] = useState<SheetSnap>('half');
  const [dragHeightPct, setDragHeightPct] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [activeDragPlace, setActiveDragPlace] = useState<PlaceItem | null>(
    null
  );
  const [activeDragContainer, setActiveDragContainer] = useState<string>('');

  // Auto-collapse sheet to peek when picking a spot directly on map
  useEffect(() => {
    if (isPickingOnMap) {
      setSnap('peek');
    }
  }, [isPickingOnMap]);

  // When user taps a place card while sheet is full-height, smoothly reveal map at half-height
  useEffect(() => {
    if (flyToRequest && snap === 'full') {
      setSnap('half');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToRequest]);

  // When user taps a marker on map, show the matching tab and bring sheet up if peeked
  useEffect(() => {
    if (!scrollToPlaceRequest) return;
    const container = findContainerOfPlace(trip, scrollToPlaceRequest.placeId);
    if (container === 'wishlist') {
      setActiveTab('search');
    } else if (container) {
      setActiveTab('timeline');
      if (selectedDayId !== 'all' && selectedDayId !== container) {
        setSelectedDayId(container);
      }
    }
    if (snap === 'peek') {
      setSnap('half');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToPlaceRequest]);

  // Touch-friendly DnD sensors: Mouse (6px distance) + Touch (150ms press on drag handle so list scrolling never conflicts)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const id = String(event.active.id);
    setActiveDragPlace(findPlaceById(trip, id));
    setActiveDragContainer(findContainerOfPlace(trip, id) || '');
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragPlace(null);
    setActiveDragContainer('');
    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);
    const sourceContainer = findContainerOfPlace(trip, activeId);
    if (!sourceContainer) return;

    const overData = over.data.current as
      | { type?: string; containerId?: string }
      | undefined;

    let targetContainer: string | null = null;
    let targetIndex: number | undefined = undefined;

    if (overData?.type === 'day-tab' && overData.containerId) {
      targetContainer = overData.containerId;
    } else if (overData?.type === 'container' && overData.containerId) {
      targetContainer = overData.containerId;
    } else {
      targetContainer = findContainerOfPlace(trip, overId);
      if (targetContainer) {
        const list =
          targetContainer === 'wishlist'
            ? trip.wishlist
            : trip.days.find((d) => d.id === targetContainer)?.items ?? [];
        const overIdx = list.findIndex((p) => p.id === overId);
        if (overIdx >= 0) targetIndex = overIdx;
      }
    }

    if (!targetContainer) return;

    if (sourceContainer === targetContainer) {
      const list =
        sourceContainer === 'wishlist'
          ? trip.wishlist
          : trip.days.find((d) => d.id === sourceContainer)?.items ?? [];
      const oldIdx = list.findIndex((p) => p.id === activeId);
      const newIdx = targetIndex ?? list.length - 1;
      if (oldIdx === -1 || oldIdx === newIdx) return;
      movePlaceBetweenContainers(
        activeId,
        sourceContainer,
        targetContainer,
        newIdx
      );
    } else {
      movePlaceBetweenContainers(
        activeId,
        sourceContainer,
        targetContainer,
        targetIndex
      );
    }
  };

  // Draggable Bottom Sheet grabber gesture
  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const startY = e.clientY;
    const startPct = SNAP_HEIGHTS[snap];
    let latestPct = startPct;

    const onMove = (moveEvt: PointerEvent) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      const deltaPct = ((startY - moveEvt.clientY) / rect.height) * 100;
      latestPct = Math.max(15, Math.min(90, startPct + deltaPct));
      setDragHeightPct(latestPct);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragHeightPct(null);

      // Snap to nearest preset
      if (latestPct < 34) setSnap('peek');
      else if (latestPct < 69) setSnap('half');
      else setSnap('full');
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const currentHeightPct = dragHeightPct ?? SNAP_HEIGHTS[snap];
  const isSheetDragging = dragHeightPct !== null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={mobileCollisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveDragPlace(null);
        setActiveDragContainer('');
      }}
    >
      {/* Main Stage: Full Map Background + Draggable Bottom Sheet */}
      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 w-full overflow-hidden bg-slate-100"
      >
        {/* Map occupies upper area dynamically so fitBounds centers cleanly in visible sky! */}
        <div
          className="absolute inset-x-0 top-0 z-0 overflow-hidden"
          style={{
            height: `${Math.max(24, 100 - currentHeightPct + 4)}%`,
            transition: isSheetDragging ? 'none' : 'height 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {mapSlot}
        </div>

        {/* Draggable Native-Style Bottom Sheet */}
        <div
          data-testid="mobile-bottom-sheet"
          className="absolute inset-x-0 bottom-0 bg-white rounded-t-3xl shadow-[0_-8px_30px_rgba(15,23,42,0.14)] border-t border-slate-200/90 flex flex-col overflow-hidden z-20"
          style={{
            height: `${currentHeightPct}%`,
            transition: isSheetDragging
              ? 'none'
              : 'height 240ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Sheet Grabber & Quick Height Toggle (geometrically centered drag pill) */}
          <div
            onPointerDown={handleSheetPointerDown}
            className="relative shrink-0 h-8 px-3 bg-white border-b border-slate-100 flex items-center justify-between touch-none select-none cursor-grab active:cursor-grabbing"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <span>
                {activeTab === 'timeline'
                  ? `行程排期 · ${trip.days.length}天`
                  : `添加与待选 · ${trip.wishlist.length}`}
              </span>
            </div>

            {/* Dead-center pill handle */}
            <div className="absolute left-1/2 -translate-x-1/2 w-9 h-1 rounded-full bg-slate-300 pointer-events-none" />

            {/* Quick Snap Buttons */}
            <div
              className="flex items-center gap-1"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {snap !== 'peek' ? (
                <button
                  type="button"
                  onClick={() => setSnap('peek')}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-medium cursor-pointer"
                >
                  <MapIcon className="w-3 h-3" />
                  看图
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSnap('half')}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-medium cursor-pointer"
                >
                  <ChevronUp className="w-3 h-3" />
                  展开
                </button>
              )}

              {snap !== 'full' ? (
                <button
                  type="button"
                  onClick={() => setSnap('full')}
                  title="全屏展开列表"
                  className="p-0.5 rounded-full bg-slate-100 text-slate-600 cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSnap('half')}
                  title="恢复分屏"
                  className="p-0.5 rounded-full bg-slate-100 text-slate-600 cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Sheet Content (hide duplicate day filter bar when map's day pills are visible) */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {activeTab === 'timeline' ? (
              <DayTimelinePanel hideTopTabs={snap !== 'full'} />
            ) : (
              <SearchAndWishlistPanel mapCenter={mapCenter} />
            )}
          </div>
        </div>
      </div>

      {/* Native-Style Compact Mobile Bottom Tab Bar (with iOS/Android Safe Area) */}
      <nav
        aria-label="移动端底部导航"
        className="no-print shrink-0 bg-white border-t border-slate-200 safe-bottom z-30"
      >
        <div className="h-12 grid grid-cols-4 px-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('timeline');
              if (snap === 'peek') setSnap('half');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition cursor-pointer ${
              activeTab === 'timeline'
                ? 'text-indigo-600'
                : 'text-slate-500 active:text-slate-800'
            }`}
          >
            <CalendarDays className="w-[18px] h-[18px]" />
            <span>行程</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('search');
              if (snap === 'peek') setSnap('half');
            }}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition cursor-pointer ${
              activeTab === 'search'
                ? 'text-indigo-600'
                : 'text-slate-500 active:text-slate-800'
            }`}
          >
            <div className="relative">
              <Search className="w-[18px] h-[18px]" />
              {trip.wishlist.length > 0 && (
                <span className="absolute -top-1 -right-2.5 min-w-[15px] h-3.5 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {trip.wishlist.length}
                </span>
              )}
            </div>
            <span>添加/待选</span>
          </button>

          <button
            type="button"
            onClick={onOpenShare}
            className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-indigo-600 active:scale-95 transition cursor-pointer"
          >
            <div className="w-7 h-5 rounded-full bg-indigo-50 flex items-center justify-center">
              <Share2 className="w-3.5 h-3.5 text-indigo-600" />
            </div>
            <span>分享好友</span>
          </button>

          <button
            type="button"
            onClick={onOpenExport}
            className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-500 active:text-slate-800 transition cursor-pointer"
          >
            <Download className="w-[18px] h-[18px]" />
            <span>导出/备份</span>
          </button>
        </div>
      </nav>

      <DragOverlay dropAnimation={{ duration: 180, easing: 'ease-out' }}>
        {activeDragPlace ? (
          <div className="w-[300px] pointer-events-none">
            <PlaceCard
              place={activeDragPlace}
              containerId={activeDragContainer}
              variant={activeDragContainer === 'wishlist' ? 'wishlist' : 'day'}
              isOverlay
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
