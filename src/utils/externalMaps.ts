import { PlaceItem, TransitMode, TRANSIT_MODE_META } from '../types/trip';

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
 * using EPSG:3857 coordinates, place names, and travel mode (`walk` | `transit` | `car`).
 * Works across desktop & mobile browsers (and offers native app open on mobile).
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
  const naverMode =
    mode === 'walk' ? 'walk' : mode === 'drive' ? 'car' : 'transit';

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
  const appMode =
    mode === 'walk' ? 'walk' : mode === 'drive' ? 'car' : 'public';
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
  const dirflg = mode === 'walk' ? 'w' : mode === 'drive' ? 'd' : 'r';
  return `https://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${to.lat},${to.lng}&dirflg=${dirflg}`;
}
