import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BookingStatus,
  CurrencyCode,
  DAY_COLORS,
  PlaceCategory,
  PlaceItem,
  Trip,
  createDefaultExchangeRates,
} from '../types/trip';
import { syncDayTransits } from '../utils/geo';
import { normalizePlaceNoteFields } from '../utils/noteCards';
import {
  generateId,
  generateTripUuid,
  isValidUuid,
  normalizeTripRecord,
} from '../store/useTripStore';

export interface CloudTripRow {
  id: string;
  user_id: string;
  title: string;
  data: Record<string, unknown> | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CloudConflictInfo {
  tripId: string;
  localTrip: Trip;
  remoteTrip: Trip;
  remoteVersion: number;
  remoteUpdatedAt: string;
}

export interface CloudMergeSummary {
  uploaded: number;
  downloaded: number;
  mergedTrips: Trip[];
  conflicts: CloudConflictInfo[];
}

export interface CloudPushResult {
  syncedIds: Array<{ id: string; version: number; updatedAt: number }>;
  deletedIds: string[];
  conflict: CloudConflictInfo | null;
}

export interface CloudPullResult {
  trips: Trip[];
  changed: boolean;
  conflict: CloudConflictInfo | null;
}

const VALID_CURRENCIES: CurrencyCode[] = ['CNY', 'JPY', 'KRW', 'USD', 'EUR'];
const VALID_CATEGORIES: PlaceCategory[] = [
  'attraction',
  'food',
  'hotel',
  'shopping',
  'transport',
  'other',
];

function sanitizeCloudPlace(raw: unknown, fallbackCurrency: CurrencyCode): PlaceItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const currency = VALID_CURRENCIES.includes(r.currency as CurrencyCode)
    ? (r.currency as CurrencyCode)
    : fallbackCurrency;
  const category = VALID_CATEGORIES.includes(r.category as PlaceCategory)
    ? (r.category as PlaceCategory)
    : 'other';
  const bookingStatus: BookingStatus =
    r.bookingStatus === 'todo' || r.bookingStatus === 'booked'
      ? r.bookingStatus
      : 'none';

  const placeId =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : generateId('place');

  return normalizePlaceNoteFields({
    id: placeId,
    parentId:
      typeof r.parentId === 'string' && r.parentId.trim()
        ? r.parentId.trim()
        : undefined,
    name:
      typeof r.name === 'string' && r.name.trim()
        ? r.name.trim()
        : '未命名地点',
    localName: typeof r.localName === 'string' ? r.localName : '',
    lat,
    lng,
    category,
    stayMinutes:
      Number.isFinite(Number(r.stayMinutes)) && Number(r.stayMinutes) >= 0
        ? Math.round(Number(r.stayMinutes))
        : 60,
    openingHoursNote:
      typeof r.openingHoursNote === 'string' ? r.openingHoursNote : '',
    bookingStatus,
    cost:
      Number.isFinite(Number(r.cost)) && Number(r.cost) >= 0
        ? Number(r.cost)
        : 0,
    currency,
    notes: typeof r.notes === 'string' ? r.notes : '',
    noteCards: r.noteCards,
    externalUrl: typeof r.externalUrl === 'string' ? r.externalUrl : '',
    isPlanB: Boolean(r.isPlanB),
    transitToNext:
      r.transitToNext && typeof r.transitToNext === 'object'
        ? (r.transitToNext as PlaceItem['transitToNext'])
        : undefined,
  });
}

/**
 * Convert a Supabase `public.trips` row into a fully hydrated TripArc `Trip`.
 */
