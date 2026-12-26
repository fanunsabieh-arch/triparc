export type LocationParseResult =
  | {
      ok: true;
      lat: number;
      lng: number;
      suggestedName: string;
      sourceLabel: string;
    }
  | {
      ok: false;
      kind: 'empty' | 'short_link' | 'invalid';
      error: string;
    };

const SHORT_LINK_PATTERN =
  /(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|maps\.google\.com\/\?cid=)/i;

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function extractPlaceNameFromUrl(raw: string): string {
  // Match Google Maps /place/<Name>/...
  const placeMatch = raw.match(/\/maps\/place\/([^/@?#]+)/i);
  if (placeMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
      // Ignore if the segment itself is just coordinates
      if (decoded && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(decoded)) {
        return decoded;
      }
    } catch {
      return placeMatch[1].replace(/\+/g, ' ').trim();
    }
  }

  // Match Apple Maps ?q=<Name> or Google Maps ?q=<Name>
  const qMatch = raw.match(/[?&](?:q|query)=([^&]+)/i);
  if (qMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(qMatch[1].replace(/\+/g, ' ')).trim();
      if (decoded && !/^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(decoded)) {
        return decoded;
      }
    } catch {
      // ignore
    }
  }

  return '';
}

/**
 * Pure frontend regex parser for Google Maps URLs and raw coordinates.
 * Strictly NEVER issues network requests or fetches short links.
 */
export function parseLocationInput(input: string): LocationParseResult {
  const raw = input.trim();
  if (!raw) {
    return { ok: false, kind: 'empty', error: '' };
  }

  // Strictly block short links with helpful instructions
  if (SHORT_LINK_PATTERN.test(raw)) {
    return {
      ok: false,
      kind: 'short_link',
      error:
        '检测到 Google Maps 短链接（如 maps.app.goo.gl）。由于浏览器跨域限制，无法自动展开短链。请先在浏览器新标签页打开该短链，待地址栏跳转为完整链接后复制粘贴到此处。',
    };
  }

  const normalized = raw.replace(/%21/gi, '!');
  const suggestedName = extractPlaceNameFromUrl(raw);

  // Priority 1: Exact Google Maps pin marker !3dLAT!4dLNG
  const exactPinMatches = [
    ...normalized.matchAll(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/g),
  ];
  if (exactPinMatches.length > 0) {
    // Use the last exact pin in the URL (in Google Maps place/dir URLs, the last !3d!4d is the target POI)
    const last = exactPinMatches[exactPinMatches.length - 1];
    const lat = Number.parseFloat(last[1]);
    const lng = Number.parseFloat(last[2]);
    if (isValidLatLng(lat, lng)) {
      return {
        ok: true,
        lat,
        lng,
        suggestedName,
        sourceLabel: 'Google Maps 精准标记 (!3d / !4d)',
      };
    }
  }

  // Priority 2: Viewport or marker @LAT,LNG
  const atMatch = normalized.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = Number.parseFloat(atMatch[1]);
    const lng = Number.parseFloat(atMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return {
        ok: true,
        lat,
        lng,
        suggestedName,
        sourceLabel: '地图链接坐标 (@lat,lng)',
      };
    }
  }

  // Priority 2b: Query param coordinates ?q=lat,lng or ll=lat,lng or query=lat,lng
  const queryCoordMatch = normalized.match(
    /[?&](?:q|query|ll|center)=(-?\d+\.\d+)(?:%2C|,)\s*(-?\d+\.\d+)/i
  );
  if (queryCoordMatch) {
    const lat = Number.parseFloat(queryCoordMatch[1]);
    const lng = Number.parseFloat(queryCoordMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return {
        ok: true,
        lat,
        lng,
        suggestedName,
        sourceLabel: '地图查询参数坐标',
      };
    }
  }

  // Priority 3: Direct "lat, lng" input (supports English/Chinese commas or whitespace)
  const directMatch = raw.match(
    /^\(?\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*\)?$/
  );
  if (directMatch) {
    const lat = Number.parseFloat(directMatch[1]);
    const lng = Number.parseFloat(directMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return {
        ok: true,
        lat,
        lng,
        suggestedName: '',
        sourceLabel: '直接经纬度坐标',
      };
    }
  }

  return {
    ok: false,
    kind: 'invalid',
    error:
      '未能识别坐标。请粘贴包含 !3d...!4d... 或 @纬度,经度 的 Google Maps 完整链接，或直接输入如 35.6595, 139.7004 的经纬度。',
  };
}
