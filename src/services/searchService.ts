import {
  PlaceCategory,
  RouteGeoJson,
  TransitMode,
  TRANSIT_MODE_META,
} from '../types/trip';

export interface SearchResultItem {
  id: string;
  name: string;
  localName: string;
  address: string;
  lat: number;
  lng: number;
  category: PlaceCategory;
  provider: 'photon' | 'geoapify';
}

function inferCategoryFromOsm(key?: string, value?: string): PlaceCategory {
  const k = (key || '').toLowerCase();
  const v = (value || '').toLowerCase();

  if (
    v.includes('restaurant') ||
    v.includes('cafe') ||
    v.includes('food') ||
    v.includes('bar') ||
    v.includes('bakery') ||
    v.includes('ramen') ||
    v.includes('sushi') ||
    v.includes('pub')
  ) {
    return 'food';
  }
  if (
    v.includes('hotel') ||
    v.includes('hostel') ||
    v.includes('motel') ||
    v.includes('guest_house') ||
    v.includes('resort')
  ) {
    return 'hotel';
  }
  if (
    k === 'shop' ||
    v.includes('mall') ||
    v.includes('department_store') ||
    v.includes('market') ||
    v.includes('supermarket')
  ) {
    return 'shopping';
  }
  if (
    k === 'railway' ||
    k === 'aeroway' ||
    k === 'public_transport' ||
    v.includes('station') ||
    v.includes('airport') ||
    v.includes('terminal') ||
    v.includes('ferry')
  ) {
    return 'transport';
  }
  if (
    k === 'tourism' ||
    k === 'historic' ||
    k === 'leisure' ||
    v.includes('museum') ||
    v.includes('park') ||
    v.includes('temple') ||
    v.includes('shrine') ||
    v.includes('tower') ||
    v.includes('attraction')
  ) {
    return 'attraction';
  }
  return 'other';
}

function inferCategoryFromGeoapify(categories?: string[]): PlaceCategory {
  const joined = (categories || []).join(',').toLowerCase();
  if (joined.includes('catering') || joined.includes('restaurant') || joined.includes('cafe')) {
    return 'food';
  }
  if (joined.includes('accommodation') || joined.includes('hotel')) {
    return 'hotel';
  }
  if (joined.includes('commercial') || joined.includes('shopping')) {
    return 'shopping';
  }
  if (joined.includes('public_transport') || joined.includes('airport') || joined.includes('railway')) {
    return 'transport';
  }
  if (
    joined.includes('tourism') ||
    joined.includes('entertainment') ||
    joined.includes('heritage') ||
    joined.includes('leisure') ||
    joined.includes('natural')
  ) {
    return 'attraction';
  }
  return 'other';
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number | string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

interface GeoapifyFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    place_id?: string;
    name?: string;
    address_line1?: string;
    address_line2?: string;
    formatted?: string;
    categories?: string[];
  };
}