export function hydrateCloudRowToTrip(row: CloudTripRow): Trip {
  const data = row.data && typeof row.data === 'object' ? row.data : {};
  const baseCurrency = VALID_CURRENCIES.includes(
    data.baseCurrency as CurrencyCode
  )
    ? (data.baseCurrency as CurrencyCode)
    : 'CNY';

  const defaultRates = createDefaultExchangeRates(baseCurrency);
  const rawRates =
    data.exchangeRates && typeof data.exchangeRates === 'object'
      ? (data.exchangeRates as Record<string, unknown>)
      : {};
  const exchangeRates = { ...defaultRates };
  for (const c of VALID_CURRENCIES) {
    const val = Number(rawRates[c]);
    if (Number.isFinite(val) && val > 0) {
      exchangeRates[c] = val;
    }
  }
  exchangeRates[baseCurrency] = 1;

  const rawDays = Array.isArray(data.days) ? data.days : [];
  const days = rawDays.map((rawDay, idx) => {
    const d = (
      rawDay && typeof rawDay === 'object' ? rawDay : {}
    ) as Record<string, unknown>;
    const rawItems = Array.isArray(d.items) ? d.items : [];
    const items = syncDayTransits(
      rawItems
        .map((item) => sanitizeCloudPlace(item, baseCurrency))
        .filter((item): item is PlaceItem => item !== null)
    );
    return {
      id:
        typeof d.id === 'string' && d.id.trim()
          ? d.id.trim()
          : generateId('day'),
      dayIndex: idx + 1,
      title:
        typeof d.title === 'string' && d.title.trim()
          ? d.title.trim()
          : `第 ${idx + 1} 天行程`,
      color:
        typeof d.color === 'string' && d.color.trim()
          ? d.color.trim()
          : DAY_COLORS[idx % DAY_COLORS.length],
      items,
    };
  });

  const rawWishlist = Array.isArray(data.wishlist) ? data.wishlist : [];
  const wishlist = rawWishlist
    .map((item) => sanitizeCloudPlace(item, baseCurrency))
    .filter((item): item is PlaceItem => item !== null)
    .map((item) => {
      const { parentId: _p, ...rest } = item;
      return { ...rest, isPlanB: false };
    });

  const rowCreatedMs = Date.parse(row.created_at);
  const rowUpdatedMs = Date.parse(row.updated_at);
  const dataCreatedMs =
    typeof data.createdAt === 'number' && Number.isFinite(data.createdAt)
      ? data.createdAt
      : 0;
  const dataUpdatedMs =
    typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt)
      ? data.updatedAt
      : 0;

  const createdAt =
    dataCreatedMs || (Number.isFinite(rowCreatedMs) ? rowCreatedMs : Date.now());
  const updatedAt =
    Math.max(dataUpdatedMs, Number.isFinite(rowUpdatedMs) ? rowUpdatedMs : 0) ||
    createdAt;

  return {
    id: isValidUuid(row.id) ? row.id : generateTripUuid(),
    title:
      (typeof row.title === 'string' && row.title.trim()) ||
      (typeof data.title === 'string' && data.title.trim()) ||
      '云端行程',
    startDate:
      typeof data.startDate === 'string' && data.startDate.trim()
        ? data.startDate.trim()
        : new Date().toISOString().slice(0, 10),
    baseCurrency,
    exchangeRates,
    days:
      days.length > 0
        ? days
        : [
            {
              id: generateId('day'),
              dayIndex: 1,
              title: '第 1 天行程',
              color: DAY_COLORS[0],
              items: [],
            },
          ],
    wishlist,
    createdAt,
    updatedAt,
    version:
      typeof row.version === 'number' && row.version >= 1
        ? Math.floor(row.version)
        : 1,
  };
}

/**
 * Serialize a Trip into the exact `data` jsonb structure stored in `public.trips`.
 * Matches single-trip JSON export structure and ensures every place has a stable `id`.
 */
export function tripToCloudDataPayload(trip: Trip): Omit<Trip, 'version'> {
  const normalized = normalizeTripRecord(trip);
  const { version: _v, ...rest } = normalized;
  return {
    ...rest,
    updatedAt: rest.updatedAt || Date.now(),
    createdAt: rest.createdAt || Date.now(),
  };
}

export async function fetchAllCloudTrips(
  client: SupabaseClient,
  userId: string
): Promise<CloudTripRow[]> {
  const { data, error } = await client
    .from('trips')
    .select('id, user_id, title, data, version, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) {
    throw new Error(error.message || '拉取云端行程失败');
  }
  return (data ?? []) as CloudTripRow[];
}

export async function fetchSingleCloudTrip(
  client: SupabaseClient,
  userId: string,
  tripId: string
): Promise<CloudTripRow | null> {
  const { data, error } = await client
    .from('trips')
    .select('id, user_id, title, data, version, created_at, updated_at')
    .eq('user_id', userId)
    .eq('id', tripId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || '拉取云端行程详情失败');
  }
  return (data as CloudTripRow | null) ?? null;
}

