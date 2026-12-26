import {
  BookingStatus,
  CATEGORY_META,
  CURRENCY_META,
  CurrencyCode,
  DAY_COLORS,
  PlaceCategory,
  PlaceItem,
  TRANSIT_MODE_META,
  TransitMode,
  Trip,
  createDefaultExchangeRates,
} from '../types/trip';
import {
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
  syncDayTransits,
} from './geo';
import { generateId } from '../store/useTripStore';

const CAT_LIST: PlaceCategory[] = [
  'attraction',
  'food',
  'hotel',
  'shopping',
  'transport',
  'other',
];
const BOOK_LIST: BookingStatus[] = ['none', 'todo', 'booked'];
const CUR_LIST: CurrencyCode[] = ['CNY', 'JPY', 'KRW', 'USD', 'EUR'];
const MODE_LIST: TransitMode[] = ['walk', 'transit', 'drive', 'flight'];

// Legacy v1 object shapes (kept for backward decoding compatibility)
interface CompactPlaceV1 {
  n: string;
  ln?: string;
  la: number;
  lo: number;
  c?: number;
  sm?: number;
  oh?: string;
  bs?: number;
  co?: number;
  cu?: number;
  no?: string;
  u?: string;
  pb?: 1;
  tm?: number;
  td?: number;
}

interface CompactTripV1 {
  v: 1;
  t: string;
  sd: string;
  bc: number;
  er?: Record<string, number>;
  d: Array<{ t: string; co?: string; p: CompactPlaceV1[] }>;
  w?: CompactPlaceV1[];
}

/**
 * Compact Tuple v2 place array:
 * [0: name, 1: lat, 2: lng, 3: catIdx, 4: stayMin, 5: bookIdx, 6: cost, 7: curIdx,
 *  8: localName, 9: openHours, 10: notes, 11: url, 12: isPlanB(0|1), 13: modeIdx, 14: manualDur]
 * Trailing empty/default slots are trimmed to minimize URL & QR length.
 */
type PlaceTupleV2 = Array<string | number>;
type DayTupleV2 = [string, string, PlaceTupleV2[]];
type TripTupleV2 = [
  2,
  string, // title
  string, // startDate
  number, // baseCurrencyIdx
  Record<string, number> | 0, // custom exchangeRates or 0
  DayTupleV2[], // days
  PlaceTupleV2[]?, // wishlist (omitted if empty or lite)
];

function packPlaceV2(
  p: PlaceItem,
  baseCurIdx: number,
  lite: boolean
): PlaceTupleV2 {
  const catIdx = Math.max(0, CAT_LIST.indexOf(p.category));
  const bookIdx = Math.max(0, BOOK_LIST.indexOf(p.bookingStatus));
  const curIdx = Math.max(0, CUR_LIST.indexOf(p.currency));
  const modeIdx =
    !p.isPlanB && p.transitToNext
      ? Math.max(0, MODE_LIST.indexOf(p.transitToNext.mode))
      : -1;
  const manualDur =
    !p.isPlanB && p.transitToNext?.isManualOverride
      ? p.transitToNext.durationMinutes
      : 0;

  const tuple: PlaceTupleV2 = [
    p.name,
    Number(p.lat.toFixed(6)),
    Number(p.lng.toFixed(6)),
    catIdx,
    p.stayMinutes === 60 ? 0 : p.stayMinutes,
    bookIdx,
    p.cost > 0 ? p.cost : 0,
    p.cost > 0 && curIdx !== baseCurIdx ? curIdx : -1,
    p.localName || '',
    lite ? '' : p.openingHoursNote || '',
    lite ? '' : p.notes || '',
    lite ? '' : p.externalUrl || '',
    p.isPlanB ? 1 : 0,
    modeIdx,
    manualDur,
  ];

  // Trim trailing empty/default fields
  while (tuple.length > 3) {
    const last = tuple[tuple.length - 1];
    if (last === '' || last === 0 || last === -1) {
      tuple.pop();
    } else {
      break;
    }
  }
  return tuple;
}

