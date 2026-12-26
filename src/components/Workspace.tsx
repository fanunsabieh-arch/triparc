import React, { useEffect, useState } from 'react';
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
import { Bookmark, CalendarDays } from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { PlaceItem, Trip } from '../types/trip';
import { SearchAndWishlistPanel } from './SearchAndWishlistPanel';
import { DayTimelinePanel } from './DayTimelinePanel';
import { PlaceCard } from './PlaceCard';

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

const customCollisionDetection: CollisionDetection = (args) => {
  // Prioritize direct pointer hits on day-tabs or empty containers
  const pointerHits = pointerWithin(args);
  const tabHit = pointerHits.find(
    (c) => c.data?.droppableContainer?.data?.current?.type === 'day-tab'
  );
  if (tabHit) return [tabHit];

  const corners = closestCorners(args);
  if (corners.length > 0) return corners;
  return pointerHits;
};

interface WorkspaceProps {
  mapCenter: { lat: number; lng: number } | null;
}

export const Workspace: React.FC<WorkspaceProps> = ({ mapCenter }) => {
  const trip = useActiveTrip();

  const layoutMode = useTripStore((s) => s.layoutMode);
  const selectedDayId = useTripStore((s) => s.selectedDayId);
  const setSelectedDayId = useTripStore((s) => s.setSelectedDayId);
  const scrollToPlaceRequest = useTripStore((s) => s.scrollToPlaceRequest);
  const movePlaceBetweenContainers = useTripStore(
    (s) => s.movePlaceBetweenContainers
  );

  const [activeDragPlace, setActiveDragPlace] = useState<PlaceItem | null>(
    null
  );
  const [activeDragContainer, setActiveDragContainer] = useState<string>('');
  const [compactTab, setCompactTab] = useState<'timeline' | 'wishlist'>(
    'timeline'
  );

  // If user clicked a map marker whose Day is currently hidden by day filter, reveal it cleanly
  useEffect(() => {
    if (!scrollToPlaceRequest) return;
    const container = findContainerOfPlace(trip, scrollToPlaceRequest.placeId);
    if (container === 'wishlist') {
      setCompactTab('wishlist');
    } else if (container) {
      setCompactTab('timeline');
      if (selectedDayId !== 'all' && selectedDayId !== container) {
        setSelectedDayId(container);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToPlaceRequest]);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const id = String(event.active.id);
    const place = findPlaceById(trip, id);
    const container = findContainerOfPlace(trip, id);
    setActiveDragPlace(place);
    setActiveDragContainer(container || '');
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
      targetIndex = undefined; // append to end of target day
    } else if (overData?.type === 'container' && overData.containerId) {
      targetContainer = overData.containerId;
      targetIndex = undefined;
    } else {
      targetContainer = findContainerOfPlace(trip, overId);
      if (targetContainer) {
        const list =
          targetContainer === 'wishlist'
            ? trip.wishlist
            : trip.days.find((d) => d.id === targetContainer)?.items ?? [];
        const overIdx = list.findIndex((p) => p.id === overId);
        if (overIdx >= 0) {
          targetIndex = overIdx;
        }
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

  const isHorizontal = layoutMode === 'horizontal';

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={customCollisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveDragPlace(null);
        setActiveDragContainer('');
      }}
    >
      <div className="h-full w-full flex flex-col min-h-0 min-w-0 overflow-hidden">
        {/* Compact Switcher Bar for narrow panes (mobile or narrow horizontal right-pane) */}
        <div
          className={`${
            isHorizontal ? 'flex 2xl:hidden' : 'flex md:hidden'
          } shrink-0 bg-white border-b border-slate-200 p-1.5 gap-1.5`}
        >
          <button
            type="button"
            onClick={() => setCompactTab('timeline')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
              compactTab === 'timeline'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            按天排期 ({trip.days.length}天)
          </button>
          <button
            type="button"
            onClick={() => setCompactTab('wishlist')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
              compactTab === 'wishlist'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            添加与待选池 ({trip.wishlist.length})
          </button>
        </div>

        {/* Two-column Workspace (Left: Search+Wishlist, Right: Day Timeline) */}
        <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
          <div
            className={`${
              isHorizontal
                ? compactTab === 'wishlist'
                  ? 'w-full 2xl:w-[330px] 2xl:block'
                  : 'hidden 2xl:block 2xl:w-[330px]'
                : compactTab === 'wishlist'
                  ? 'w-full md:w-[340px] lg:w-[370px] md:block'
                  : 'hidden md:block md:w-[340px] lg:w-[370px]'
            } shrink-0 h-full min-h-0`}
          >
            <SearchAndWishlistPanel mapCenter={mapCenter} />
          </div>

          <div
            className={`${
              isHorizontal
                ? compactTab === 'timeline'
                  ? 'flex-1 flex'
                  : 'hidden 2xl:flex 2xl:flex-1'
                : compactTab === 'timeline'
                  ? 'flex-1 flex'
                  : 'hidden md:flex md:flex-1'
            } min-w-0 min-h-0 h-full`}
          >
            <DayTimelinePanel />
          </div>
        </div>
      </div>

      <DragOverlay dropAnimation={{ duration: 180, easing: 'ease-out' }}>
        {activeDragPlace ? (
          <div className="w-[320px] pointer-events-none">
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
