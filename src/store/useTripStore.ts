import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  Trip,
  DayPlan,
  PlaceItem,
  CurrencyCode,
  TransitMode,
  MapStyleId,
  LayoutMode,
  RouteGeoJson,
  DAY_COLORS,
  createDefaultExchangeRates,
} from '../types/trip';
import { createSeedTrips } from '../data/seedTrips';
import {
  syncDayTransits,
  haversineDistanceMeters,
  estimateDurationMinutes,
  optimizeDayOrderNearestNeighbor,
  formatDistance,
} from '../utils/geo';

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export interface ToastNotice {
  text: string;
  type: 'info' | 'success' | 'warning' | 'error';
  nonce: number;
}

interface TripStoreState {
  // Persisted domain & preference state
  trips: Trip[];
  activeTripId: string;
  mapStyle: MapStyleId;
  layoutMode: LayoutMode;
  splitRatio: number;
  geoapifyApiKey: string;

  // Ephemeral interactive UI state
  sharedPreviewTrip: Trip | null;
  selectedDayId: string; // 'all' or DayPlan.id
  selectedPlaceId: string | null;
  editingPlaceId: string | null;
  isPickingOnMap: boolean;
  pendingMapPick: { lat: number; lng: number } | null;
  flyToRequest: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  fitBoundsNonce: number;
  scrollToPlaceRequest: { placeId: string; nonce: number } | null;
  toast: ToastNotice | null;

  // Helpers
  getActiveTrip: () => Trip;

  // Shared-trip preview actions
  enterSharedPreview: (trip: Trip) => void;
  saveSharedPreviewToTrips: () => void;
  dismissSharedPreview: () => void;

  // Trip actions
  setActiveTrip: (tripId: string) => void;
  createTrip: (params: {
    title: string;
    startDate: string;
    dayCount: number;
    baseCurrency: CurrencyCode;
  }) => void;
  updateTripMeta: (patch: Partial<Pick<Trip, 'title' | 'startDate'>>) => void;
  deleteTrip: (tripId: string) => void;
  importTrip: (trip: Trip, replaceExisting?: boolean) => void;
  resetDemoTrip: () => void;

  // Currency & Settings
  setBaseCurrency: (currency: CurrencyCode) => void;
  updateExchangeRate: (currency: CurrencyCode, rate: number) => void;
  resetExchangeRates: () => void;
  setGeoapifyApiKey: (key: string) => void;
  setMapStyle: (style: MapStyleId) => void;
  setLayoutMode: (mode: LayoutMode) => void;
  setSplitRatio: (ratio: number) => void;

  // Day actions
  addDay: (title?: string) => void;
  updateDayTitle: (dayId: string, title: string) => void;
  deleteDay: (dayId: string) => void;
  optimizeDayRoute: (dayId: string) => void;

  // Place & DnD actions
  addPlace: (
    targetContainerId: string, // 'wishlist' or dayId
    placeInput: Omit<PlaceItem, 'id'>,
    insertIndex?: number
  ) => PlaceItem;
  updatePlace: (placeId: string, patch: Partial<PlaceItem>) => void;
  deletePlace: (placeId: string) => void;
  togglePlanB: (placeId: string) => void;
  moveWishlistToDay: (placeId: string, dayId: string) => void;
  movePlaceBetweenContainers: (
    placeId: string,
    sourceContainerId: string,
    targetContainerId: string,
    targetIndex?: number
  ) => void;

  // Transit actions
  updateTransitMode: (dayId: string, placeId: string, mode: TransitMode) => void;
  updateTransitDuration: (
    dayId: string,
    placeId: string,
    durationMinutes: number
  ) => void;
  resetTransitManualOverride: (dayId: string, placeId: string) => void;
  cacheGeoapifyRoute: (
    dayId: string,
    placeId: string,
    payload: {
      routeGeoJson: RouteGeoJson;
      distanceMeters: number;
      durationMinutes: number;
      targetId: string;
    }
  ) => void;
  clearCachedRoute: (dayId: string, placeId: string) => void;

  // Map & UI sync actions
  setSelectedDayId: (dayId: string) => void;
  selectPlaceFromList: (placeId: string) => void;
  selectPlaceFromMap: (placeId: string) => void;
  clearSelection: () => void;
  openPlaceDrawer: (placeId: string | null) => void;
  setIsPickingOnMap: (picking: boolean) => void;
  setPendingMapPick: (coords: { lat: number; lng: number } | null) => void;
  triggerFitBounds: () => void;
  showToast: (text: string, type?: ToastNotice['type']) => void;
  clearToast: () => void;
}