function unpackPlaceV2(
  t: PlaceTupleV2,
  baseCurrency: CurrencyCode
): PlaceItem {
  const name = String(t[0] || '未命名地点');
  const lat = Number(t[1]);
  const lng = Number(t[2]);
  const catIdx = Number(t[3] ?? 0);
  const stayRaw = Number(t[4] ?? 0);
  const bookIdx = Number(t[5] ?? 0);
  const cost = Number(t[6] ?? 0);
  const curIdx = t[7] !== undefined ? Number(t[7]) : -1;
  const localName = t[8] ? String(t[8]) : '';
  const openingHoursNote = t[9] ? String(t[9]) : '';
  const notes = t[10] ? String(t[10]) : '';
  const externalUrl = t[11] ? String(t[11]) : '';
  const isPlanB = Number(t[12] ?? 0) === 1;
  const modeIdx = t[13] !== undefined ? Number(t[13]) : -1;
  const manualDur = Number(t[14] ?? 0);

  const item: PlaceItem = {
    id: generateId('place'),
    name,
    localName,
    lat,
    lng,
    category: CAT_LIST[catIdx] ?? 'attraction',
    stayMinutes: stayRaw > 0 ? stayRaw : 60,
    openingHoursNote,
    bookingStatus: BOOK_LIST[bookIdx] ?? 'none',
    cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    currency:
      curIdx >= 0 && CUR_LIST[curIdx] ? CUR_LIST[curIdx] : baseCurrency,
    notes,
    externalUrl,
    isPlanB,
  };

  if (!isPlanB && modeIdx >= 0 && MODE_LIST[modeIdx]) {
    item.transitToNext = {
      mode: MODE_LIST[modeIdx],
      durationMinutes: manualDur > 0 ? manualDur : 15,
      distanceMeters: 0,
      isManualOverride: manualDur > 0,
    };
  }
  return item;
}

function unpackPlaceV1(
  cp: CompactPlaceV1,
  baseCurrency: CurrencyCode
): PlaceItem {
  const baseCurIdx = CUR_LIST.indexOf(baseCurrency);
  const currency =
    cp.cu !== undefined && CUR_LIST[cp.cu]
      ? CUR_LIST[cp.cu]
      : CUR_LIST[baseCurIdx] || 'CNY';

  const item: PlaceItem = {
    id: generateId('place'),
    name: String(cp.n || '未命名地点'),
    localName: cp.ln ? String(cp.ln) : '',
    lat: Number(cp.la),
    lng: Number(cp.lo),
    category:
      cp.c !== undefined && CAT_LIST[cp.c] ? CAT_LIST[cp.c] : 'attraction',
    stayMinutes:
      cp.sm !== undefined && Number.isFinite(cp.sm) ? Math.max(0, cp.sm) : 60,
    openingHoursNote: cp.oh ? String(cp.oh) : '',
    bookingStatus:
      cp.bs !== undefined && BOOK_LIST[cp.bs] ? BOOK_LIST[cp.bs] : 'none',
    cost: cp.co !== undefined && Number.isFinite(cp.co) ? cp.co : 0,
    currency,
    notes: cp.no ? String(cp.no) : '',
    externalUrl: cp.u ? String(cp.u) : '',
    isPlanB: cp.pb === 1,
  };

  if (cp.tm !== undefined && MODE_LIST[cp.tm]) {
    item.transitToNext = {
      mode: MODE_LIST[cp.tm],
      durationMinutes: cp.td ?? 15,
      distanceMeters: 0,
      isManualOverride: cp.td !== undefined,
    };
  }
  return item;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 === 1) {
    throw new Error(
      '分享链接不完整或缺少字符，请确认已完整复制好友发来的链接。'
    );
  }
  const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const pad =
    normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  let binary: string;
  try {
    binary = atob(normalized + pad);
  } catch {
    throw new Error(
      '分享链接格式无效或已被截断，请重新复制完整的分享链接。'
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(data as unknown as BufferSource);
    writer.close();
    const outBuf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(outBuf);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器版本较旧，不支持解压分享链接');
  }
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(data as unknown as BufferSource);
    writer.close();
    const outBuf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(outBuf);
  } catch {
    throw new Error('分享链接数据已损坏或不完整，无法解压还原。');
  }
}

/**
 * Encode a Trip into a compact Tuple v2 share token (`d2.<b64url>` or `u2.<b64url>`).
 * When `lite: true`, omits verbose notes/openingHours/wishlist so QR codes remain crisp & fast-scanning.
 */
