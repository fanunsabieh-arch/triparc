import {
  PlaceItem,
  TransitInfo,
  TransitLeg,
  TransitMode,
  CurrencyCode,
} from '../types/trip';
import {
  isValidTransitMode,
  normalizeTransitInfo,
  pickPrimaryModeFromLegs,
} from './transitLegs';

const EARTH_RADIUS_M = 6371000;

/**
 * Great-circle Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_M * c);
}

/**
 * Suggest a default transit mode based on straight-line distance.
 */
export function suggestTransitMode(straightMeters: number): TransitMode {
  if (straightMeters <= 1600) return 'walk';
  if (straightMeters <= 35000) return 'transit';
  if (straightMeters <= 160000) return 'train';
  if (straightMeters <= 320000) return 'drive';
  return 'flight';
}

/**
 * Estimate travel time in minutes using road-adjusted distance (straight * 1.3).
 */
export function estimateDurationMinutes(
  straightMeters: number,
  mode: TransitMode
): number {
  const adjustedMeters = straightMeters * 1.3;
  if (straightMeters < 30) return 1;

  switch (mode) {
    case 'walk':
      // ~4.5 km/h => 75 m/min
      return Math.max(2, Math.round(adjustedMeters / 75));
    case 'bike':
      // ~14 km/h => 233 m/min
      return Math.max(2, Math.round(adjustedMeters / 233));
    case 'transit':
      // ~22 km/h => 366 m/min + 7 min average station walk/wait
      return Math.max(5, Math.round(adjustedMeters / 366 + 7));
    case 'train':
      // ~130 km/h high-speed / KTX avg => 2167 m/min + 20 min station buffer
      return Math.max(20, Math.round(adjustedMeters / 2167 + 20));
    case 'taxi':
    case 'drive':
      // ~32 km/h urban avg => 533 m/min + 4 min pickup/parking
      return Math.max(4, Math.round(adjustedMeters / 533 + 4));
    case 'flight':
      // ~550 km/h + 75 min boarding/transfer buffer
      return Math.max(45, Math.round(adjustedMeters / 9167 + 75));
  }
}

/**
 * Compute or refresh TransitInfo between `from` and `to`.
 * Preserves multi-leg `legs`, manual mode/duration overrides, and cached Geoapify routeGeoJson if target matches.
 */
export function computeTransitBetween(
  from: PlaceItem,
  to: PlaceItem,
  existing?: TransitInfo,
  options: { defaultMode?: TransitMode } = {}
): TransitInfo {
  const straightMeters = haversineDistanceMeters(
    from.lat,
    from.lng,
    to.lat,
    to.lng
  );
  const adjustedMeters = Math.round(straightMeters * 1.3);
  const sameTarget = existing?.routeTargetId === to.id;

  if (sameTarget && existing) {
    // Multi-leg custom itinerary: preserve all user legs intact!
    if (Array.isArray(existing.legs) && existing.legs.length > 1) {
      return normalizeTransitInfo(existing, from, to);
    }

    const safeMode: TransitMode = isValidTransitMode(existing.mode)
      ? existing.mode
      : options.defaultMode ?? suggestTransitMode(straightMeters);

    if (existing.isManualOverride) {
      const normalized = normalizeTransitInfo(
        {
          ...existing,
          mode: safeMode,
          distanceMeters: existing.routeGeoJson
            ? existing.distanceMeters
            : adjustedMeters,
        },
        from,
        to
      );
      return normalized;
    }

    if (existing.routeGeoJson) {
      return normalizeTransitInfo(existing, from, to);
    }

    const dur = estimateDurationMinutes(straightMeters, safeMode);
    const prevSingle = existing.legs?.[0];
    const singleLeg: TransitLeg = {
      id: prevSingle?.id || `leg-mig-${from.id.slice(0, 10)}-${to.id.slice(0, 10)}`,
      mode: safeMode,
      fromName: prevSingle?.fromName || from.name,
      toName: prevSingle?.toName || to.name,
      durationMinutes: dur,
      distanceMeters: adjustedMeters,
      ...(prevSingle?.note ? { note: prevSingle.note } : {}),
    };

    return {
      mode: safeMode,
      distanceMeters: adjustedMeters,
      durationMinutes: dur,
      isManualOverride: false,
      routeTargetId: to.id,
      legs: [singleLeg],
    };
  }

  // Legacy migration case where existing existed (e.g. from import/old data without routeTargetId)
  // and has custom legs or manual override: preserve them when initializing!
  if (
    existing &&
    !existing.routeTargetId &&
    ((Array.isArray(existing.legs) && existing.legs.length > 0) ||
      existing.isManualOverride)
  ) {
    return normalizeTransitInfo(
      {
        ...existing,
        distanceMeters:
          existing.distanceMeters > 0 ? existing.distanceMeters : adjustedMeters,
        routeTargetId: to.id,
      },
      from,
      to
    );
  }

  const mode = options.defaultMode ?? suggestTransitMode(straightMeters);
  const dur = estimateDurationMinutes(straightMeters, mode);
  return {
    mode,
    distanceMeters: adjustedMeters,
    durationMinutes: dur,
    isManualOverride: false,
    routeTargetId: to.id,
    legs: [
      {
        id: `leg-mig-${from.id.slice(0, 10)}-${to.id.slice(0, 10)}`,
        mode,
        fromName: from.name,
        toName: to.name,
        durationMinutes: dur,
        distanceMeters: adjustedMeters,
      },
    ],
  };
}

