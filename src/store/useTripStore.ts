import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  Trip,
  DayPlan,
  PlaceItem,
  CurrencyCode,
  TransitMode,
  TransitLeg,
  MapStyleId,
  LayoutMode,
  RouteGeoJson,
  DAY_COLORS,
  createDefaultExchangeRates,
} from '../types/trip';
import { createSeedTrips, DEMO_TOKYO_TRIP_UUID } from '../data/seedTrips';
import {
  syncDayTransits,
  buildDayHierarchy,
  haversineDistanceMeters,
  estimateDurationMinutes,
  optimizeDayOrderNearestNeighbor,
  formatDistance,
} from '../utils/geo';
import {
  normalizeTransitInfo,
  pickPrimaryModeFromLegs,
  sanitizeTransitLegs,
} from '../utils/transitLegs';
import {
  normalizePlaceNoteFields,
  sanitizeNoteCardsArray,
  serializeNoteCardsToLegacyNotes,
} from '../utils/noteCards';
import type { CloudConflictInfo } from '../services/supabaseSync';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | undefined | null): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function generateTripUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC 4122 v4 fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Normalize a Trip record in-place (immutably):
 * - Upgrades non-UUID trip IDs to stable UUIDs (deterministic for demo trip, random v4 for custom)
 * - Ensures every DayPlan and every PlaceItem (in days & wishlist) has a stable non-empty `id`
 * - Ensures createdAt / updatedAt timestamps exist
 */
export function normalizeTripRecord(trip: Trip): Trip {
  const now = Date.now();
  let normalizedId = trip.id;
  if (!isValidUuid(normalizedId)) {
    normalizedId =
      normalizedId === 'trip-tokyo-demo'
        ? DEMO_TOKYO_TRIP_UUID
        : generateTripUuid();
  }

  const normalizedDays: DayPlan[] = (trip.days || []).map((day, dIdx) => {
    const rawItems = (day.items || []).map((p) => {
      const id = p.id && p.id.trim() ? p.id.trim() : generateId('place');
      return normalizePlaceNoteFields({
        ...p,
        id,
      });
    });
    return {
      ...day,
      id: day.id && day.id.trim() ? day.id.trim() : generateId('day'),
      dayIndex: dIdx + 1,
      color: day.color || DAY_COLORS[dIdx % DAY_COLORS.length],
      items: syncDayTransits(rawItems),
    };
  });

  const normalizedWishlist: PlaceItem[] = (trip.wishlist || []).map((p) => {
    const id = p.id && p.id.trim() ? p.id.trim() : generateId('place');
    const { parentId: _p, transitToNext: _t, ...rest } = p;
    return normalizePlaceNoteFields({
      ...rest,
      id,
      isPlanB: false,
    });
  });

  const createdAt =
    typeof trip.createdAt === 'number' && Number.isFinite(trip.createdAt)
      ? trip.createdAt
      : now;
  const updatedAt =
    typeof trip.updatedAt === 'number' && Number.isFinite(trip.updatedAt)
      ? trip.updatedAt
      : createdAt;

  return {
    ...trip,
    id: normalizedId,
    exchangeRates:
      trip.exchangeRates || createDefaultExchangeRates(trip.baseCurrency || 'CNY'),
    days:
      normalizedDays.length > 0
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
    wishlist: normalizedWishlist,
    createdAt,
    updatedAt,
  };
}

function normalizeTripsCollection(
  rawTrips: Trip[],
  activeTripId: string
): { trips: Trip[]; activeTripId: string; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const trips: Trip[] = [];

  for (const raw of rawTrips) {
    if (!raw || typeof raw !== 'object') continue;
    let normalized = normalizeTripRecord(raw);
    if (usedIds.has(normalized.id)) {
      normalized = { ...normalized, id: generateTripUuid() };
    }
    usedIds.add(normalized.id);
    if (raw.id !== normalized.id) {
      idMap.set(raw.id, normalized.id);
    }
    trips.push(normalized);
  }

  if (trips.length === 0) {
    const fresh = createSeedTrips();
    return { trips: fresh, activeTripId: fresh[0].id, idMap };
  }

  const mappedActive = idMap.get(activeTripId) ?? activeTripId;
  const finalActive = trips.some((t) => t.id === mappedActive)
    ? mappedActive
    : trips[0].id;

  return { trips, activeTripId: finalActive, idMap };
}

export interface ToastNotice {
  text: string;
  type: 'info' | 'success' | 'warning' | 'error';
  nonce: number;
  durationMs?: number;
  action?: {
    label: string;
    kind: 'undo-optimize';
  };
}

export interface RouteOptimizeUndoSnapshot {
  tripId: string;
  dayId: string;
  dayIndex: number;
  previousItems: PlaceItem[];
  createdAt: number;
}

export type CloudSyncStatus =
  | 'local'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'conflict'
  | 'error';

export interface CloudUserInfo {
  id: string;
  email: string;
}

interface TripStoreState {
  // Persisted domain & preference state
  trips: Trip[];
  activeTripId: string;
  mapStyle: MapStyleId;
  layoutMode: LayoutMode;
  splitRatio: number;
  geoapifyApiKey: string;

  // Persisted Cloud Sync queue & settings overrides
  dirtyTripIds: string[];
  deletedTripIds: string[];
  cloudOwnerUserId: string | null;
  lastCloudSyncAt: number | null;
  supabaseUrlOverride: string;
  supabaseAnonKeyOverride: string;

  // Ephemeral Cloud Sync UI state
  cloudUser: CloudUserInfo | null;
  cloudSyncStatus: CloudSyncStatus;
  cloudErrorMessage: string | null;
  cloudConflict: CloudConflictInfo | null;
  localMutationNonce: number;
  cloudPullRequestNonce: number;