export async function searchPlaces(
  query: string,
  options: {
    signal?: AbortSignal;
    biasCenter?: { lat: number; lng: number } | null;
    geoapifyApiKey?: string;
  }
): Promise<SearchResultItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const apiKey = options.geoapifyApiKey?.trim();

  if (apiKey) {
    const params = new URLSearchParams({
      text: trimmed,
      limit: '8',
      apiKey,
    });
    if (options.biasCenter) {
      params.set(
        'bias',
        `proximity:${options.biasCenter.lng.toFixed(4)},${options.biasCenter.lat.toFixed(4)}`
      );
    }
    const res = await fetch(
      `https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`,
      { signal: options.signal }
    );
    if (!res.ok) {
      throw new Error(`Geoapify 搜索失败 (${res.status})，请检查 API Key 是否有效`);
    }
    const data = (await res.json()) as { features?: GeoapifyFeature[] };
    return (data.features || [])
      .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
      .map((f, idx) => {
        const [lng, lat] = f.geometry!.coordinates!;
        const p = f.properties || {};
        const name = p.name || p.address_line1 || trimmed;
        const address = p.address_line2 || p.formatted || '';
        return {
          id: p.place_id || `geo-${idx}-${lat}-${lng}`,
          name,
          localName: p.name || p.address_line1 || '',
          address,
          lat,
          lng,
          category: inferCategoryFromGeoapify(p.categories),
          provider: 'geoapify' as const,
        };
      });
  }

  // Default: zero-key Photon API
  const params = new URLSearchParams({
    q: trimmed,
    limit: '8',
  });
  if (options.biasCenter) {
    params.set('lat', options.biasCenter.lat.toFixed(4));
    params.set('lon', options.biasCenter.lng.toFixed(4));
  }

  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
    signal: options.signal,
  });

  if (res.status === 429) {
    throw new Error('Photon 搜索请求过于频繁，请稍等几秒再试');
  }
  if (!res.ok) {
    throw new Error(`搜索服务暂时不可用 (${res.status})，可使用链接/坐标直达添加`);
  }

  const data = (await res.json()) as { features?: PhotonFeature[] };
  return (data.features || [])
    .filter((f) => f.geometry?.coordinates && f.geometry.coordinates.length >= 2)
    .map((f, idx) => {
      const [lng, lat] = f.geometry!.coordinates!;
      const p = f.properties || {};
      const name = p.name || p.street || trimmed;
      const addrParts = [
        p.street && p.housenumber ? `${p.street} ${p.housenumber}` : p.street,
        p.district,
        p.city,
        p.state,
        p.country,
      ].filter(Boolean);
      return {
        id: `photon-${p.osm_id ?? idx}-${idx}`,
        name,
        localName: p.name || '',
        address: addrParts.join(', '),
        lat,
        lng,
        category: inferCategoryFromOsm(p.osm_key, p.osm_value),
        provider: 'photon' as const,
      };
    });
}

export async function fetchGeoapifyRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TransitMode,
  apiKey: string
): Promise<{
  routeGeoJson: RouteGeoJson;
  distanceMeters: number;
  durationMinutes: number;
}> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('请先在设置中填写 Geoapify API Key');
  }

  const geoapifyMode = TRANSIT_MODE_META[mode]?.geoapifyMode || 'walk';
  const waypoints = `${from.lat},${from.lng}|${to.lat},${to.lng}`;

  const tryFetch = async (routeMode: string) => {
    const url = `https://api.geoapify.com/v1/routing?waypoints=${encodeURIComponent(
      waypoints
    )}&mode=${encodeURIComponent(routeMode)}&apiKey=${encodeURIComponent(key)}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Geoapify 算路失败 (${res.status})`);
    }
    return (await res.json()) as {
      features?: Array<{
        properties?: { distance?: number; time?: number };
        geometry?:
          | { type: 'LineString'; coordinates: [number, number][] }
          | { type: 'MultiLineString'; coordinates: [number, number][][] };
      }>;
    };
  };

  let data;
  try {
    data = await tryFetch(geoapifyMode);
  } catch (err) {
    // Fallback if public transit routing unavailable in that region
    if (geoapifyMode === 'transit') {
      data = await tryFetch('approximated_transit');
    } else {
      throw err;
    }
  }

  const feature = data.features?.[0];
  if (!feature?.geometry) {
    throw new Error('未获取到有效路线，可能是两地之间无连续路网');
  }

  let coordinates: [number, number][] = [];
  if (feature.geometry.type === 'LineString') {
    coordinates = feature.geometry.coordinates;
  } else if (feature.geometry.type === 'MultiLineString') {
    coordinates = feature.geometry.coordinates.flat();
  }

  if (coordinates.length < 2) {
    throw new Error('返回的路线坐标点不足');
  }

  const distanceMeters = Math.round(feature.properties?.distance ?? 0);
  const durationMinutes = Math.max(
    1,
    Math.round((feature.properties?.time ?? 60) / 60)
  );

  return {
    routeGeoJson: {
      type: 'LineString',
      coordinates,
    },
    distanceMeters,
    durationMinutes,
  };
}