const seedTrips = createSeedTrips();

// Seamless one-time localStorage key migration after renaming to TripArc
if (typeof window !== 'undefined') {
  try {
    if (
      !window.localStorage.getItem('triparc-storage') &&
      window.localStorage.getItem('orbit-trip-storage')
    ) {
      window.localStorage.setItem(
        'triparc-storage',
        window.localStorage.getItem('orbit-trip-storage')!
      );
    }
  } catch {
    // ignore storage errors
  }
}

function updateActiveTripInList(
  trips: Trip[],
  activeTripId: string,
  updater: (trip: Trip) => Trip
): Trip[] {
  return trips.map((t) => (t.id === activeTripId ? updater(t) : t));
}

function findPlaceInTrip(trip: Trip, placeId: string): PlaceItem | undefined {
  const inWish = trip.wishlist.find((p) => p.id === placeId);
  if (inWish) return inWish;
  for (const day of trip.days) {
    const found = day.items.find((p) => p.id === placeId);
    if (found) return found;
  }
  return undefined;
}

export const useTripStore = create<TripStoreState>()(
  persist(
    (set, get) => ({
      trips: seedTrips,
      activeTripId: seedTrips[0].id,
      mapStyle: 'liberty',
      layoutMode: 'vertical',
      splitRatio: 0.45,
      geoapifyApiKey: '',

      sharedPreviewTrip: null,
      selectedDayId: 'all',
      selectedPlaceId: null,
      editingPlaceId: null,
      isPickingOnMap: false,
      pendingMapPick: null,
      flyToRequest: null,
      fitBoundsNonce: 1,
      scrollToPlaceRequest: null,
      toast: null,

      getActiveTrip: () => {
        const { sharedPreviewTrip, trips, activeTripId } = get();
        if (sharedPreviewTrip) return sharedPreviewTrip;
        return trips.find((t) => t.id === activeTripId) ?? trips[0];
      },

      enterSharedPreview: (trip) =>
        set((state) => ({
          sharedPreviewTrip: trip,
          selectedDayId: 'all',
          selectedPlaceId: null,
          editingPlaceId: null,
          isPickingOnMap: false,
          pendingMapPick: null,
          fitBoundsNonce: state.fitBoundsNonce + 1,
          toast: {
            text: `已打开好友分享的行程「${trip.title}」`,
            type: 'info',
            nonce: Date.now(),
          },
        })),

      saveSharedPreviewToTrips: () =>
        set((state) => {
          const shared = state.sharedPreviewTrip;
          if (!shared) return state;
          const cloned: Trip = {
            ...shared,
            id: generateId('trip'),
          };
          return {
            trips: [cloned, ...state.trips],
            activeTripId: cloned.id,
            sharedPreviewTrip: null,
            selectedDayId: 'all',
            selectedPlaceId: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text: `已保存「${cloned.title}」到我的行程，现在可以自由编辑啦`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        }),

      dismissSharedPreview: () =>
        set((state) => ({
          sharedPreviewTrip: null,
          selectedDayId: 'all',
          selectedPlaceId: null,
          editingPlaceId: null,
          fitBoundsNonce: state.fitBoundsNonce + 1,
          toast: {
            text: '已返回我的本地行程',
            type: 'info',
            nonce: Date.now(),
          },
        })),

      setActiveTrip: (tripId) =>
        set((state) => {
          if (!state.trips.some((t) => t.id === tripId)) return state;
          return {
            activeTripId: tripId,
            selectedDayId: 'all',
            selectedPlaceId: null,
            editingPlaceId: null,
            isPickingOnMap: false,
            pendingMapPick: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
          };
        }),

      createTrip: ({ title, startDate, dayCount, baseCurrency }) => {
        const count = Math.max(1, Math.min(21, dayCount));
        const days: DayPlan[] = Array.from({ length: count }, (_, idx) => ({
          id: generateId('day'),
          dayIndex: idx + 1,
          title: `第 ${idx + 1} 天行程`,
          color: DAY_COLORS[idx % DAY_COLORS.length],
          items: [],
        }));
        const newTrip: Trip = {
          id: generateId('trip'),
          title: title.trim() || '我的新旅行',
          startDate,
          baseCurrency,
          exchangeRates: createDefaultExchangeRates(baseCurrency),
          days,
          wishlist: [],
        };
        set((state) => ({
          trips: [newTrip, ...state.trips],
          activeTripId: newTrip.id,
          selectedDayId: 'all',
          selectedPlaceId: null,
          editingPlaceId: null,
          fitBoundsNonce: state.fitBoundsNonce + 1,
          toast: {
            text: `已创建新行程「${newTrip.title}」`,
            type: 'success',
            nonce: Date.now(),
          },
        }));
      },

      updateTripMeta: (patch) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            ...patch,
          })),
        })),

      deleteTrip: (tripId) =>
        set((state) => {
          const remaining = state.trips.filter((t) => t.id !== tripId);
          if (remaining.length === 0) {
            const fresh = createSeedTrips();
            return {
              trips: fresh,
              activeTripId: fresh[0].id,
              selectedDayId: 'all',
              selectedPlaceId: null,
              editingPlaceId: null,
              fitBoundsNonce: state.fitBoundsNonce + 1,
              toast: {
                text: '已删除最后一个行程并恢复默认示例行程',
                type: 'info',
                nonce: Date.now(),
              },
            };
          }
          const nextActiveId =
            state.activeTripId === tripId ? remaining[0].id : state.activeTripId;
          return {
            trips: remaining,
            activeTripId: nextActiveId,
            selectedDayId: 'all',
            selectedPlaceId: null,
            editingPlaceId: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text: '已删除行程',
              type: 'info',
              nonce: Date.now(),
            },
          };
        }),

      importTrip: (incoming, replaceExisting = false) =>
        set((state) => {
          const normalizedDays = incoming.days.map((d, idx) => ({
            ...d,
            id: d.id || generateId('day'),
            dayIndex: idx + 1,
            color: d.color || DAY_COLORS[idx % DAY_COLORS.length],
            items: syncDayTransits(d.items || []),
          }));
          const cleanTrip: Trip = {
            ...incoming,
            id:
              !replaceExisting && state.trips.some((t) => t.id === incoming.id)
                ? generateId('trip')
                : incoming.id || generateId('trip'),
            exchangeRates:
              incoming.exchangeRates ||
              createDefaultExchangeRates(incoming.baseCurrency || 'CNY'),
            days: normalizedDays.length
              ? normalizedDays
              : [
                  {
                    id: generateId('day'),
                    dayIndex: 1,
                    title: '第 1 天行程',
                    color: DAY_COLORS[0],
                    items: [],
                  },
                ],
            wishlist: incoming.wishlist || [],
          };

          const exists = state.trips.some((t) => t.id === cleanTrip.id);
          const nextTrips =
            replaceExisting && exists
              ? state.trips.map((t) => (t.id === cleanTrip.id ? cleanTrip : t))
              : [cleanTrip, ...state.trips];

          return {
            trips: nextTrips,
            activeTripId: cleanTrip.id,
            selectedDayId: 'all',
            selectedPlaceId: null,
            editingPlaceId: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text: `已成功导入行程「${cleanTrip.title}」`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        }),

      resetDemoTrip: () => {
        const fresh = createSeedTrips()[0];
        set((state) => {
          const filtered = state.trips.filter((t) => t.id !== fresh.id);
          return {
            trips: [fresh, ...filtered],
            activeTripId: fresh.id,
            selectedDayId: 'all',
            selectedPlaceId: null,
            editingPlaceId: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text: '已恢复东京三日示例行程',
              type: 'success',
              nonce: Date.now(),
            },
          };
        });
      },

      setBaseCurrency: (newBase) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => {
            if (trip.baseCurrency === newBase) return trip;
            const pivotRate = trip.exchangeRates[newBase] || 1;
            const codes: CurrencyCode[] = ['CNY', 'JPY', 'KRW', 'USD', 'EUR'];
            const nextRates = {} as Record<CurrencyCode, number>;
            for (const c of codes) {
              if (c === newBase) {
                nextRates[c] = 1;
              } else {
                const raw = (trip.exchangeRates[c] || 1) / pivotRate;
                nextRates[c] = Number(raw.toPrecision(4));
              }
            }
            return {
              ...trip,
              baseCurrency: newBase,
              exchangeRates: nextRates,
            };
          }),
        })),

      updateExchangeRate: (currency, rate) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => {
            if (currency === trip.baseCurrency || !Number.isFinite(rate) || rate <= 0) {
              return trip;
            }
            return {
              ...trip,
              exchangeRates: {
                ...trip.exchangeRates,
                [currency]: rate,
              },
            };
          }),
        })),

      resetExchangeRates: () =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            exchangeRates: createDefaultExchangeRates(trip.baseCurrency),
          })),
          toast: { text: '已重置为参考汇率', type: 'info', nonce: Date.now() },
        })),

      setGeoapifyApiKey: (key) =>
        set({
          geoapifyApiKey: key.trim(),
          toast: {
            text: key.trim()
              ? 'Geoapify Key 已保存至本地，搜索与真实算路已启用'
              : '已清除 Geoapify Key，切换回免费 Photon 搜索模式',
            type: 'success',
            nonce: Date.now(),
          },
        }),

      setMapStyle: (style) => set({ mapStyle: style }),
      setLayoutMode: (mode) => set({ layoutMode: mode }),
      setSplitRatio: (ratio) =>
        set({ splitRatio: Math.max(0.22, Math.min(0.76, ratio)) }),

      addDay: (title) =>
        set((state) => {
          const trip = state.trips.find((t) => t.id === state.activeTripId) ?? state.trips[0];
          const nextIndex = trip.days.length + 1;
          const newDay: DayPlan = {
            id: generateId('day'),
            dayIndex: nextIndex,
            title: title?.trim() || `第 ${nextIndex} 天探索`,
            color: DAY_COLORS[(nextIndex - 1) % DAY_COLORS.length],
            items: [],
          };
          return {
            trips: updateActiveTripInList(state.trips, state.activeTripId, (t) => ({
              ...t,
              days: [...t.days, newDay],
            })),
            selectedDayId: newDay.id,
            toast: {
              text: `已新增 Day ${nextIndex}`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        }),

      updateDayTitle: (dayId, title) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((d) => (d.id === dayId ? { ...d, title } : d)),
          })),
        })),

      deleteDay: (dayId) =>
        set((state) => {
          const trip = state.trips.find((t) => t.id === state.activeTripId) ?? state.trips[0];
          if (trip.days.length <= 1) {
            return {
              toast: { text: '行程至少保留 1 天', type: 'warning', nonce: Date.now() },
            };
          }
          const targetDay = trip.days.find((d) => d.id === dayId);
          if (!targetDay) return state;

          // Move deleted day's items into wishlist so nothing is accidentally lost
          const salvaged = targetDay.items.map((item) => {
            const { transitToNext: _t, ...rest } = item;
            return { ...rest, isPlanB: false };
          });

          const nextDays = trip.days
            .filter((d) => d.id !== dayId)
            .map((d, idx) => ({
              ...d,
              dayIndex: idx + 1,
            }));

          return {
            trips: updateActiveTripInList(state.trips, state.activeTripId, (t) => ({
              ...t,
              days: nextDays,
              wishlist: [...salvaged, ...t.wishlist],
            })),
            selectedDayId: state.selectedDayId === dayId ? 'all' : state.selectedDayId,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text:
                salvaged.length > 0
                  ? `已删除该天，原 ${salvaged.length} 个地点已安全移回待选池`
                  : '已删除该天',
              type: 'info',
              nonce: Date.now(),
            },
          };
        }),

      optimizeDayRoute: (dayId) =>
        set((state) => {
          const trip = state.trips.find((t) => t.id === state.activeTripId) ?? state.trips[0];
          const day = trip.days.find((d) => d.id === dayId);
          if (!day) return state;

          const mainCount = day.items.filter((i) => !i.isPlanB).length;
          if (mainCount <= 2) {
            return {
              toast: {
                text: '至少需要 3 个主行程地点才需要顺路排序',
                type: 'info',
                nonce: Date.now(),
              },
            };
          }

          const { sortedItems, savedMeters } = optimizeDayOrderNearestNeighbor(day.items);

          return {
            trips: updateActiveTripInList(state.trips, state.activeTripId, (t) => ({
              ...t,
              days: t.days.map((d) =>
                d.id === dayId ? { ...d, items: sortedItems } : d
              ),
            })),
            toast: {
              text:
                savedMeters > 30
                  ? `Day ${day.dayIndex} 已按顺路重排，直线距离减少约 ${formatDistance(savedMeters)}`
                  : `Day ${day.dayIndex} 当前顺序已是最近邻最优路线`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        }),

      addPlace: (targetContainerId, placeInput, insertIndex) => {
        const newPlace: PlaceItem = {
          ...placeInput,
          id: generateId('place'),
          isPlanB: targetContainerId === 'wishlist' ? false : placeInput.isPlanB,
        };

        set((state) => {
          const nextTrips = updateActiveTripInList(
            state.trips,
            state.activeTripId,
            (trip) => {
              if (targetContainerId === 'wishlist') {
                const nextWishlist = [...trip.wishlist];
                if (insertIndex !== undefined && insertIndex >= 0) {
                  nextWishlist.splice(insertIndex, 0, newPlace);
                } else {
                  nextWishlist.unshift(newPlace);
                }
                return { ...trip, wishlist: nextWishlist };
              }
              return {
                ...trip,
                days: trip.days.map((day) => {
                  if (day.id !== targetContainerId) return day;
                  const nextItems = [...day.items];
                  if (insertIndex !== undefined && insertIndex >= 0) {
                    nextItems.splice(insertIndex, 0, newPlace);
                  } else {
                    nextItems.push(newPlace);
                  }
                  return { ...day, items: syncDayTransits(nextItems) };
                }),
              };
            }
          );

          const trip = nextTrips.find((t) => t.id === state.activeTripId) ?? nextTrips[0];
          const targetDay = trip.days.find((d) => d.id === targetContainerId);
          const targetLabel = targetDay ? `Day ${targetDay.dayIndex}` : '待选池';

          return {
            trips: nextTrips,
            selectedPlaceId: newPlace.id,
            flyToRequest: {
              lat: newPlace.lat,
              lng: newPlace.lng,
              zoom: 14.2,
              nonce: Date.now(),
            },
            toast: {
              text: `已将「${newPlace.name}」加入${targetLabel}`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        });

        return newPlace;
      },

      updatePlace: (placeId, patch) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => {
            const inWish = trip.wishlist.some((p) => p.id === placeId);
            if (inWish) {
              return {
                ...trip,
                wishlist: trip.wishlist.map((p) =>
                  p.id === placeId ? { ...p, ...patch, isPlanB: false } : p
                ),
              };
            }
            return {
              ...trip,
              days: trip.days.map((day) => {
                if (!day.items.some((p) => p.id === placeId)) return day;
                const coordsChanged = patch.lat !== undefined || patch.lng !== undefined;
                const updatedItems = day.items.map((p) => {
                  if (p.id !== placeId) return p;
                  const merged = { ...p, ...patch };
                  // If coordinates changed, drop stale cached Geoapify route
                  if (coordsChanged && merged.transitToNext?.routeGeoJson) {
                    merged.transitToNext = {
                      ...merged.transitToNext,
                      routeGeoJson: undefined,
                    };
                  }
                  return merged;
                });
                return { ...day, items: syncDayTransits(updatedItems) };
              }),
            };
          }),
        })),

      deletePlace: (placeId) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            wishlist: trip.wishlist.filter((p) => p.id !== placeId),
            days: trip.days.map((day) => {
              if (!day.items.some((p) => p.id === placeId)) return day;
              return {
                ...day,
                items: syncDayTransits(day.items.filter((p) => p.id !== placeId)),
              };
            }),
          })),
          selectedPlaceId:
            state.selectedPlaceId === placeId ? null : state.selectedPlaceId,
          editingPlaceId:
            state.editingPlaceId === placeId ? null : state.editingPlaceId,
          toast: { text: '已移除该地点', type: 'info', nonce: Date.now() },
        })),

      togglePlanB: (placeId) =>
        set((state) => {
          let toggledName = '';
          let nextIsPlanB = false;

          const nextTrips = updateActiveTripInList(
            state.trips,
            state.activeTripId,
            (trip) => ({
              ...trip,
              days: trip.days.map((day) => {
                if (!day.items.some((p) => p.id === placeId)) return day;
                const updated = day.items.map((p) => {
                  if (p.id !== placeId) return p;
                  toggledName = p.name;
                  nextIsPlanB = !p.isPlanB;
                  return { ...p, isPlanB: nextIsPlanB };
                });
                return { ...day, items: syncDayTransits(updated) };
              }),
            })
          );

          return {
            trips: nextTrips,
            toast: toggledName
              ? {
                  text: nextIsPlanB
                    ? `「${toggledName}」已转为备选 (Plan B)，不参与主连线与时长统计`
                    : `「${toggledName}」已恢复为主行程站点`,
                  type: 'info',
                  nonce: Date.now(),
                }
              : state.toast,
          };
        }),

      moveWishlistToDay: (placeId, dayId) => {
        get().movePlaceBetweenContainers(placeId, 'wishlist', dayId);
      },

      movePlaceBetweenContainers: (
        placeId,
        sourceContainerId,
        targetContainerId,
        targetIndex
      ) =>
        set((state) => {
          const nextTrips = updateActiveTripInList(
            state.trips,
            state.activeTripId,
            (trip) => {
              // 1. Extract item from source
              let movedItem: PlaceItem | undefined;
              let nextWishlist = [...trip.wishlist];
              let nextDays = trip.days.map((d) => ({ ...d, items: [...d.items] }));

              if (sourceContainerId === 'wishlist') {
                const idx = nextWishlist.findIndex((p) => p.id === placeId);
                if (idx === -1) return trip;
                [movedItem] = nextWishlist.splice(idx, 1);
              } else {
                const srcDay = nextDays.find((d) => d.id === sourceContainerId);
                if (!srcDay) return trip;
                const idx = srcDay.items.findIndex((p) => p.id === placeId);
                if (idx === -1) return trip;
                [movedItem] = srcDay.items.splice(idx, 1);
              }

              if (!movedItem) return trip;

              // Clear stale route if moving across containers
              if (sourceContainerId !== targetContainerId) {
                const { transitToNext: _removed, ...clean } = movedItem;
                movedItem = {
                  ...clean,
                  isPlanB: targetContainerId === 'wishlist' ? false : clean.isPlanB,
                };
              }

              // 2. Insert into target
              if (targetContainerId === 'wishlist') {
                const insertAt =
                  targetIndex !== undefined && targetIndex >= 0
                    ? Math.min(targetIndex, nextWishlist.length)
                    : nextWishlist.length;
                nextWishlist.splice(insertAt, 0, movedItem);
              } else {
                const tgtDay = nextDays.find((d) => d.id === targetContainerId);
                if (!tgtDay) return trip;
                const insertAt =
                  targetIndex !== undefined && targetIndex >= 0
                    ? Math.min(targetIndex, tgtDay.items.length)
                    : tgtDay.items.length;
                tgtDay.items.splice(insertAt, 0, movedItem);
              }

              // 3. Re-sync transits for affected days
              nextDays = nextDays.map((d) => {
                if (d.id === sourceContainerId || d.id === targetContainerId) {
                  return { ...d, items: syncDayTransits(d.items) };
                }
                return d;
              });

              return {
                ...trip,
                wishlist: nextWishlist,
                days: nextDays,
              };
            }
          );

          return { trips: nextTrips };
        }),

      updateTransitMode: (dayId, placeId, mode) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const mainItems = day.items.filter((i) => !i.isPlanB);
              const mainIdx = mainItems.findIndex((i) => i.id === placeId);
              const nextMain = mainIdx >= 0 ? mainItems[mainIdx + 1] : undefined;
              if (!nextMain) return day;

              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId) return item;
                  const straight = haversineDistanceMeters(
                    item.lat,
                    item.lng,
                    nextMain.lat,
                    nextMain.lng
                  );
                  const existing = item.transitToNext;
                  const keepManual = existing?.isManualOverride ?? false;
                  return {
                    ...item,
                    transitToNext: {
                      mode,
                      distanceMeters: Math.round(straight * 1.3),
                      durationMinutes: keepManual
                        ? existing!.durationMinutes
                        : estimateDurationMinutes(straight, mode),
                      isManualOverride: keepManual,
                      routeTargetId: nextMain.id,
                      // Mode changed, clear previously cached mode-specific routeGeoJson
                      routeGeoJson: undefined,
                    },
                  };
                }),
              };
            }),
          })),
        })),

      updateTransitDuration: (dayId, placeId, durationMinutes) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId || !item.transitToNext) return item;
                  return {
                    ...item,
                    transitToNext: {
                      ...item.transitToNext,
                      durationMinutes: Math.max(1, Math.round(durationMinutes)),
                      isManualOverride: true,
                    },
                  };
                }),
              };
            }),
          })),
        })),

      resetTransitManualOverride: (dayId, placeId) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const mainItems = day.items.filter((i) => !i.isPlanB);
              const mainIdx = mainItems.findIndex((i) => i.id === placeId);
              const nextMain = mainIdx >= 0 ? mainItems[mainIdx + 1] : undefined;
              if (!nextMain) return day;
              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId || !item.transitToNext) return item;
                  const straight = haversineDistanceMeters(
                    item.lat,
                    item.lng,
                    nextMain.lat,
                    nextMain.lng
                  );
                  return {
                    ...item,
                    transitToNext: {
                      ...item.transitToNext,
                      distanceMeters: Math.round(straight * 1.3),
                      durationMinutes: estimateDurationMinutes(
                        straight,
                        item.transitToNext.mode
                      ),
                      isManualOverride: false,
                    },
                  };
                }),
              };
            }),
          })),
        })),

      cacheGeoapifyRoute: (dayId, placeId, payload) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId || !item.transitToNext) return item;
                  return {
                    ...item,
                    transitToNext: {
                      ...item.transitToNext,
                      routeGeoJson: payload.routeGeoJson,
                      routeTargetId: payload.targetId,
                      distanceMeters: payload.distanceMeters,
                      durationMinutes: item.transitToNext.isManualOverride
                        ? item.transitToNext.durationMinutes
                        : payload.durationMinutes,
                    },
                  };
                }),
              };
            }),
          })),
          toast: {
            text: '已获取真实贴路导航路径并缓存至本地',
            type: 'success',
            nonce: Date.now(),
          },
        })),

      clearCachedRoute: (dayId, placeId) =>
        set((state) => ({
          trips: updateActiveTripInList(state.trips, state.activeTripId, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const items = day.items.map((item) => {
                if (item.id !== placeId || !item.transitToNext) return item;
                return {
                  ...item,
                  transitToNext: {
                    ...item.transitToNext,
                    routeGeoJson: undefined,
                  },
                };
              });
              return { ...day, items: syncDayTransits(items) };
            }),
          })),
        })),

      setSelectedDayId: (dayId) =>
        set((state) => ({
          selectedDayId: dayId,
          fitBoundsNonce: state.fitBoundsNonce + 1,
        })),

      selectPlaceFromList: (placeId) =>
        set((state) => {
          const trip =
            state.sharedPreviewTrip ??
            state.trips.find((t) => t.id === state.activeTripId) ??
            state.trips[0];
          const place = findPlaceInTrip(trip, placeId);
          if (!place) return { selectedPlaceId: placeId };
          return {
            selectedPlaceId: placeId,
            flyToRequest: {
              lat: place.lat,
              lng: place.lng,
              zoom: 14.5,
              nonce: Date.now(),
            },
          };
        }),

      selectPlaceFromMap: (placeId) =>
        set({
          selectedPlaceId: placeId,
          scrollToPlaceRequest: { placeId, nonce: Date.now() },
        }),

      clearSelection: () => set({ selectedPlaceId: null }),
      openPlaceDrawer: (placeId) => set({ editingPlaceId: placeId }),
      setIsPickingOnMap: (picking) =>
        set({ isPickingOnMap: picking, pendingMapPick: null }),
      setPendingMapPick: (coords) => set({ pendingMapPick: coords }),
      triggerFitBounds: () =>
        set((state) => ({ fitBoundsNonce: state.fitBoundsNonce + 1 })),
      showToast: (text, type = 'info') =>
        set({ toast: { text, type, nonce: Date.now() } }),
      clearToast: () => set({ toast: null }),
    }),
    {
      name: 'triparc-storage',
      version: 1,
      partialize: (state) => ({
        trips: state.trips,
        activeTripId: state.activeTripId,
        mapStyle: state.mapStyle,
        layoutMode: state.layoutMode,
        splitRatio: state.splitRatio,
        geoapifyApiKey: state.geoapifyApiKey,
      }),
    }
  )
);

/**
 * Convenience reactive hook that returns either the active shared preview trip
 * (when opening a friend's #share=... link) or the user's currently selected local trip.
 */
export function useActiveTrip(): Trip {
  return useTripStore(
    (s) =>
      s.sharedPreviewTrip ??
      s.trips.find((t) => t.id === s.activeTripId) ??
      s.trips[0]
  );
}