  // Ephemeral interactive UI state
  sharedPreviewTrip: Trip | null;
  selectedDayId: string; // 'all' or DayPlan.id
  selectedPlaceId: string | null;
  viewingPlaceId: string | null;
  editingPlaceId: string | null;
  isPickingOnMap: boolean;
  pendingMapPick: { lat: number; lng: number } | null;
  flyToRequest: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  fitBoundsNonce: number;
  scrollToPlaceRequest: { placeId: string; nonce: number } | null;
  lastRouteOptimizeUndo: RouteOptimizeUndoSnapshot | null;
  toast: ToastNotice | null;

  // Helpers
  getActiveTrip: () => Trip;

  // Cloud Sync internal store actions
  setCloudUser: (user: CloudUserInfo | null) => void;
  setCloudSyncMeta: (patch: {
    status?: CloudSyncStatus;
    errorMessage?: string | null;
    lastSyncAt?: number | null;
    ownerUserId?: string | null;
  }) => void;
  setCloudConflict: (conflict: CloudConflictInfo | null) => void;
  setSupabaseOverrides: (url: string, anonKey: string) => void;
  applyCloudSnapshot: (
    trips: Trip[],
    ownerUserId: string,
    options?: { clearDirtyIds?: string[]; clearDeletedIds?: string[] }
  ) => void;
  markTripsSynced: (
    synced: Array<{ id: string; version: number; updatedAt: number }>,
    deletedIds: string[]
  ) => void;
  resolveConflictUseRemote: (conflict: CloudConflictInfo) => void;
  resolveConflictAfterForceLocal: (
    tripId: string,
    newVersion: number,
    updatedAt: number
  ) => void;
  resolveConflictSaveCopy: (conflict: CloudConflictInfo) => void;
  requestCloudPull: () => void;
  prepareGuestSignOut: () => void;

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
  undoLastRouteOptimize: () => void;