/**
 * First-login merge:
 * - Ensures every local trip has a stable UUID and every place has a stable id.
 * - Deduplicates by trip.id.
 * - For trips existing in both local and cloud, chooses the newer `updatedAt`
 *   (and never drops any local-only or cloud-only trips!).
 * - If local cache belonged to a different cloud account, cleanly loads the new account's cloud trips.
 */
export async function mergeLocalAndCloudOnLogin(
  client: SupabaseClient,
  userId: string,
  localTripsRaw: Trip[],
  previousOwnerUserId: string | null
): Promise<CloudMergeSummary> {
  const remoteRows = await fetchAllCloudTrips(client, userId);
  const remoteMap = new Map<string, Trip>();
  for (const row of remoteRows) {
    const t = hydrateCloudRowToTrip(row);
    remoteMap.set(t.id, t);
  }

  const localBelongsToAnotherAccount =
    Boolean(previousOwnerUserId) && previousOwnerUserId !== userId;

  if (localBelongsToAnotherAccount) {
    const remoteList = Array.from(remoteMap.values());
    return {
      uploaded: 0,
      downloaded: remoteList.length,
      mergedTrips: remoteList,
      conflicts: [],
    };
  }

  const localTrips = localTripsRaw.map((t) => normalizeTripRecord(t));
  const mergedMap = new Map<string, Trip>();
  const conflicts: CloudConflictInfo[] = [];
  let uploaded = 0;
  let downloaded = 0;

  for (const [id, remoteTrip] of remoteMap.entries()) {
    mergedMap.set(id, remoteTrip);
  }

  const localIds = new Set<string>();
  for (const local of localTrips) {
    localIds.add(local.id);
    const remote = remoteMap.get(local.id);

    if (!remote) {
      // Local-only trip -> upload to Supabase with version = 1
      const payload = tripToCloudDataPayload(local);
      const nowIso = new Date(payload.updatedAt || Date.now()).toISOString();
      const createdIso = new Date(
        payload.createdAt || payload.updatedAt || Date.now()
      ).toISOString();

      const { data, error } = await client
        .from('trips')
        .insert({
          id: local.id,
          user_id: userId,
          title: payload.title,
          data: payload,
          version: 1,
          created_at: createdIso,
          updated_at: nowIso,
        })
        .select('id, user_id, title, data, version, created_at, updated_at')
        .single();

      if (error) {
        throw new Error(error.message || `上传本地行程「${local.title}」失败`);
      }

      mergedMap.set(local.id, hydrateCloudRowToTrip(data as CloudTripRow));
      uploaded += 1;
    } else {
      // Same trip ID exists on both sides -> newer updatedAt wins
      const localUpdated = local.updatedAt ?? 0;
      const remoteUpdated = remote.updatedAt ?? 0;

      if (localUpdated > remoteUpdated) {
        const expectedVersion = remote.version ?? 1;
        const payload = tripToCloudDataPayload({
          ...local,
          updatedAt: localUpdated,
        });
        const { data, error } = await client
          .from('trips')
          .update({
            title: payload.title,
            data: payload,
            version: expectedVersion + 1,
            updated_at: new Date(localUpdated).toISOString(),
          })
          .eq('id', local.id)
          .eq('user_id', userId)
          .eq('version', expectedVersion)
          .select('id, user_id, title, data, version, created_at, updated_at');

        if (error) {
          throw new Error(error.message || `同步行程「${local.title}」失败`);
        }

        if (data && data.length === 1) {
          mergedMap.set(
            local.id,
            hydrateCloudRowToTrip(data[0] as CloudTripRow)
          );
          uploaded += 1;
        } else {
          const latest = await fetchSingleCloudTrip(client, userId, local.id);
          if (latest) {
            const hydratedLatest = hydrateCloudRowToTrip(latest);
            conflicts.push({
              tripId: local.id,
              localTrip: local,
              remoteTrip: hydratedLatest,
              remoteVersion: latest.version,
              remoteUpdatedAt: latest.updated_at,
            });
            mergedMap.set(local.id, local);
          }
        }
      } else {
        mergedMap.set(local.id, remote);
      }
    }
  }

  for (const id of remoteMap.keys()) {
    if (!localIds.has(id)) downloaded += 1;
  }

  const mergedTrips = Array.from(mergedMap.values()).sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
  );

  return {
    uploaded,
    downloaded,
    mergedTrips,
    conflicts,
  };
}