/**
 * Enforce 1-level parent-child nesting invariants inside a day's item list:
 * - Clears dangling `parentId` (missing parent, self-reference, parent is Plan B, or parent is itself a child).
 * - Children are kept non-Plan B and grouped contiguously immediately after their parent so flat order stays logical.
 */
export function normalizeDayHierarchy(items: PlaceItem[]): PlaceItem[] {
  const topMainIds = new Set<string>();
  for (const item of items) {
    if (!item.isPlanB && !item.parentId) {
      topMainIds.add(item.id);
    }
  }

  // Normalize parentId validity (1-level nesting only)
  const sanitized: PlaceItem[] = items.map((item): PlaceItem => {
    if (!item.parentId) {
      if (item.parentId === undefined) return item;
      const { parentId: _p, ...rest } = item;
      return rest;
    }
    if (
      item.isPlanB ||
      item.parentId === item.id ||
      !topMainIds.has(item.parentId)
    ) {
      const { parentId: _p, ...rest } = item;
      return rest;
    }
    return item;
  });

  // Group children immediately after their parent while preserving top-level & sibling relative order
  const childrenByParent = new Map<string, PlaceItem[]>();
  const topLevel: PlaceItem[] = [];

  for (const item of sanitized) {
    if (item.parentId) {
      const list = childrenByParent.get(item.parentId) ?? [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    } else {
      topLevel.push(item);
    }
  }

  const result: PlaceItem[] = [];
  for (const top of topLevel) {
    result.push(top);
    const kids = childrenByParent.get(top.id);
    if (kids && kids.length > 0) {
      result.push(...kids);
    }
  }

  return result;
}

/**
 * Structured hierarchy helper for rendering, stats, map numbering (`3`, `3-1`, `3-2`), and routing.
 */
export interface DayHierarchyInfo {
  topLevelMain: PlaceItem[];
  planBItems: PlaceItem[];
  childrenByParent: Map<string, PlaceItem[]>;
  parentById: Map<string, PlaceItem>;
  /** Human-readable hierarchical number label: "1", "2", "3", "3-1", "3-2" */
  seqLabelById: Map<string, string>;
  /** Next destination place for transitToNext (next top-level stop for parents, next sibling for children) */
  nextTargetById: Map<
    string,
    { target: PlaceItem; label: string; isSibling: boolean; skippedPlanB: boolean }
  >;
}

export function buildDayHierarchy(items: PlaceItem[]): DayHierarchyInfo {
  const ordered = normalizeDayHierarchy(items);
  const childrenByParent = new Map<string, PlaceItem[]>();
  const parentById = new Map<string, PlaceItem>();
  const topLevelMain: PlaceItem[] = [];
  const planBItems: PlaceItem[] = [];
  const itemIndexMap = new Map<string, number>();

  ordered.forEach((item, idx) => itemIndexMap.set(item.id, idx));

  const itemById = new Map(ordered.map((i) => [i.id, i]));

  for (const item of ordered) {
    if (item.isPlanB) {
      planBItems.push(item);
    } else if (item.parentId && itemById.has(item.parentId)) {
      const list = childrenByParent.get(item.parentId) ?? [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
      parentById.set(item.id, itemById.get(item.parentId)!);
    } else {
      topLevelMain.push(item);
    }
  }

  const seqLabelById = new Map<string, string>();
  const nextTargetById = new Map<
    string,
    { target: PlaceItem; label: string; isSibling: boolean; skippedPlanB: boolean }
  >();

  topLevelMain.forEach((top, topIdx) => {
    const topLabel = String(topIdx + 1);
    seqLabelById.set(top.id, topLabel);

    const kids = childrenByParent.get(top.id) ?? [];
    kids.forEach((kid, kidIdx) => {
      seqLabelById.set(kid.id, `${topLabel}-${kidIdx + 1}`);
    });
  });

  // Top-level main transit chain: top[i] -> top[i+1]
  for (let i = 0; i < topLevelMain.length - 1; i++) {
    const curr = topLevelMain[i];
    const next = topLevelMain[i + 1];
    const currKids = childrenByParent.get(curr.id) ?? [];
    const lastBlockIdx =
      currKids.length > 0
        ? itemIndexMap.get(currKids[currKids.length - 1].id) ?? 0
        : itemIndexMap.get(curr.id) ?? 0;
    const nextIdx = itemIndexMap.get(next.id) ?? lastBlockIdx + 1;
    nextTargetById.set(curr.id, {
      target: next,
      label: seqLabelById.get(next.id) || String(i + 2),
      isSibling: false,
      skippedPlanB: nextIdx > lastBlockIdx + 1,
    });
  }

  // Sibling child transit chain (default walk): kid[j] -> kid[j+1]
  childrenByParent.forEach((kids) => {
    for (let j = 0; j < kids.length - 1; j++) {
      const curr = kids[j];
      const next = kids[j + 1];
      nextTargetById.set(curr.id, {
        target: next,
        label: seqLabelById.get(next.id) || '',
        isSibling: true,
        skippedPlanB: false,
      });
    }
  });

  return {
    topLevelMain,
    planBItems,
    childrenByParent,
    parentById,
    seqLabelById,
    nextTargetById,
  };
}

/**
 * Recalculate transitToNext (with normalized `legs`) for all items in a day:
 * - Top-level main stops connect to the next top-level main stop.
 * - Sibling nested children connect to the next sibling with default `walk` mode.
 * - Last top-level stop, last child of a parent, and Plan B items have `transitToNext` cleared.
 */
export function syncDayTransits(items: PlaceItem[]): PlaceItem[] {
  const ordered = normalizeDayHierarchy(items);
  const hierarchy = buildDayHierarchy(ordered);

  return ordered.map((item) => {
    if (item.isPlanB) {
      if (!item.transitToNext) return item;
      const { transitToNext: _removed, ...rest } = item;
      return rest;
    }

    const nextInfo = hierarchy.nextTargetById.get(item.id);
    if (!nextInfo) {
      if (!item.transitToNext) return item;
      const { transitToNext: _removed, ...rest } = item;
      return rest;
    }

    const nextTransit = computeTransitBetween(
      item,
      nextInfo.target,
      item.transitToNext,
      nextInfo.isSibling ? { defaultMode: 'walk' } : {}
    );
    return {
      ...item,
      transitToNext: nextTransit,
    };
  });
}

/**
 * Generate a smooth quadratic Bézier curve between two [lng, lat] points,
 * accounting for latitude Mercator aspect ratio so curves look consistent anywhere on Earth.
 */
export function buildQuadraticBezierArc(
  from: [number, number],
  to: [number, number],
  segments = 36,
  curvature = 0.2
): {
  coordinates: [number, number][];
  midpoint: [number, number];
  midBearing: number;
} {
  const [x1, y1] = from;
  const [x2, y2] = to;

  const avgLatRad = (((y1 + y2) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(avgLatRad));

  const dx = (x2 - x1) * cosLat;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);

  if (dist < 1e-7) {
    return {
      coordinates: [from, to],
      midpoint: from,
      midBearing: 0,
    };
  }

  const nx = -dy / dist;
  const ny = dx / dist;
  const offset = dist * curvature;

  const cx = (x1 + x2) / 2 + (nx * offset) / cosLat;
  const cy = (y1 + y2) / 2 + ny * offset;

  const coordinates: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    const lng = inv * inv * x1 + 2 * inv * t * cx + t * t * x2;
    const lat = inv * inv * y1 + 2 * inv * t * cy + t * t * y2;
    coordinates.push([lng, lat]);
  }

  const midIdx = Math.floor(segments / 2);
  const midpoint = coordinates[midIdx];
  const prev = coordinates[Math.max(0, midIdx - 1)];
  const next = coordinates[Math.min(segments, midIdx + 1)];
  const midBearing = computeBearing(prev, next);

  return { coordinates, midpoint, midBearing };
}

/**
 * Compute compass bearing in degrees [0, 360) from point A [lng, lat] to point B [lng, lat].
 */
export function computeBearing(
  from: [number, number],
  to: [number, number]
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from[1]);
  const lat2 = toRad(to[1]);
  const dLng = toRad(to[0] - from[0]);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Find midpoint & bearing along an arbitrary LineString (for Geoapify real route arrows).
 */
export function getLineMidpointAndBearing(coords: [number, number][]): {
  midpoint: [number, number];
  midBearing: number;
} {
  if (coords.length < 2) {
    return { midpoint: coords[0] ?? [0, 0], midBearing: 0 };
  }
  const midIdx = Math.floor(coords.length / 2);
  const prev = coords[Math.max(0, midIdx - 1)];
  const next = coords[Math.min(coords.length - 1, midIdx + 1)];
  return {
    midpoint: coords[midIdx],
    midBearing: computeBearing(prev, next),
  };
}

/**
 * Greedy Nearest-Neighbor route optimizer (hierarchy-aware!):
 * - Keeps the 1st top-level non-Plan B stop fixed as anchor.
 * - Reorders ONLY remaining top-level main stops; nested children stay attached to their parent
 *   in their original internal order and are NEVER scattered.
 * - Plan B items remain completely untouched at the end.
 */
export function optimizeDayOrderNearestNeighbor(items: PlaceItem[]): {
  sortedItems: PlaceItem[];
  savedMeters: number;
  beforeOrder: PlaceItem[];
  afterOrder: PlaceItem[];
  changed: boolean;
} {
  const orderedInput = normalizeDayHierarchy(items);
  const hierarchy = buildDayHierarchy(orderedInput);
  const { topLevelMain, planBItems, childrenByParent } = hierarchy;

  if (topLevelMain.length <= 2) {
    return {
      sortedItems: syncDayTransits(orderedInput),
      savedMeters: 0,
      beforeOrder: topLevelMain,
      afterOrder: topLevelMain,
      changed: false,
    };
  }

  const calcTotalDist = (arr: PlaceItem[]) => {
    let total = 0;
    for (let i = 0; i < arr.length - 1; i++) {
      total += haversineDistanceMeters(
        arr[i].lat,
        arr[i].lng,
        arr[i + 1].lat,
        arr[i + 1].lng
      );
    }
    return total;
  };

  const beforeDist = calcTotalDist(topLevelMain);

  const orderedTop: PlaceItem[] = [topLevelMain[0]];
  const remaining = topLevelMain.slice(1);

  while (remaining.length > 0) {
    const current = orderedTop[orderedTop.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineDistanceMeters(
        current.lat,
        current.lng,
        remaining[i].lat,
        remaining[i].lng
      );
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    orderedTop.push(remaining.splice(bestIdx, 1)[0]);
  }

  const afterDist = calcTotalDist(orderedTop);
  const changed = orderedTop.some((p, i) => p.id !== topLevelMain[i].id);

  // Reassemble keeping each parent's nested children tightly attached underneath it
  const combined: PlaceItem[] = [];
  for (const top of orderedTop) {
    combined.push(top);
    const kids = childrenByParent.get(top.id);
    if (kids && kids.length > 0) {
      combined.push(...kids);
    }
  }
  combined.push(...planBItems);

  return {
    sortedItems: syncDayTransits(combined),
    savedMeters: Math.max(0, beforeDist - afterDist),
    beforeOrder: topLevelMain,
    afterOrder: orderedTop,
    changed,
  };
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const hours = Math.floor(m / 60);
  const mins = m % 60;
  if (hours === 0) return `${mins} 分钟`;
  if (mins === 0) return `${hours} 小时`;
  return `${hours} 小时 ${mins} 分钟`;
}

export function convertToBaseCurrency(
  amount: number,
  fromCurrency: CurrencyCode,
  exchangeRates: Record<CurrencyCode, number>
): number {
  if (!amount || amount <= 0) return 0;
  const rate = exchangeRates[fromCurrency] ?? 1;
  return amount * rate;
}

export { pickPrimaryModeFromLegs };