  // Place & DnD actions
  addPlace: (
    targetContainerId: string, // 'wishlist' or dayId
    placeInput: Omit<PlaceItem, 'id'>,
    insertIndex?: number
  ) => PlaceItem;
  updatePlace: (placeId: string, patch: Partial<PlaceItem>) => void;
  deletePlace: (placeId: string) => void;
  togglePlanB: (placeId: string) => void;
  setPlaceParent: (
    dayId: string,
    placeId: string,
    parentId: string | null
  ) => void;
  reorderChildPlace: (
    dayId: string,
    childId: string,
    delta: -1 | 1
  ) => void;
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
  updateTransitLegs: (
    dayId: string,
    placeId: string,
    legs: TransitLeg[]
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
  openPlaceDetail: (placeId: string | null) => void;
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

function addUniqueId(list: string[], id: string): string[] {
  return list.includes(id) ? list : [...list, id];
}

function mutateActiveTripInState(
  state: TripStoreState,
  updater: (trip: Trip) => Trip
): Pick<
  TripStoreState,
  'trips' | 'dirtyTripIds' | 'localMutationNonce' | 'lastRouteOptimizeUndo'
> {
  const now = Date.now();
  const targetId = state.activeTripId;
  const nextTrips = state.trips.map((t) => {
    if (t.id !== targetId) return t;
    const updated = updater(t);
    return {
      ...updated,
      updatedAt: now,
    };
  });
  return {
    trips: nextTrips,
    dirtyTripIds: addUniqueId(state.dirtyTripIds, targetId),
    localMutationNonce: state.localMutationNonce + 1,
    lastRouteOptimizeUndo: null,
  };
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

      dirtyTripIds: [],
      deletedTripIds: [],
      cloudOwnerUserId: null,
      lastCloudSyncAt: null,
      supabaseUrlOverride: '',
      supabaseAnonKeyOverride: '',

      cloudUser: null,
      cloudSyncStatus: 'local',
      cloudErrorMessage: null,
      cloudConflict: null,
      localMutationNonce: 0,
      cloudPullRequestNonce: 0,

      sharedPreviewTrip: null,
      selectedDayId: 'all',
      selectedPlaceId: null,
      viewingPlaceId: null,
      editingPlaceId: null,
      isPickingOnMap: false,
      pendingMapPick: null,
      flyToRequest: null,
      fitBoundsNonce: 1,
      scrollToPlaceRequest: null,
      lastRouteOptimizeUndo: null,
      toast: null,

      getActiveTrip: () => {
        const { sharedPreviewTrip, trips, activeTripId } = get();
        if (sharedPreviewTrip) return sharedPreviewTrip;
        return trips.find((t) => t.id === activeTripId) ?? trips[0];
      },

      setCloudUser: (user) =>
        set((state) => ({
          cloudUser: user,
          cloudSyncStatus: user ? state.cloudSyncStatus : 'local',
          cloudErrorMessage: user ? state.cloudErrorMessage : null,
          cloudConflict: user ? state.cloudConflict : null,
        })),

      setCloudSyncMeta: (patch) =>
        set((state) => ({
          cloudSyncStatus: patch.status ?? state.cloudSyncStatus,
          cloudErrorMessage:
            patch.errorMessage !== undefined
              ? patch.errorMessage
              : state.cloudErrorMessage,
          lastCloudSyncAt:
            patch.lastSyncAt !== undefined
              ? patch.lastSyncAt
              : state.lastCloudSyncAt,
          cloudOwnerUserId:
            patch.ownerUserId !== undefined
              ? patch.ownerUserId
              : state.cloudOwnerUserId,
        })),

      setCloudConflict: (conflict) =>
        set((state) => ({
          cloudConflict: conflict,
          cloudSyncStatus: conflict
            ? 'conflict'
            : state.cloudSyncStatus === 'conflict'
              ? state.cloudUser
                ? 'synced'
                : 'local'
              : state.cloudSyncStatus,
        })),

      setSupabaseOverrides: (url, anonKey) =>
        set({
          supabaseUrlOverride: url.trim(),
          supabaseAnonKeyOverride: anonKey.trim(),
        }),

      applyCloudSnapshot: (incomingTrips, ownerUserId, options) =>
        set((state) => {
          const safeTrips =
            incomingTrips.length > 0
              ? incomingTrips.map((t) => normalizeTripRecord(t))
              : createSeedTrips();

          const nextActiveId = safeTrips.some((t) => t.id === state.activeTripId)
            ? state.activeTripId
            : safeTrips[0].id;

          const clearDirty = new Set(options?.clearDirtyIds ?? []);
          const clearDeleted = new Set(options?.clearDeletedIds ?? []);

          return {
            trips: safeTrips,
            activeTripId: nextActiveId,
            cloudOwnerUserId: ownerUserId,
            dirtyTripIds:
              options?.clearDirtyIds === undefined
                ? []
                : state.dirtyTripIds.filter((id) => !clearDirty.has(id)),
            deletedTripIds:
              options?.clearDeletedIds === undefined
                ? []
                : state.deletedTripIds.filter((id) => !clearDeleted.has(id)),
            lastCloudSyncAt: Date.now(),
          };
        }),

      markTripsSynced: (synced, deletedIds) =>
        set((state) => {
          const syncedMap = new Map(synced.map((s) => [s.id, s]));
          const deletedSet = new Set(deletedIds);

          const nextTrips = state.trips.map((t) => {
            const entry = syncedMap.get(t.id);
            if (!entry) return t;
            return {
              ...t,
              version: entry.version,
              updatedAt: Math.max(t.updatedAt ?? 0, entry.updatedAt),
            };
          });

          return {
            trips: nextTrips,
            dirtyTripIds: state.dirtyTripIds.filter((id) => !syncedMap.has(id)),
            deletedTripIds: state.deletedTripIds.filter(
              (id) => !deletedSet.has(id)
            ),
            lastCloudSyncAt: Date.now(),
          };
        }),

      resolveConflictUseRemote: (conflict) =>
        set((state) => ({
          trips: state.trips.map((t) =>
            t.id === conflict.tripId ? conflict.remoteTrip : t
          ),
          dirtyTripIds: state.dirtyTripIds.filter(
            (id) => id !== conflict.tripId
          ),
          cloudConflict: null,
          cloudSyncStatus: 'synced',
          lastCloudSyncAt: Date.now(),
          fitBoundsNonce: state.fitBoundsNonce + 1,
          toast: {
            text: `已采用云端版本（v${conflict.remoteVersion}）「${conflict.remoteTrip.title}」`,
            type: 'info',
            nonce: Date.now(),
          },
        })),

      resolveConflictAfterForceLocal: (tripId, newVersion, updatedAt) =>
        set((state) => ({
          trips: state.trips.map((t) =>
            t.id === tripId
              ? { ...t, version: newVersion, updatedAt }
              : t
          ),
          dirtyTripIds: state.dirtyTripIds.filter((id) => id !== tripId),
          cloudConflict: null,
          cloudSyncStatus: 'synced',
          lastCloudSyncAt: Date.now(),
          toast: {
            text: `已保留本地修改并覆盖云端（更新至 v${newVersion}）`,
            type: 'success',
            nonce: Date.now(),
          },
        })),

      resolveConflictSaveCopy: (conflict) =>
        set((state) => {
          const now = Date.now();
          const copyId = generateTripUuid();
          const localCopy: Trip = {
            ...conflict.localTrip,
            id: copyId,
            title: `${conflict.localTrip.title}（本地副本）`,
            version: undefined,
            createdAt: now,
            updatedAt: now,
          };
          const replaced = state.trips.map((t) =>
            t.id === conflict.tripId ? conflict.remoteTrip : t
          );
          return {
            trips: [localCopy, ...replaced],
            activeTripId: copyId,
            dirtyTripIds: addUniqueId(
              state.dirtyTripIds.filter((id) => id !== conflict.tripId),
              copyId
            ),
            cloudConflict: null,
            localMutationNonce: state.localMutationNonce + 1,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            toast: {
              text: `已保留云端版本，并将本地修改另存为「${localCopy.title}」`,
              type: 'success',
              nonce: Date.now(),
            },
          };
        }),

      requestCloudPull: () =>
        set((state) => ({
          cloudPullRequestNonce: state.cloudPullRequestNonce + 1,
        })),

      prepareGuestSignOut: () =>
        set({
          cloudUser: null,
          cloudSyncStatus: 'local',
          cloudErrorMessage: null,
          cloudConflict: null,
          dirtyTripIds: [],
          deletedTripIds: [],
        }),

      enterSharedPreview: (trip) =>
        set((state) => ({
          sharedPreviewTrip: normalizeTripRecord(trip),
          selectedDayId: 'all',
          selectedPlaceId: null,
          viewingPlaceId: null,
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
          const now = Date.now();
          const cloned: Trip = normalizeTripRecord({
            ...shared,
            id: generateTripUuid(),
            version: undefined,
            createdAt: now,
            updatedAt: now,
          });
          return {
            trips: [cloned, ...state.trips],
            activeTripId: cloned.id,
            dirtyTripIds: addUniqueId(state.dirtyTripIds, cloned.id),
            localMutationNonce: state.localMutationNonce + 1,
            sharedPreviewTrip: null,
            selectedDayId: 'all',
            selectedPlaceId: null,
            viewingPlaceId: null,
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
          viewingPlaceId: null,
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
            viewingPlaceId: null,
            editingPlaceId: null,
            isPickingOnMap: false,
            pendingMapPick: null,
            lastRouteOptimizeUndo: null,
            fitBoundsNonce: state.fitBoundsNonce + 1,
            cloudPullRequestNonce: state.cloudPullRequestNonce + 1,
          };
        }),

      createTrip: ({ title, startDate, dayCount, baseCurrency }) => {
        const count = Math.max(1, Math.min(21, dayCount));
        const now = Date.now();
        const days: DayPlan[] = Array.from({ length: count }, (_, idx) => ({
          id: generateId('day'),
          dayIndex: idx + 1,
          title: `第 ${idx + 1} 天行程`,
          color: DAY_COLORS[idx % DAY_COLORS.length],
          items: [],
        }));
        const newTrip: Trip = {
          id: generateTripUuid(),
          title: title.trim() || '我的新旅行',
          startDate,
          baseCurrency,
          exchangeRates: createDefaultExchangeRates(baseCurrency),
          days,
          wishlist: [],
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          trips: [newTrip, ...state.trips],
          activeTripId: newTrip.id,
          dirtyTripIds: addUniqueId(state.dirtyTripIds, newTrip.id),
          localMutationNonce: state.localMutationNonce + 1,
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
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            ...patch,
          })),
        })),

      deleteTrip: (tripId) =>
        set((state) => {
          const remaining = state.trips.filter((t) => t.id !== tripId);
          const nextDeleted =
            state.cloudUser && isValidUuid(tripId)
              ? addUniqueId(state.deletedTripIds, tripId)
              : state.deletedTripIds;
          const nextDirty = state.dirtyTripIds.filter((id) => id !== tripId);

          if (remaining.length === 0) {
            const fresh = createSeedTrips();
            return {
              trips: fresh,
              activeTripId: fresh[0].id,
              dirtyTripIds: nextDirty,
              deletedTripIds: nextDeleted,
              localMutationNonce: state.localMutationNonce + 1,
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
            dirtyTripIds: nextDirty,
            deletedTripIds: nextDeleted,
            localMutationNonce: state.localMutationNonce + 1,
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
          const now = Date.now();
          const normalizedDays = incoming.days.map((d, idx) => ({
            ...d,
            id: d.id || generateId('day'),
            dayIndex: idx + 1,
            color: d.color || DAY_COLORS[idx % DAY_COLORS.length],
            items: syncDayTransits(
              (d.items || []).map((p) =>
                normalizePlaceNoteFields({
                  ...p,
                  id: p.id && p.id.trim() ? p.id.trim() : generateId('place'),
                })
              )
            ),
          }));

          const incomingValidId = isValidUuid(incoming.id)
            ? incoming.id
            : generateTripUuid();
          const targetId =
            !replaceExisting && state.trips.some((t) => t.id === incomingValidId)
              ? generateTripUuid()
              : incomingValidId;

          const existingMatch = state.trips.find((t) => t.id === targetId);

          const cleanTrip: Trip = {
            ...incoming,
            id: targetId,
            version:
              replaceExisting && existingMatch
                ? existingMatch.version
                : undefined,
            createdAt: incoming.createdAt || now,
            updatedAt: now,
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
            wishlist: (incoming.wishlist || []).map((p) =>
              normalizePlaceNoteFields({
                ...p,
                id: p.id && p.id.trim() ? p.id.trim() : generateId('place'),
                isPlanB: false,
              })
            ),
          };

          const exists = state.trips.some((t) => t.id === cleanTrip.id);
          const nextTrips =
            replaceExisting && exists
              ? state.trips.map((t) => (t.id === cleanTrip.id ? cleanTrip : t))
              : [cleanTrip, ...state.trips];

          return {
            trips: nextTrips,
            activeTripId: cleanTrip.id,
            dirtyTripIds: addUniqueId(state.dirtyTripIds, cleanTrip.id),
            deletedTripIds: state.deletedTripIds.filter(
              (id) => id !== cleanTrip.id
            ),
            localMutationNonce: state.localMutationNonce + 1,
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
        const now = Date.now();
        const freshBase = createSeedTrips()[0];
        set((state) => {
          const existingDemo = state.trips.find((t) => t.id === freshBase.id);
          const fresh: Trip = {
            ...freshBase,
            version: existingDemo?.version,
            updatedAt: now,
          };
          const filtered = state.trips.filter((t) => t.id !== fresh.id);
          return {
            trips: [fresh, ...filtered],
            activeTripId: fresh.id,
            dirtyTripIds: addUniqueId(state.dirtyTripIds, fresh.id),
            deletedTripIds: state.deletedTripIds.filter((id) => id !== fresh.id),
            localMutationNonce: state.localMutationNonce + 1,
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
          ...mutateActiveTripInState(state, (trip) => {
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
          ...mutateActiveTripInState(state, (trip) => {
            if (
              currency === trip.baseCurrency ||
              !Number.isFinite(rate) ||
              rate <= 0
            ) {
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
          ...mutateActiveTripInState(state, (trip) => ({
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
          const trip =
            state.trips.find((t) => t.id === state.activeTripId) ??
            state.trips[0];
          const nextIndex = trip.days.length + 1;
          const newDay: DayPlan = {
            id: generateId('day'),
            dayIndex: nextIndex,
            title: title?.trim() || `第 ${nextIndex} 天探索`,
            color: DAY_COLORS[(nextIndex - 1) % DAY_COLORS.length],
            items: [],
          };
          return {
            ...mutateActiveTripInState(state, (t) => ({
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
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((d) => (d.id === dayId ? { ...d, title } : d)),
          })),
        })),

      deleteDay: (dayId) =>
        set((state) => {
          const trip =
            state.trips.find((t) => t.id === state.activeTripId) ??
            state.trips[0];
          if (trip.days.length <= 1) {
            return {
              toast: {
                text: '行程至少保留 1 天',
                type: 'warning',
                nonce: Date.now(),
              },
            };
          }
          const targetDay = trip.days.find((d) => d.id === dayId);
          if (!targetDay) return state;

          const salvaged = targetDay.items.map((item) => {
            const { transitToNext: _t, parentId: _p, ...rest } = item;
            return { ...rest, isPlanB: false };
          });

          const nextDays = trip.days
            .filter((d) => d.id !== dayId)
            .map((d, idx) => ({
              ...d,
              dayIndex: idx + 1,
            }));

          return {
            ...mutateActiveTripInState(state, (t) => ({
              ...t,
              days: nextDays,
              wishlist: [...salvaged, ...t.wishlist],
            })),
            selectedDayId:
              state.selectedDayId === dayId ? 'all' : state.selectedDayId,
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
          const trip =
            state.trips.find((t) => t.id === state.activeTripId) ??
            state.trips[0];
          const day = trip.days.find((d) => d.id === dayId);
          if (!day) return state;

          const hierarchy = buildDayHierarchy(day.items);
          if (hierarchy.topLevelMain.length <= 2) {
            return {
              toast: {
                text: '至少需要 3 个顶级主行程地点才需要顺路排序',
                type: 'info',
                nonce: Date.now(),
              },
            };
          }

          const previousItems: PlaceItem[] = JSON.parse(
            JSON.stringify(day.items)
          );
          const { sortedItems, savedMeters, changed } =
            optimizeDayOrderNearestNeighbor(day.items);

          if (!changed) {
            return {
              toast: {
                text: `Day ${day.dayIndex} 当前顺序已是最近邻最优路线`,
                type: 'info',
                nonce: Date.now(),
              },
            };
          }

          return {
            ...mutateActiveTripInState(state, (t) => ({
              ...t,
              days: t.days.map((d) =>
                d.id === dayId ? { ...d, items: sortedItems } : d
              ),
            })),
            lastRouteOptimizeUndo: {
              tripId: trip.id,
              dayId,
              dayIndex: day.dayIndex,
              previousItems,
              createdAt: Date.now(),
            },
            toast: {
              text:
                savedMeters > 30
                  ? `Day ${day.dayIndex} 已按顺路重排，直线距离减少约 ${formatDistance(savedMeters)}`
                  : `Day ${day.dayIndex} 已按顺路重排`,
              type: 'success',
              nonce: Date.now(),
              durationMs: 12000,
              action: {
                label: '撤销',
                kind: 'undo-optimize',
              },
            },
          };
        }),

      undoLastRouteOptimize: () =>
        set((state) => {
          const snapshot = state.lastRouteOptimizeUndo;
          if (!snapshot || snapshot.tripId !== state.activeTripId) {
            return state;
          }
          const restoredItems: PlaceItem[] = JSON.parse(
            JSON.stringify(snapshot.previousItems)
          );
          return {
            ...mutateActiveTripInState(state, (t) => ({
              ...t,
              days: t.days.map((d) =>
                d.id === snapshot.dayId ? { ...d, items: restoredItems } : d
              ),
            })),
            lastRouteOptimizeUndo: null,
            toast: {
              text: `已撤销 Day ${snapshot.dayIndex} 顺路排序，恢复原顺序与各段交通数据`,
              type: 'info',
              nonce: Date.now(),
            },
          };
        }),

      addPlace: (targetContainerId, placeInput, insertIndex) => {
        const newPlace: PlaceItem = normalizePlaceNoteFields({
          ...placeInput,
          id: generateId('place'),
          isPlanB:
            targetContainerId === 'wishlist' ? false : placeInput.isPlanB,
        });

        set((state) => {
          const mutated = mutateActiveTripInState(state, (trip) => {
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
          });

          const trip =
            mutated.trips.find((t) => t.id === state.activeTripId) ??
            mutated.trips[0];
          const targetDay = trip.days.find((d) => d.id === targetContainerId);
          const targetLabel = targetDay ? `Day ${targetDay.dayIndex}` : '待选池';

          return {
            ...mutated,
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
        set((state) => {
          const applyPlacePatch = (
            existing: PlaceItem,
            forceNotPlanB: boolean
          ): PlaceItem => {
            const merged: PlaceItem = {
              ...existing,
              ...patch,
              ...(forceNotPlanB ? { isPlanB: false } : {}),
            };
            if (patch.noteCards !== undefined) {
              const sanitized = sanitizeNoteCardsArray(patch.noteCards);
              merged.noteCards = sanitized;
              merged.notes = serializeNoteCardsToLegacyNotes(sanitized);
            } else if (patch.notes !== undefined) {
              const migrated = normalizePlaceNoteFields({
                id: merged.id,
                notes: patch.notes,
                noteCards: undefined,
              });
              merged.noteCards = migrated.noteCards;
              merged.notes = migrated.notes;
            }
            return merged;
          };

          return {
            ...mutateActiveTripInState(state, (trip) => {
              const inWish = trip.wishlist.some((p) => p.id === placeId);
              if (inWish) {
                return {
                  ...trip,
                  wishlist: trip.wishlist.map((p) =>
                    p.id === placeId ? applyPlacePatch(p, true) : p
                  ),
                };
              }
              return {
                ...trip,
                days: trip.days.map((day) => {
                  if (!day.items.some((p) => p.id === placeId)) return day;
                  const coordsChanged =
                    patch.lat !== undefined || patch.lng !== undefined;
                  const updatedItems = day.items.map((p) => {
                    if (p.id !== placeId) return p;
                    const merged = applyPlacePatch(p, false);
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
          };
        }),

      deletePlace: (placeId) =>
        set((state) => {
          let deletedName = '';
          let promotedCount = 0;

          const mutated = mutateActiveTripInState(state, (trip) => ({
            ...trip,
            wishlist: trip.wishlist.filter((p) => {
              if (p.id === placeId) {
                deletedName = p.name;
                return false;
              }
              return true;
            }),
            days: trip.days.map((day) => {
              const target = day.items.find((p) => p.id === placeId);
              if (!target) return day;
              deletedName = target.name;
              const remaining: PlaceItem[] = [];
              for (const p of day.items) {
                if (p.id === placeId) continue;
                if (p.parentId === placeId) {
                  promotedCount += 1;
                  const { parentId: _p, transitToNext: _t, ...rest } = p;
                  remaining.push(rest);
                } else {
                  remaining.push(p);
                }
              }
              return {
                ...day,
                items: syncDayTransits(remaining),
              };
            }),
          }));

          return {
            ...mutated,
            selectedPlaceId:
              state.selectedPlaceId === placeId ? null : state.selectedPlaceId,
            viewingPlaceId:
              state.viewingPlaceId === placeId ? null : state.viewingPlaceId,
            editingPlaceId:
              state.editingPlaceId === placeId ? null : state.editingPlaceId,
            toast: {
              text:
                promotedCount > 0
                  ? `已删除「${deletedName}」，其下 ${promotedCount} 个子地点已自动转为独立地点`
                  : '已移除该地点',
              type: 'info',
              nonce: Date.now(),
            },
          };
        }),

      togglePlanB: (placeId) =>
        set((state) => {
          let toggledName = '';
          let nextIsPlanB = false;

          const mutated = mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (!day.items.some((p) => p.id === placeId)) return day;
              const target = day.items.find((p) => p.id === placeId);
              if (!target) return day;
              toggledName = target.name;
              nextIsPlanB = !target.isPlanB;

              const updated = day.items.map((p) => {
                if (p.id === placeId) {
                  if (nextIsPlanB) {
                    const { parentId: _parent, ...rest } = p;
                    return { ...rest, isPlanB: true };
                  }
                  return { ...p, isPlanB: false };
                }
                if (nextIsPlanB && p.parentId === placeId) {
                  const { parentId: _parent, transitToNext: _t, ...rest } = p;
                  return rest;
                }
                return p;
              });
              return { ...day, items: syncDayTransits(updated) };
            }),
          }));

          return {
            ...mutated,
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

      setPlaceParent: (dayId, placeId, parentId) =>
        set((state) => {
          let toastMsg = '';
          let toastType: ToastNotice['type'] = 'success';

          const mutated = mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const item = day.items.find((p) => p.id === placeId);
              if (!item) return day;

              if (parentId === null) {
                if (!item.parentId) return day;
                const oldParentId = item.parentId;
                const { parentId: _p, transitToNext: _t, ...promoted } = item;
                const withoutItem = day.items.filter((p) => p.id !== placeId);
                // Place promoted item cleanly right after its former parent's remaining children block
                let insertIdx = withoutItem.length;
                const parentIdx = withoutItem.findIndex(
                  (p) => p.id === oldParentId
                );
                if (parentIdx >= 0) {
                  insertIdx = parentIdx + 1;
                  while (
                    insertIdx < withoutItem.length &&
                    withoutItem[insertIdx].parentId === oldParentId
                  ) {
                    insertIdx += 1;
                  }
                }
                withoutItem.splice(insertIdx, 0, promoted);
                toastMsg = `已将「${item.name}」移出为独立地点`;
                toastType = 'info';
                return { ...day, items: syncDayTransits(withoutItem) };
              }

              // Validate nesting target (1-level only, non-Plan B, not self, item has no own children)
              if (parentId === placeId) return day;
              const hasOwnChildren = day.items.some(
                (p) => p.parentId === placeId
              );
              if (hasOwnChildren) {
                toastMsg = `「${item.name}」下已有子地点，无法再嵌套到其他地点下`;
                toastType = 'warning';
                return day;
              }
              const targetParent = day.items.find(
                (p) => p.id === parentId && !p.isPlanB && !p.parentId
              );
              if (!targetParent) return day;

              const updated = day.items.map((p) => {
                if (p.id !== placeId) return p;
                const { transitToNext: _t, ...rest } = p;
                return { ...rest, parentId, isPlanB: false };
              });
              toastMsg = `已将「${item.name}」设为「${targetParent.name}」的子地点`;
              toastType = 'success';
              return { ...day, items: syncDayTransits(updated) };
            }),
          }));

          return {
            ...mutated,
            toast: toastMsg
              ? { text: toastMsg, type: toastType, nonce: Date.now() }
              : state.toast,
          };
        }),

      reorderChildPlace: (dayId, childId, delta) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const child = day.items.find((p) => p.id === childId);
              if (!child?.parentId) return day;

              const siblingIndices: number[] = [];
              day.items.forEach((p, idx) => {
                if (p.parentId === child.parentId) siblingIndices.push(idx);
              });
              const posInSiblings = siblingIndices.findIndex(
                (idx) => day.items[idx].id === childId
              );
              const swapPos = posInSiblings + delta;
              if (
                posInSiblings < 0 ||
                swapPos < 0 ||
                swapPos >= siblingIndices.length
              ) {
                return day;
              }

              const nextItems = [...day.items];
              const aIdx = siblingIndices[posInSiblings];
              const bIdx = siblingIndices[swapPos];
              const tmp = nextItems[aIdx];
              nextItems[aIdx] = nextItems[bIdx];
              nextItems[bIdx] = tmp;

              return { ...day, items: syncDayTransits(nextItems) };
            }),
          })),
        })),

      moveWishlistToDay: (placeId, dayId) => {
        get().movePlaceBetweenContainers(placeId, 'wishlist', dayId);
      },

      movePlaceBetweenContainers: (
        placeId,
        sourceContainerId,
        targetContainerId,
        targetIndex
      ) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => {
            let nextWishlist = [...trip.wishlist];
            let nextDays = trip.days.map((d) => ({ ...d, items: [...d.items] }));

            // Same-day reorder: preserve parent+children blocks & child sibling reordering
            if (
              sourceContainerId === targetContainerId &&
              sourceContainerId !== 'wishlist'
            ) {
              const day = nextDays.find((d) => d.id === sourceContainerId);
              if (!day) return trip;
              const oldIdx = day.items.findIndex((p) => p.id === placeId);
              if (oldIdx === -1) return trip;

              const moved = day.items[oldIdx];
              const safeTargetIdx =
                targetIndex !== undefined && targetIndex >= 0
                  ? Math.min(targetIndex, day.items.length - 1)
                  : day.items.length - 1;
              if (safeTargetIdx === oldIdx) return trip;

              const overItem = day.items[safeTargetIdx];

              if (moved.parentId) {
                // Dragging a nested child inside the same day
                const [extracted] = day.items.splice(oldIdx, 1);
                let updatedChild: PlaceItem = extracted;
                if (overItem && overItem.parentId === moved.parentId) {
                  // Reorder among siblings under the same parent
                  updatedChild = extracted;
                } else if (overItem && overItem.parentId) {
                  // Dropped onto another parent's child -> adopt that parent
                  const { transitToNext: _t, ...rest } = extracted;
                  updatedChild = { ...rest, parentId: overItem.parentId };
                } else if (overItem && overItem.id === moved.parentId) {
                  // Dropped back onto own parent -> place first among children
                  updatedChild = extracted;
                } else {
                  // Dragged out of parent's block -> promote to independent
                  const { parentId: _p, transitToNext: _t, ...rest } = extracted;
                  updatedChild = rest;
                }
                const insertAt = Math.min(safeTargetIdx, day.items.length);
                day.items.splice(insertAt, 0, updatedChild);
              } else {
                // Dragging a top-level item: move it together with any nested children!
                const ownKids = day.items.filter((p) => p.parentId === placeId);
                if (
                  overItem &&
                  (overItem.id === placeId || overItem.parentId === placeId)
                ) {
                  return trip;
                }
                const blockIds = new Set([
                  placeId,
                  ...ownKids.map((k) => k.id),
                ]);
                const block: PlaceItem[] = [moved, ...ownKids];
                const remaining = day.items.filter((p) => !blockIds.has(p.id));

                let insertAt = remaining.length;
                if (overItem) {
                  const anchorId =
                    safeTargetIdx < oldIdx && overItem.parentId
                      ? overItem.parentId
                      : overItem.id;
                  const anchorIdx = remaining.findIndex(
                    (p) => p.id === anchorId
                  );
                  if (anchorIdx >= 0) {
                    if (safeTargetIdx > oldIdx) {
                      // Moving down -> insert AFTER anchor (and its children if anchor is a parent)
                      let afterIdx = anchorIdx + 1;
                      const anchorParentId =
                        remaining[anchorIdx].parentId || remaining[anchorIdx].id;
                      while (
                        afterIdx < remaining.length &&
                        remaining[afterIdx].parentId === anchorParentId
                      ) {
                        afterIdx += 1;
                      }
                      insertAt = afterIdx;
                    } else {
                      // Moving up -> insert BEFORE anchor
                      insertAt = anchorIdx;
                    }
                  }
                }
                remaining.splice(insertAt, 0, ...block);
                day.items = remaining;
              }

              day.items = syncDayTransits(day.items);
              return { ...trip, days: nextDays };
            }

            // Cross-container move or wishlist reorder
            let movedItem: PlaceItem | undefined;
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
              // Promote any children left behind in source day so they are never orphaned
              srcDay.items = srcDay.items.map((p) => {
                if (p.parentId === placeId) {
                  const { parentId: _p, transitToNext: _t, ...rest } = p;
                  return rest;
                }
                return p;
              });
            }

            if (!movedItem) return trip;

            if (sourceContainerId !== targetContainerId) {
              const {
                transitToNext: _removed,
                parentId: _removedParent,
                ...clean
              } = movedItem;
              movedItem = {
                ...clean,
                isPlanB:
                  targetContainerId === 'wishlist' ? false : clean.isPlanB,
              };
            }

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
          }),
        })),

      updateTransitMode: (dayId, placeId, mode) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const hierarchy = buildDayHierarchy(day.items);
              const nextInfo = hierarchy.nextTargetById.get(placeId);
              if (!nextInfo) return day;
              const nextMain = nextInfo.target;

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
                  const dist = Math.round(straight * 1.3);
                  const dur = keepManual
                    ? existing!.durationMinutes
                    : estimateDurationMinutes(straight, mode);
                  const prevLeg = existing?.legs?.[0];
                  return {
                    ...item,
                    transitToNext: {
                      mode,
                      distanceMeters: dist,
                      durationMinutes: dur,
                      isManualOverride: keepManual,
                      routeTargetId: nextMain.id,
                      routeGeoJson: undefined,
                      legs: [
                        {
                          id:
                            prevLeg?.id ||
                            `leg-mig-${item.id.slice(0, 10)}-${nextMain.id.slice(0, 10)}`,
                          mode,
                          fromName: prevLeg?.fromName || item.name,
                          toName: prevLeg?.toName || nextMain.name,
                          durationMinutes: dur,
                          distanceMeters: dist,
                          ...(prevLeg?.note ? { note: prevLeg.note } : {}),
                        },
                      ],
                    },
                  };
                }),
              };
            }),
          })),
        })),

      updateTransitDuration: (dayId, placeId, durationMinutes) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const hierarchy = buildDayHierarchy(day.items);
              const nextInfo = hierarchy.nextTargetById.get(placeId);
              const nextMain = nextInfo?.target;
              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId || !item.transitToNext) return item;
                  const mins = Math.max(1, Math.round(durationMinutes));
                  const existing = item.transitToNext;
                  let nextLegs = existing.legs;
                  if (nextMain) {
                    if (!nextLegs || nextLegs.length <= 1) {
                      const prev = nextLegs?.[0];
                      nextLegs = [
                        {
                          id:
                            prev?.id ||
                            `leg-mig-${item.id.slice(0, 10)}-${nextMain.id.slice(0, 10)}`,
                          mode: existing.mode,
                          fromName: prev?.fromName || item.name,
                          toName: prev?.toName || nextMain.name,
                          durationMinutes: mins,
                          distanceMeters: existing.distanceMeters,
                          ...(prev?.note ? { note: prev.note } : {}),
                        },
                      ];
                    }
                  }
                  return {
                    ...item,
                    transitToNext: {
                      ...existing,
                      durationMinutes: mins,
                      isManualOverride: true,
                      legs: nextLegs,
                    },
                  };
                }),
              };
            }),
          })),
        })),

      updateTransitLegs: (dayId, placeId, rawLegs) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const hierarchy = buildDayHierarchy(day.items);
              const nextInfo = hierarchy.nextTargetById.get(placeId);
              if (!nextInfo) return day;
              const nextTarget = nextInfo.target;

              return {
                ...day,
                items: day.items.map((item) => {
                  if (item.id !== placeId) return item;
                  const cleanLegs = sanitizeTransitLegs(
                    rawLegs,
                    item.name,
                    nextTarget.name
                  );
                  if (cleanLegs.length === 0) return item;

                  const straight = haversineDistanceMeters(
                    item.lat,
                    item.lng,
                    nextTarget.lat,
                    nextTarget.lng
                  );
                  const fallbackDist = Math.round(straight * 1.3);
                  const totalDur = cleanLegs.reduce(
                    (sum, l) => sum + (l.durationMinutes || 0),
                    0
                  );
                  const hasDist = cleanLegs.some(
                    (l) => l.distanceMeters !== undefined && l.distanceMeters > 0
                  );
                  const totalDist = hasDist
                    ? cleanLegs.reduce(
                        (sum, l) => sum + (l.distanceMeters ?? 0),
                        0
                      )
                    : item.transitToNext?.distanceMeters ?? fallbackDist;
                  const dominantMode =
                    cleanLegs.length === 1
                      ? cleanLegs[0].mode
                      : pickPrimaryModeFromLegs(cleanLegs);

                  return {
                    ...item,
                    transitToNext: normalizeTransitInfo(
                      {
                        mode: dominantMode,
                        durationMinutes: Math.max(1, totalDur),
                        distanceMeters: totalDist,
                        isManualOverride: true,
                        routeTargetId: nextTarget.id,
                        routeGeoJson:
                          cleanLegs.length === 1
                            ? item.transitToNext?.routeGeoJson
                            : undefined,
                        legs: cleanLegs,
                      },
                      item,
                      nextTarget
                    ),
                  };
                }),
              };
            }),
          })),
        })),

      resetTransitManualOverride: (dayId, placeId) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
            ...trip,
            days: trip.days.map((day) => {
              if (day.id !== dayId) return day;
              const hierarchy = buildDayHierarchy(day.items);
              const nextInfo = hierarchy.nextTargetById.get(placeId);
              if (!nextInfo) return day;
              const nextMain = nextInfo.target;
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
                  const dist = Math.round(straight * 1.3);
                  const dur = estimateDurationMinutes(
                    straight,
                    item.transitToNext.mode
                  );
                  return {
                    ...item,
                    transitToNext: {
                      ...item.transitToNext,
                      distanceMeters: dist,
                      durationMinutes: dur,
                      isManualOverride: false,
                      routeTargetId: nextMain.id,
                      legs: [
                        {
                          id: `leg-mig-${item.id.slice(0, 10)}-${nextMain.id.slice(0, 10)}`,
                          mode: item.transitToNext.mode,
                          fromName: item.name,
                          toName: nextMain.name,
                          durationMinutes: dur,
                          distanceMeters: dist,
                        },
                      ],
                    },
                  };
                }),
              };
            }),
          })),
        })),

      cacheGeoapifyRoute: (dayId, placeId, payload) =>
        set((state) => ({
          ...mutateActiveTripInState(state, (trip) => ({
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
          ...mutateActiveTripInState(state, (trip) => ({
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
      openPlaceDetail: (placeId) =>
        set((state) => ({
          viewingPlaceId: placeId,
          selectedPlaceId: placeId ?? state.selectedPlaceId,
        })),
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
      version: 5,
      migrate: (persistedState: unknown) => {
        if (!persistedState || typeof persistedState !== 'object') {
          return persistedState as TripStoreState;
        }
        const s = persistedState as Partial<TripStoreState>;
        const rawTrips = Array.isArray(s.trips) ? s.trips : createSeedTrips();
        const { trips, activeTripId, idMap } = normalizeTripsCollection(
          rawTrips,
          s.activeTripId || ''
        );

        const remapIds = (arr?: string[]) =>
          Array.isArray(arr)
            ? Array.from(new Set(arr.map((id) => idMap.get(id) ?? id)))
            : [];

        return {
          ...s,
          trips,
          activeTripId,
          dirtyTripIds: remapIds(s.dirtyTripIds),
          deletedTripIds: remapIds(s.deletedTripIds),
          cloudOwnerUserId: s.cloudOwnerUserId ?? null,
          lastCloudSyncAt: s.lastCloudSyncAt ?? null,
          supabaseUrlOverride: s.supabaseUrlOverride ?? '',
          supabaseAnonKeyOverride: s.supabaseAnonKeyOverride ?? '',
        } as TripStoreState;
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const placeNeedsNorm = (p: PlaceItem) =>
          !p.id ||
          !Array.isArray(p.noteCards) ||
          p.noteCards.some(
            (c) => c.kind === 'shopping' && !Array.isArray(c.items)
          ) ||
          (p.transitToNext &&
            (!Array.isArray(p.transitToNext.legs) ||
              p.transitToNext.legs.length === 0));
        const needsNorm = state.trips.some(
          (t) =>
            !isValidUuid(t.id) ||
            t.days.some((d) => d.items.some(placeNeedsNorm)) ||
            t.wishlist.some(placeNeedsNorm)
        );
        if (needsNorm) {
          const { trips, activeTripId } = normalizeTripsCollection(
            state.trips,
            state.activeTripId
          );
          useTripStore.setState({ trips, activeTripId });
        }
      },
      partialize: (state) => ({
        trips: state.trips,
        activeTripId: state.activeTripId,
        mapStyle: state.mapStyle,
        layoutMode: state.layoutMode,
        splitRatio: state.splitRatio,
        geoapifyApiKey: state.geoapifyApiKey,
        dirtyTripIds: state.dirtyTripIds,
        deletedTripIds: state.deletedTripIds,
        cloudOwnerUserId: state.cloudOwnerUserId,
        lastCloudSyncAt: state.lastCloudSyncAt,
        supabaseUrlOverride: state.supabaseUrlOverride,
        supabaseAnonKeyOverride: state.supabaseAnonKeyOverride,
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