/**
 * Push pending dirty local trips & deletes to Supabase with strict optimistic locking.
 * Never silently overwrites if cloud `version` has changed — returns `conflict` instead.
 */
export async function pushDirtyTripsToCloud(
  client: SupabaseClient,
  userId: string,
  trips: Trip[],
  dirtyTripIds: string[],
  deletedTripIds: string[]
): Promise<CloudPushResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { syncedIds: [], deletedIds: [], conflict: null };
  }

  const deletedIds: string[] = [];
  for (const delId of deletedTripIds) {
    if (!isValidUuid(delId)) {
      deletedIds.push(delId);
      continue;
    }
    const { error } = await client
      .from('trips')
      .delete()
      .eq('id', delId)
      .eq('user_id', userId);
    if (error) {
      throw new Error(error.message || '删除云端行程失败');
    }
    deletedIds.push(delId);
  }

  const syncedIds: Array<{ id: string; version: number; updatedAt: number }> = [];
  const tripMap = new Map(trips.map((t) => [t.id, t]));

  for (const tripId of dirtyTripIds) {
    const trip = tripMap.get(tripId);
    if (!trip) {
      syncedIds.push({ id: tripId, version: 1, updatedAt: Date.now() });
      continue;
    }

    const normalized = normalizeTripRecord(trip);
    const payload = tripToCloudDataPayload(normalized);
    const updatedMs = payload.updatedAt || Date.now();
    const updatedIso = new Date(updatedMs).toISOString();

    if (normalized.version === undefined) {
      // New trip not yet in cloud -> INSERT version 1
      const { data, error } = await client
        .from('trips')
        .insert({
          id: normalized.id,
          user_id: userId,
          title: payload.title,
          data: payload,
          version: 1,
          created_at: new Date(payload.createdAt || updatedMs).toISOString(),
          updated_at: updatedIso,
        })
        .select('id, version, updated_at')
        .single();

      if (error) {
        // Duplicate primary key means trip already exists in cloud -> fetch & prompt conflict
        if (error.code === '23505') {
          const remoteRow = await fetchSingleCloudTrip(
            client,
            userId,
            normalized.id
          );
          if (remoteRow) {
            return {
              syncedIds,
              deletedIds,
              conflict: {
                tripId: normalized.id,
                localTrip: normalized,
                remoteTrip: hydrateCloudRowToTrip(remoteRow),
                remoteVersion: remoteRow.version,
                remoteUpdatedAt: remoteRow.updated_at,
              },
            };
          }
        }
        throw new Error(error.message || `上传行程「${normalized.title}」失败`);
      }

      syncedIds.push({
        id: normalized.id,
        version: data.version ?? 1,
        updatedAt: Date.parse(data.updated_at) || updatedMs,
      });
    } else {
      // Existing cloud trip -> optimistic lock UPDATE matching `version = expectedVersion`
      const expectedVersion = normalized.version;
      const { data, error } = await client
        .from('trips')
        .update({
          title: payload.title,
          data: payload,
          version: expectedVersion + 1,
          updated_at: updatedIso,
        })
        .eq('id', normalized.id)
        .eq('user_id', userId)
        .eq('version', expectedVersion)
        .select('id, version, updated_at');

      if (error) {
        throw new Error(error.message || `更新云端行程「${normalized.title}」失败`);
      }

      if (data && data.length === 1) {
        syncedIds.push({
          id: normalized.id,
          version: data[0].version,
          updatedAt: Date.parse(data[0].updated_at) || updatedMs,
        });
      } else {
        // 0 rows updated => either cloud version moved ahead (CONFLICT!) or deleted remotely
        const remoteRow = await fetchSingleCloudTrip(
          client,
          userId,
          normalized.id
        );
        if (remoteRow) {
          return {
            syncedIds,
            deletedIds,
            conflict: {
              tripId: normalized.id,
              localTrip: normalized,
              remoteTrip: hydrateCloudRowToTrip(remoteRow),
              remoteVersion: remoteRow.version,
              remoteUpdatedAt: remoteRow.updated_at,
            },
          };
        }

        // Trip was deleted remotely on another device -> re-insert safely as version 1
        const { data: reinserted, error: reErr } = await client
          .from('trips')
          .insert({
            id: normalized.id,
            user_id: userId,
            title: payload.title,
            data: payload,
            version: 1,
            created_at: new Date(payload.createdAt || updatedMs).toISOString(),
            updated_at: updatedIso,
          })
          .select('id, version, updated_at')
          .single();

        if (reErr) {
          throw new Error(reErr.message || '恢复上传行程失败');
        }
        syncedIds.push({
          id: normalized.id,
          version: reinserted.version ?? 1,
          updatedAt: Date.parse(reinserted.updated_at) || updatedMs,
        });
      }
    }
  }

  return { syncedIds, deletedIds, conflict: null };
}