export async function encodeTripToShareToken(
  trip: Trip,
  options: { lite?: boolean } = {}
): Promise<string> {
  const lite = Boolean(options.lite);
  const baseCurIdx = Math.max(0, CUR_LIST.indexOf(trip.baseCurrency));
  const defaultRates = createDefaultExchangeRates(trip.baseCurrency);

  const customRates: Record<string, number> = {};
  for (const c of CUR_LIST) {
    if (c !== trip.baseCurrency && trip.exchangeRates[c] !== defaultRates[c]) {
      customRates[c] = trip.exchangeRates[c];
    }
  }

  const daysTuple: DayTupleV2[] = trip.days.map((day, idx) => [
    day.title,
    day.color !== DAY_COLORS[idx % DAY_COLORS.length] ? day.color : '',
    day.items.map((p) => packPlaceV2(p, baseCurIdx, lite)),
  ]);

  const payloadObj: TripTupleV2 = [
    2,
    trip.title,
    trip.startDate,
    baseCurIdx,
    Object.keys(customRates).length > 0 ? customRates : 0,
    daysTuple,
  ];

  if (!lite && trip.wishlist.length > 0) {
    payloadObj.push(trip.wishlist.map((p) => packPlaceV2(p, baseCurIdx, false)));
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const compressed = await compressDeflateRaw(jsonBytes);
  if (compressed && compressed.length < jsonBytes.length) {
    return `d2.${bytesToBase64Url(compressed)}`;
  }
  return `u2.${bytesToBase64Url(jsonBytes)}`;
}

/**
 * Build full shareable URL with `#share=<token>`.
 */
export async function buildShareUrl(
  trip: Trip,
  options: { lite?: boolean } = {}
): Promise<{
  url: string;
  token: string;
}> {
  const token = await encodeTripToShareToken(trip, options);
  const base = `${window.location.origin}${window.location.pathname}`;
  return {
    url: `${base}#share=${token}`,
    token,
  };
}

function finalizeDayItems(rawItems: PlaceItem[]): PlaceItem[] {
  const mainItems = rawItems.filter((i) => !i.isPlanB);
  for (let i = 0; i < mainItems.length - 1; i++) {
    if (mainItems[i].transitToNext) {
      mainItems[i].transitToNext!.routeTargetId = mainItems[i + 1].id;
    }
  }
  return syncDayTransits(rawItems);
}

/**
 * Extract `#share=<token>` from a URL hash, pasted full link, or chat message, and decode back to Trip.
 * Supports both v2 tuple tokens (`d2.`/`u2.`) and v1 object tokens (`d1.`/`u1.`).
 */
export async function decodeTripFromShareInput(
  hashOrUrl: string
): Promise<Trip | null> {
  const match = hashOrUrl.match(/#?share=((?:d1|u1|d2|u2)\.[A-Za-z0-9_-]+)/);
  if (!match?.[1]) return null;

  const token = match[1];
  const prefix = token.slice(0, 3);
  const payload = token.slice(3);

  const rawBytes = base64UrlToBytes(payload);
  const isCompressed = prefix === 'd1.' || prefix === 'd2.';
  const jsonBytes = isCompressed
    ? await decompressDeflateRaw(rawBytes)
    : rawBytes;
  const text = new TextDecoder().decode(jsonBytes);
  const parsed = JSON.parse(text) as TripTupleV2 | CompactTripV1;

  // Handle v2 tuple format
  if (Array.isArray(parsed) && parsed[0] === 2) {
    const [, title, startDate, baseCurIdx, customRates, rawDays, rawWish] =
      parsed;
    const baseCurrency = CUR_LIST[baseCurIdx] ?? 'CNY';
    const exchangeRates = createDefaultExchangeRates(baseCurrency);
    if (customRates && typeof customRates === 'object') {
      for (const c of CUR_LIST) {
        const val = Number(customRates[c]);
        if (c !== baseCurrency && Number.isFinite(val) && val > 0) {
          exchangeRates[c] = val;
        }
      }
    }

    const days = (rawDays || []).map(([dayTitle, dayColor, rawItems], idx) => ({
      id: generateId('day'),
      dayIndex: idx + 1,
      title: dayTitle || `第 ${idx + 1} 天行程`,
      color: dayColor || DAY_COLORS[idx % DAY_COLORS.length],
      items: finalizeDayItems(
        (rawItems || []).map((t) => unpackPlaceV2(t, baseCurrency))
      ),
    }));

    const wishlist = (rawWish || []).map((t) => ({
      ...unpackPlaceV2(t, baseCurrency),
      isPlanB: false,
    }));

    return {
      id: generateId('trip-shared'),
      title: title || '好友分享的行程',
      startDate: startDate || new Date().toISOString().slice(0, 10),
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
    };
  }

  // Handle legacy v1 object format
  const compact = parsed as CompactTripV1;
  if (!compact || !Array.isArray(compact.d)) {
    throw new Error('分享链接数据格式无效');
  }

  const baseCurrency = CUR_LIST[compact.bc] ?? 'CNY';
  const exchangeRates = createDefaultExchangeRates(baseCurrency);
  if (compact.er) {
    for (const c of CUR_LIST) {
      const val = Number(compact.er[c]);
      if (c !== baseCurrency && Number.isFinite(val) && val > 0) {
        exchangeRates[c] = val;
      }
    }
  }

  const days = compact.d.map((cd, idx) => ({
    id: generateId('day'),
    dayIndex: idx + 1,
    title: cd.t || `第 ${idx + 1} 天行程`,
    color: cd.co || DAY_COLORS[idx % DAY_COLORS.length],
    items: finalizeDayItems(
      (cd.p || []).map((cp) => unpackPlaceV1(cp, baseCurrency))
    ),
  }));

  const wishlist = (compact.w || []).map((cp) => ({
    ...unpackPlaceV1(cp, baseCurrency),
    isPlanB: false,
  }));

  return {
    id: generateId('trip-shared'),
    title: compact.t || '好友分享的行程',
    startDate: compact.sd || new Date().toISOString().slice(0, 10),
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
  };
}

/**
 * Generate a clean WeChat / iMessage / group-chat ready text itinerary with share link.
 */
export function generateChatShareText(trip: Trip, shareUrl?: string): string {
  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;
  const dayDots = ['🟣', '🔴', '🟢', '🟠', '🔵', '🩵', '🩷'];

  let totalStops = 0;
  let totalBudget = 0;
  trip.days.forEach((d) => {
    d.items.forEach((p) => {
      if (!p.isPlanB) {
        totalStops += 1;
        totalBudget += convertToBaseCurrency(
          p.cost,
          p.currency,
          trip.exchangeRates
        );
      }
    });
  });

  const lines: string[] = [];
  lines.push(`🗺️ ${trip.title}（${trip.days.length}天 · ${totalStops}站）`);
  lines.push(
    `📅 ${trip.startDate} 出发｜预算约 ${baseSymbol}${Math.round(
      totalBudget
    ).toLocaleString()} ${trip.baseCurrency}`
  );
  lines.push('');

  trip.days.forEach((day) => {
    const dot = dayDots[(day.dayIndex - 1) % dayDots.length];
    const mainItems = day.items.filter((i) => !i.isPlanB);
    const stay = mainItems.reduce((s, p) => s + (p.stayMinutes || 0), 0);
    const transit = mainItems.reduce(
      (s, p, idx) =>
        idx < mainItems.length - 1
          ? s + (p.transitToNext?.durationMinutes ?? 0)
          : s,
      0
    );

    lines.push(`${dot} Day ${day.dayIndex} · ${day.title}`);
    lines.push(`   ⏱️ 总计 ${formatDuration(stay + transit)}`);

    mainItems.forEach((p, idx) => {
      const cat = CATEGORY_META[p.category].label;
      lines.push(
        `   ${idx + 1}. ${p.name} [${cat}] (${formatDuration(p.stayMinutes)})`
      );
      if (idx < mainItems.length - 1 && p.transitToNext) {
        lines.push(
          `      ↓ ${TRANSIT_MODE_META[p.transitToNext.mode].shortLabel} ${formatDistance(
            p.transitToNext.distanceMeters
          )} · ${p.transitToNext.durationMinutes}分钟`
        );
      }
    });
    lines.push('');
  });

  if (shareUrl) {
    lines.push('👇 点击链接在手机上查看交互地图 & 一键导入：');
    lines.push(shareUrl);
  }

  return lines.join('\n').trim();
}
