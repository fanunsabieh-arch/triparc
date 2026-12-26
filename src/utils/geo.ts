import { PlaceItem, TransitInfo, TransitMode, CurrencyCode } from '../types/trip';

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
  if (straightMeters <= 250000) return 'drive';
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
    case 'transit':
      // ~22 km/h => 366 m/min + 7 min average station walk/wait
      return Math.max(5, Math.round(adjustedMeters / 366 + 7));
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
 * Preserves manual mode/duration overrides and cached Geoapify routeGeoJson if target matches.
 */
export function computeTransitBetween(
  from: PlaceItem,
  to: PlaceItem,
  existing?: TransitInfo
): TransitInfo {
  const straightMeters = haversineDistanceMeters(
    from.lat,
    from.lng,
    to.lat,
    to.lng
  );
  const adjustedMeters = Math.round(straightMeters * 1.3);

  const sameTarget = existing?.routeTargetId === to.id;

  // If existing already matches this exact pair and has valid cached Geoapify route or manual override, preserve appropriately
  if (sameTarget && existing) {
    if (existing.isManualOverride) {
      return {
        ...existing,
        distanceMeters: existing.routeGeoJson
          ? existing.distanceMeters
          : adjustedMeters,
      };
    }
    if (existing.routeGeoJson) {
      return existing;
    }
    return {
      mode: existing.mode,
      distanceMeters: adjustedMeters,
      durationMinutes: estimateDurationMinutes(straightMeters, existing.mode),
      isManualOverride: false,
      routeTargetId: to.id,
    };
  }

  const mode = suggestTransitMode(straightMeters);
  return {
    mode,
    distanceMeters: adjustedMeters,
    durationMinutes: estimateDurationMinutes(straightMeters, mode),
    isManualOverride: false,
    routeTargetId: to.id,
  };
}

/**
 * Recalculate transitToNext for all non-Plan B items in a day's list.
 * Plan B items have their transitToNext cleared so they don't break or join main routing.
 */
export function syncDayTransits(items: PlaceItem[]): PlaceItem[] {
  const mainIndices: number[] = [];
  items.forEach((item, idx) => {
    if (!item.isPlanB) mainIndices.push(idx);
  });

  const mainNextMap = new Map<number, PlaceItem>();
  for (let i = 0; i < mainIndices.length - 1; i++) {
    mainNextMap.set(mainIndices[i], items[mainIndices[i + 1]]);
  }

  return items.map((item, idx) => {
    if (item.isPlanB) {
      if (!item.transitToNext) return item;
      const { transitToNext: _removed, ...rest } = item;
      return rest;
    }
    const nextMain = mainNextMap.get(idx);
    if (!nextMain) {
      if (!item.transitToNext) return item;
      const { transitToNext: _removed, ...rest } = item;
      return rest;
    }
    const nextTransit = computeTransitBetween(item, nextMain, item.transitToNext);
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

  // Scale longitude by cos(lat) so perpendicular vector looks visually orthogonal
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

  // Perpendicular offset (curved gently to one consistent side)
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
 * Greedy Nearest-Neighbor route optimizer.
 * Keeps the first non-Plan B item fixed as anchor (usually starting hotel/station),
 * reorders remaining non-Plan B items, and appends Plan B items untouched.
 */
export function optimizeDayOrderNearestNeighbor(items: PlaceItem[]): {
  sortedItems: PlaceItem[];
  savedMeters: number;
} {
  const mainItems = items.filter((i) => !i.isPlanB);
  const planBItems = items.filter((i) => i.isPlanB);

  if (mainItems.length <= 2) {
    return { sortedItems: syncDayTransits(items), savedMeters: 0 };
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

  const beforeDist = calcTotalDist(mainItems);

  const ordered: PlaceItem[] = [mainItems[0]];
  const remaining = mainItems.slice(1);

  while (remaining.length > 0) {
    const current = ordered[ordered.length - 1];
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
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  const afterDist = calcTotalDist(ordered);
  const combined = [...ordered, ...planBItems];

  return {
    sortedItems: syncDayTransits(combined),
    savedMeters: Math.max(0, beforeDist - afterDist),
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