/**
 * Pull latest trips from Supabase and reconcile with local state.
 * - Clean local trips immediately reflect remote/Muse updates.
 * - Dirty local trips whose cloud version also changed trigger an explicit conflict prompt.
 */
export async function pullLatestTripsFromCloud(
  client: SupabaseClient,
  userId: string,
  localTrips: Trip[],
  dirtyTripIds: string[],
  deletedTripIds: string[]
): Promise<CloudPullResult> {
  const remoteRows = await fetchAllCloudTrips(client, userId);
  const dirtySet = new Set(dirtyTripIds);
  const deletedSet = new Set(deletedTripIds);
  const localMap = new Map(localTrips.map((t) => [t.id, t]));

  const nextTrips: Trip[] = [];
  const seenRemoteIds = new Set<string>();
  let changed = false;
  let conflict: CloudConflictInfo | null = null;

  for (const row of remoteRows) {
    if (deletedSet.has(row.id)) continue;
    const remoteTrip = hydrateCloudRowToTrip(row);
    seenRemoteIds.add(remoteTrip.id);
    const localTrip = localMap.get(remoteTrip.id);

    if (!localTrip) {
      nextTrips.push(remoteTrip);
      changed = true;
      continue;
    }

    if (dirtySet.has(remoteTrip.id)) {
      // Local has unsynced edits! Check if cloud version also moved ahead
      if (
        localTrip.version !== undefined &&
        remoteTrip.version !== localTrip.version
      ) {
        if (!conflict) {
          conflict = {
            tripId: remoteTrip.id,
            localTrip,
            remoteTrip,
            remoteVersion: row.version,
            remoteUpdatedAt: row.updated_at,
          };
        }
      }
      // Keep local trip in list while awaiting push or conflict resolution
      nextTrips.push(localTrip);
    } else {
      // Local is clean -> adopt cloud snapshot if version or updatedAt differs
      if (
        localTrip.version !== remoteTrip.version ||
        localTrip.updatedAt !== remoteTrip.updatedAt ||
        localTrip.title !== remoteTrip.title
      ) {
        changed = true;
      }
      nextTrips.push(remoteTrip);
    }
  }

  // Keep any local-only unsynced trips (created offline)
  for (const local of localTrips) {
    if (!seenRemoteIds.has(local.id) && dirtySet.has(local.id)) {
      nextTrips.push(local);
    } else if (!seenRemoteIds.has(local.id) && !dirtySet.has(local.id)) {
      // Was removed remotely
      changed = true;
    }
  }

  if (nextTrips.length !== localTrips.length) {
    changed = true;
  }

  nextTrips.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  return {
    trips: nextTrips,
    changed,
    conflict,
  };
}

/**
 * Force-save local trip over a conflicting remote version (user explicitly chose "保留本地版本").
 */
export async function forceOverwriteCloudWithLocal(
  client: SupabaseClient,
  userId: string,
  localTrip: Trip,
  currentRemoteVersion: number
): Promise<{ version: number; updatedAt: number }> {
  const payload = tripToCloudDataPayload({
    ...localTrip,
    updatedAt: Date.now(),
  });
  const nowIso = new Date(payload.updatedAt || Date.now()).toISOString();

  const { data, error } = await client
    .from('trips')
    .update({
      title: payload.title,
      data: payload,
      version: currentRemoteVersion + 1,
      updated_at: nowIso,
    })
    .eq('id', localTrip.id)
    .eq('user_id', userId)
    .eq('version', currentRemoteVersion)
    .select('id, version, updated_at');

  if (error) {
    throw new Error(error.message || '覆盖云端行程失败');
  }
  if (!data || data.length !== 1) {
    throw new Error('云端版本再次发生变化，请刷新后再试');
  }
  return {
    version: data[0].version,
    updatedAt: Date.parse(data[0].updated_at) || Date.now(),
  };
}
