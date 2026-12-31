import {
  PlaceItem,
  TransitLeg,
  TransitMode,
  TRANSIT_MODE_META,
} from '../types/trip';

const WEB_MERCATOR_HALF_CIRCUMFERENCE = 20037508.34;

/**
 * Convert WGS84 (EPSG:4326) lat/lng to Web Mercator (EPSG:3857) meters
 * used by Naver Map web directions URLs (`https://map.naver.com/p/directions/...`).
 */
export function wgs84ToWebMercator(
  lat: number,
  lng: number
): { x: number; y: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const x = (lng * WEB_MERCATOR_HALF_CIRCUMFERENCE) / 180;
  const rad = (clampedLat * Math.PI) / 180;
  const y =
    (Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) *
    WEB_MERCATOR_HALF_CIRCUMFERENCE;
  return { x, y };
}

function sanitizeNaverSegmentName(
  place: Pick<PlaceItem, 'name' | 'localName'>
): string {
  const raw = place.localName?.trim() || place.name.trim() || 'Location';
  // Replace delimiters that would split Naver Map's comma/slash path syntax
  return raw.replace(/[,/]/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanitizeRawNaverName(rawName: string): string {
  return (rawName || 'Location')
    .replace(/[,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getGoogleMapsPlaceUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

export function getGoogleMapsDirectionsUrl(
  from: Pick<PlaceItem, 'lat' | 'lng'>,
  to: Pick<PlaceItem, 'lat' | 'lng'>,
  mode: TransitMode = 'transit'
): string {
  const travelmode = TRANSIT_MODE_META[mode]?.gmapsMode || 'transit';
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=${travelmode}`;
}

export function getNaverMapSearchUrl(
  place: Pick<PlaceItem, 'name' | 'localName'>
): string {
  const query = place.localName?.trim() || place.name.trim();
  return `https://map.naver.com/p/search/${encodeURIComponent(query)}`;
}

/**
 * Build a verified Naver Map web route URL (`https://map.naver.com/p/directions/...`)
 * using EPSG:3857 coordinates, place names, and travel mode (`walk` | `transit` | `car` | `bicycle`).
 * Falls back to destination search if coordinates are missing/invalid.
 */
export function getNaverMapDirectionsUrl(
  from: Pick<PlaceItem, 'lat' | 'lng' | 'name' | 'localName'>,
  to: Pick<PlaceItem, 'lat' | 'lng' | 'name' | 'localName'>,
  mode: TransitMode = 'transit'
): string {
  if (
    !Number.isFinite(from.lat) ||
    !Number.isFinite(from.lng) ||
    !Number.isFinite(to.lat) ||
    !Number.isFinite(to.lng)
  ) {
    return getNaverMapSearchUrl(to);
  }

  const start = wgs84ToWebMercator(from.lat, from.lng);
  const end = wgs84ToWebMercator(to.lat, to.lng);
  const startName = encodeURIComponent(sanitizeNaverSegmentName(from));
  const endName = encodeURIComponent(sanitizeNaverSegmentName(to));
  const naverMode = TRANSIT_MODE_META[mode]?.naverMode || 'transit';

  return `https://map.naver.com/p/directions/${start.x.toFixed(2)},${start.y.toFixed(2)},${startName},,/${end.x.toFixed(2)},${end.y.toFixed(2)},${endName},,/-/${naverMode}`;
}

/**
 * Official NAVER Cloud Platform URL scheme (`nmap://route/...`) for direct mobile app launch.
 */
export function getNaverMapAppDirectionsUrl(
  from: Pick<PlaceItem, 'lat' | 'lng' | 'name' | 'localName'>,
  to: Pick<PlaceItem, 'lat' | 'lng' | 'name' | 'localName'>,
  mode: TransitMode = 'transit'
): string {
  const naverMode = TRANSIT_MODE_META[mode]?.naverMode || 'transit';
  const appMode = naverMode === 'transit' ? 'public' : naverMode;
  const params = new URLSearchParams({
    slat: String(from.lat),
    slng: String(from.lng),
    sname: sanitizeNaverSegmentName(from),
    dlat: String(to.lat),
    dlng: String(to.lng),
    dname: sanitizeNaverSegmentName(to),
    appname: 'triparc',
  });
  return `nmap://route/${appMode}?${params.toString()}`;
}

export function getAppleMapsPlaceUrl(
  place: Pick<PlaceItem, 'name' | 'lat' | 'lng'>
): string {
  return `https://maps.apple.com/?ll=${place.lat},${place.lng}&q=${encodeURIComponent(
    place.name
  )}`;
}

export function getAppleMapsDirectionsUrl(
  from: Pick<PlaceItem, 'lat' | 'lng'>,
  to: Pick<PlaceItem, 'lat' | 'lng'>,
  mode: TransitMode = 'transit'
): string {
  const dirflg = TRANSIT_MODE_META[mode]?.appleDirflg || 'r';
  return `https://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${to.lat},${to.lng}&dirflg=${dirflg}`;
}

// =============================================================================
// Per-Leg Navigation URLs (supports both exact coordinates AND station/waypoint names!)
// =============================================================================

function resolveLegEndpoint(
  legName: string,
  explicitLat: number | undefined,
  explicitLng: number | undefined,
  anchorPlace: Pick<PlaceItem, 'name' | 'localName' | 'lat' | 'lng'> | null
): {
  label: string;
  queryForMap: string;
  lat?: number;
  lng?: number;
} {
  const trimmed = legName.trim();

  if (
    typeof explicitLat === 'number' &&
    Number.isFinite(explicitLat) &&
    typeof explicitLng === 'number' &&
    Number.isFinite(explicitLng)
  ) {
    return {
      label: trimmed || `${explicitLat.toFixed(4)},${explicitLng.toFixed(4)}`,
      queryForMap: `${explicitLat},${explicitLng}`,
      lat: explicitLat,
      lng: explicitLng,
    };
  }

  // If endpoint matches the segment's anchor place (or name omitted), use exact anchor coordinates!
  if (
    anchorPlace &&
    (!trimmed ||
      trimmed === anchorPlace.name.trim() ||
      (anchorPlace.localName && trimmed === anchorPlace.localName.trim()))
  ) {
    return {
      label: sanitizeNaverSegmentName(anchorPlace),
      queryForMap: `${anchorPlace.lat},${anchorPlace.lng}`,
      lat: anchorPlace.lat,
      lng: anchorPlace.lng,
    };
  }

  // Otherwise use the custom transfer station / waypoint name
  return {
    label: trimmed || anchorPlace?.name || 'Location',
    queryForMap: trimmed || anchorPlace?.localName || anchorPlace?.name || '',
  };
}

export function getLegNavigationUrls(
  leg: TransitLeg,
  legIndex: number,
  totalLegs: number,
  fromPlace: Pick<PlaceItem, 'name' | 'localName' | 'lat' | 'lng'>,
  toPlace: Pick<PlaceItem, 'name' | 'localName' | 'lat' | 'lng'>
): {
  google: string;
  naver: string;
  apple: string;
} {
  const start = resolveLegEndpoint(
    leg.fromName,
    leg.fromLat,
    leg.fromLng,
    legIndex === 0 ? fromPlace : null
  );
  const end = resolveLegEndpoint(
    leg.toName,
    leg.toLat,
    leg.toLng,
    legIndex === totalLegs - 1 ? toPlace : null
  );

  const meta = TRANSIT_MODE_META[leg.mode] ?? TRANSIT_MODE_META.transit;

  const google = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
    start.queryForMap
  )}&destination=${encodeURIComponent(end.queryForMap)}&travelmode=${
    meta.gmapsMode
  }`;

  const apple = `https://maps.apple.com/?saddr=${encodeURIComponent(
    start.queryForMap
  )}&daddr=${encodeURIComponent(end.queryForMap)}&dirflg=${meta.appleDirflg}`;

  // Naver Map: when both endpoints have coordinates, build full EPSG:3857 directions URL;
  // when an intermediate station only has a name, still open Naver Map directions/search cleanly with that segment's endpoints.
  let naver: string;
  if (
    start.lat !== undefined &&
    start.lng !== undefined &&
    end.lat !== undefined &&
    end.lng !== undefined
  ) {
    const sMerc = wgs84ToWebMercator(start.lat, start.lng);
    const eMerc = wgs84ToWebMercator(end.lat, end.lng);
    naver = `https://map.naver.com/p/directions/${sMerc.x.toFixed(2)},${sMerc.y.toFixed(
      2
    )},${encodeURIComponent(sanitizeRawNaverName(start.label))},,/${eMerc.x.toFixed(
      2
    )},${eMerc.y.toFixed(2)},${encodeURIComponent(
      sanitizeRawNaverName(end.label)
    )},,/-/${meta.naverMode}`;
  } else {
    const sPart =
      start.lat !== undefined && start.lng !== undefined
        ? (() => {
            const m = wgs84ToWebMercator(start.lat, start.lng);
            return `${m.x.toFixed(2)},${m.y.toFixed(2)},${encodeURIComponent(
              sanitizeRawNaverName(start.label)
            )},,`;
          })()
        : `,,${encodeURIComponent(sanitizeRawNaverName(start.label))},,`;
    const ePart =
      end.lat !== undefined && end.lng !== undefined
        ? (() => {
            const m = wgs84ToWebMercator(end.lat, end.lng);
            return `${m.x.toFixed(2)},${m.y.toFixed(2)},${encodeURIComponent(
              sanitizeRawNaverName(end.label)
            )},,`;
          })()
        : `,,${encodeURIComponent(sanitizeRawNaverName(end.label))},,`;
    naver = `https://map.naver.com/p/directions/${sPart}/${ePart}/-/${meta.naverMode}`;
  }

  return { google, naver, apple };
}
