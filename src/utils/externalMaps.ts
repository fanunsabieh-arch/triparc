import { PlaceItem, TransitMode, TRANSIT_MODE_META } from '../types/trip';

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
