import {
  BookingStatus,
  CATEGORY_META,
  CURRENCY_META,
  CurrencyCode,
  DAY_COLORS,
  NoteCard,
  NoteCardKind,
  PlaceCategory,
  PlaceItem,
  TRANSIT_MODE_META,
  TransitLeg,
  TransitMode,
  Trip,
  createDefaultExchangeRates,
} from '../types/trip';
import {
  buildDayHierarchy,
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
  haversineDistanceMeters,
  suggestTransitMode,
  syncDayTransits,
} from './geo';
import {
  generateLegId,
  getTransitLegs,
  hasCustomLegs,
  pickPrimaryModeFromLegs,
} from './transitLegs';
import {
  NOTE_CARD_KINDS,
  generateNoteCardId,
  generateShoppingItemId,
  getPlaceNoteCards,
  normalizePlaceNoteFields,
  normalizeSingleNoteCard,
  serializeNoteCardsToLegacyNotes,
} from './noteCards';
import { generateId, generateTripUuid } from '../store/useTripStore';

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
// Keep indices 0..3 unchanged for 100% backward compatibility with existing d1/d2/d3 links;
// codes 1..7 fit inside existing 3-bit transitMode field (bits 6..8).
const MODE_LIST: TransitMode[] = [
  'walk',
  'transit',
  'drive',
  'flight',
  'train',
  'taxi',
  'bike',
];

// =============================================================================
// Legacy v1 & v2 Types (retained for full backward decoding & non-CompressionStream fallback)
// =============================================================================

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

type PlaceTupleV2 = Array<string | number>;
type DayTupleV2 = [string, string, PlaceTupleV2[]];
type TripTupleV2 = [
  2,
  string,
  string,
  number,
  Record<string, number> | 0,
  DayTupleV2[],
  PlaceTupleV2[]?,
];

// =============================================================================
// v3 Ultra-Compact Schema (`#share=d3.<base64url>`)
// - Coordinates: integer × 1e5, delta-encoded from previous point (1st point is absolute)
// - Small enums bit-packed into a single integer `flags`:
//     bits 0..2  : category index (0..5)
//     bits 3..4  : bookingStatus index (0..2)
//     bit  5     : isPlanB (0|1)
//     bits 6..8  : transitMode (0=auto/none, 1=walk, 2=transit, 3=drive, 4=flight)
//     bits 9..11 : currency (0=same as baseCurrency, 1..5=CUR_LIST[v-1])
// - Positional array tuple (zero per-place object key overhead; trailing empty/0 trimmed):
//     [0: name, 1: dLat, 2: dLng, 3: flags, 4: localName, 5: stayMin(!=60 ? m : 0),
//      6: cost, 7: manualTransitDur, 8: notes (string) OR CardTupleV3[],
//      9: openHours, 10: url(https:// stripped)]
//   Slot 8 polymorphism keeps full backward compatibility with earlier v3 links:
//     - string: legacy plain notes, single simple note card, or lite-mode trimmed notes summary
//     - CardTupleV3[]: [kindIdx | (done ? 8 : 0), body, title?] for full structured noteCards
// - Top-level short-key object `{ t, s, b?, r?, d, w? }` with YYYYMMDD integer startDate.
// - Default day titles ("第 N 天行程"), default colors, internal IDs, timestamps,
//   routeGeoJson, and default exchange rates are omitted and restored on decode.
// =============================================================================

type ShoppingItemTupleV3 = string | [string, 1];
type CardBodySlotV3 = string | ShoppingItemTupleV3[];
type CardTupleV3 = [number, CardBodySlotV3] | [number, CardBodySlotV3, string];
type LegTupleV3 = Array<string | number>;
type PlaceTupleV3 = Array<string | number | CardTupleV3[] | LegTupleV3[]>;

function packLegsSlotV3(
  p: PlaceItem,
  nextTarget: PlaceItem | undefined,
  lite: boolean
): LegTupleV3[] | 0 {
  if (lite || p.isPlanB || !nextTarget || !p.transitToNext) return 0;
  if (!hasCustomLegs(p.transitToNext, p.name, nextTarget.name)) return 0;

  const legs = getTransitLegs(p.transitToNext, p, nextTarget);
  if (legs.length === 0) return 0;

  return legs.map((leg): LegTupleV3 => {
    const mIdx = Math.max(0, MODE_LIST.indexOf(leg.mode));
    const tuple: LegTupleV3 = [
      mIdx,
      Math.max(1, Math.round(leg.durationMinutes || 15)),
      leg.fromName?.trim() || '',
      leg.toName?.trim() || '',
      leg.distanceMeters && leg.distanceMeters > 0
        ? Math.round(leg.distanceMeters)
        : 0,
      leg.note?.trim() || '',
    ];
    while (tuple.length > 2) {
      const last = tuple[tuple.length - 1];
      if (last === '' || last === 0) tuple.pop();
      else break;
    }
    return tuple;
  });
}

function unpackLegsSlotV3(raw: unknown): TransitLeg[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const legs: TransitLeg[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry)) continue;
    const mIdx = Number(entry[0] ?? 1);
    const mode: TransitMode = MODE_LIST[mIdx] ?? 'transit';
    const dur = Math.max(1, Math.round(Number(entry[1] ?? 15) || 15));
    const fromName = entry[2] !== undefined ? String(entry[2]) : '';
    const toName = entry[3] !== undefined ? String(entry[3]) : '';
    const distRaw = entry[4] !== undefined ? Number(entry[4]) : 0;
    const note = entry[5] !== undefined ? String(entry[5]).trim() : '';

    const leg: TransitLeg = {
      id: generateLegId(),
      mode,
      fromName,
      toName,
      durationMinutes: dur,
      ...(Number.isFinite(distRaw) && distRaw > 0
        ? { distanceMeters: Math.round(distRaw) }
        : {}),
      ...(note ? { note } : {}),
    };
    legs.push(leg);
  }
  return legs.length > 0 ? legs : undefined;
}

function packLiteNoteSummary(place: PlaceItem): string {
  const cards = getPlaceNoteCards(place);
  const full =
    cards.length > 0
      ? serializeNoteCardsToLegacyNotes(cards)
      : place.notes || '';
  const collapsed = full
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' · ');
  // Keep very short tips (<= 18 chars) as plain notes text; auto-drop long notes so lite links & QR stay compact
  if (!collapsed || collapsed.length > 18) return '';
  return collapsed;
}

function packNoteSlotV3(
  place: PlaceItem,
  lite: boolean,
  omitNotesInLite = false
): string | CardTupleV3[] {
  if (lite) {
    return omitNotesInLite ? '' : packLiteNoteSummary(place);
  }
  const cards = getPlaceNoteCards(place);
  if (cards.length === 0) return '';

  // Single plain untitled undone 'note' card -> pack as bare string (0 array overhead)
  if (
    cards.length === 1 &&
    cards[0].kind === 'note' &&
    !cards[0].title.trim() &&
    !cards[0].done
  ) {
    return cards[0].body;
  }

  return cards.map((card): CardTupleV3 => {
    const kIdx = Math.max(0, NOTE_CARD_KINDS.indexOf(card.kind));
    const meta = (kIdx & 0x7) | (card.done ? 8 : 0);
    const title = card.title.trim();

    let bodySlot: CardBodySlotV3 = card.body;
    if (
      card.kind === 'shopping' &&
      Array.isArray(card.items) &&
      card.items.length > 0
    ) {
      // Compact checklist tuple: unchecked -> string, checked -> [text, 1]
      const packedItems: ShoppingItemTupleV3[] = card.items.map((it) =>
        it.done ? [it.text, 1] : it.text
      );
      bodySlot = packedItems;
    }

    return title ? [meta, bodySlot, title] : [meta, bodySlot];
  });
}

function unpackNoteSlotV3(
  rawSlot: unknown,
  placeId: string
): { notes: string; noteCards: NoteCard[] } {
  if (Array.isArray(rawSlot)) {
    const cards: NoteCard[] = [];
    for (const entry of rawSlot) {
      if (!Array.isArray(entry)) continue;
      const meta = Number(entry[0] ?? 0);
      const kind: NoteCardKind = NOTE_CARD_KINDS[meta & 0x7] ?? 'note';
      const done = (meta & 8) === 8;
      const title =
        entry[2] !== undefined && entry[2] !== null ? String(entry[2]) : '';

      if (kind === 'shopping' && Array.isArray(entry[1])) {
        const items = entry[1]
          .map((rawIt) => {
            if (typeof rawIt === 'string') {
              return { id: generateShoppingItemId(), text: rawIt, done: false };
            }
            if (Array.isArray(rawIt) && rawIt[0] !== undefined) {
              return {
                id: generateShoppingItemId(),
                text: String(rawIt[0]),
                done: Number(rawIt[1]) === 1,
              };
            }
            return null;
          })
          .filter(
            (x): x is { id: string; text: string; done: boolean } =>
              x !== null && x.text.trim().length > 0
          );
        cards.push(
          normalizeSingleNoteCard({
            id: generateNoteCardId(),
            title,
            body: '',
            kind: 'shopping',
            done,
            items,
          })
        );
      } else {
        const body =
          entry[1] !== undefined && entry[1] !== null ? String(entry[1]) : '';
        cards.push(
          normalizeSingleNoteCard({
            id: generateNoteCardId(),
            title,
            body,
            kind,
            done,
          })
        );
      }
    }
    return {
      noteCards: cards,
      notes: serializeNoteCardsToLegacyNotes(cards),
    };
  }

  const rawText = typeof rawSlot === 'string' ? rawSlot : '';
  const migrated = normalizePlaceNoteFields({
    id: placeId,
    notes: rawText,
    noteCards: undefined,
  });
  return {
    notes: migrated.notes,
    noteCards: migrated.noteCards,
  };
}

type DayTupleV3 =
  | [string, PlaceTupleV3[]]
  | [string, PlaceTupleV3[], string];

interface CompactTripV3 {
  t: string; // title
  s: number | string; // startDate YYYYMMDD int (or string fallback)
  b?: number; // baseCurrencyIdx (omit if 0 = CNY)
  r?: Record<string, number>; // non-default exchangeRates
  d: DayTupleV3[]; // days
  w?: PlaceTupleV3[]; // wishlist (omitted when empty or lite)
}

function packDateV3(iso: string): number | string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return Number(`${m[1]}${m[2]}${m[3]}`);
}

function unpackDateV3(val: number | string | undefined): string {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const s = String(Math.trunc(val));
    if (s.length === 8) {
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    }
  }
  if (typeof val === 'string' && val.trim()) return val.trim();
  return new Date().toISOString().slice(0, 10);
}

function packUrlV3(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) return trimmed.slice(8);
  if (trimmed.startsWith('http://')) return `^${trimmed.slice(7)}`;
  return trimmed;
}

function unpackUrlV3(packed: string | undefined): string {
  if (!packed) return '';
  if (packed.startsWith('^')) return `http://${packed.slice(1)}`;
  if (/^[a-z]+:\/\//i.test(packed)) return packed;
  return `https://${packed}`;
}

function packPlaceV3(
  p: PlaceItem,
  nextMain: PlaceItem | undefined,
  baseCurIdx: number,
  lite: boolean,
  coordState: { lastLat: number; lastLng: number; hasAnchor: boolean },
  omitNotesInLite = false,
  parentOneBasedIdx = 0
): PlaceTupleV3 {
  const latInt = Math.round(p.lat * 1e5);
  const lngInt = Math.round(p.lng * 1e5);

  const dLat = coordState.hasAnchor ? latInt - coordState.lastLat : latInt;
  const dLng = coordState.hasAnchor ? lngInt - coordState.lastLng : lngInt;
  coordState.lastLat = latInt;
  coordState.lastLng = lngInt;
  coordState.hasAnchor = true;

  const catIdx = Math.max(0, CAT_LIST.indexOf(p.category));
  const bookIdx = Math.max(0, BOOK_LIST.indexOf(p.bookingStatus));
  const planBBit = p.isPlanB ? 1 : 0;

  let modeCode = 0;
  let manualDur = 0;
  if (!p.isPlanB && nextMain && p.transitToNext) {
    const straight = haversineDistanceMeters(p.lat, p.lng, nextMain.lat, nextMain.lng);
    const autoMode = suggestTransitMode(straight);
    if (
      p.transitToNext.mode !== autoMode ||
      p.transitToNext.isManualOverride ||
      (p.transitToNext.legs && p.transitToNext.legs.length > 1)
    ) {
      const mIdx = MODE_LIST.indexOf(p.transitToNext.mode);
      if (mIdx >= 0) modeCode = mIdx + 1;
    }
    if (
      (p.transitToNext.isManualOverride ||
        (p.transitToNext.legs && p.transitToNext.legs.length > 1)) &&
      p.transitToNext.durationMinutes > 0
    ) {
      manualDur = Math.round(p.transitToNext.durationMinutes);
    }
  }

  let curCode = 0;
  if (p.cost > 0) {
    const curIdx = CUR_LIST.indexOf(p.currency);
    if (curIdx >= 0 && curIdx !== baseCurIdx) {
      curCode = curIdx + 1;
    }
  }

  const flags =
    (catIdx & 0x7) |
    ((bookIdx & 0x3) << 3) |
    ((planBBit & 0x1) << 5) |
    ((modeCode & 0x7) << 6) |
    ((curCode & 0x7) << 9);

  const localName =
    p.localName && p.localName.trim() && p.localName.trim() !== p.name.trim()
      ? p.localName.trim()
      : '';
  const staySlot =
    p.stayMinutes === 60 ? 0 : p.stayMinutes === 0 ? -1 : Math.round(p.stayMinutes);
  const costSlot = p.cost > 0 ? p.cost : 0;
  const legsSlot = packLegsSlotV3(p, nextMain, lite);
  const parentSlot = !lite && parentOneBasedIdx > 0 ? parentOneBasedIdx : 0;

  const tuple: PlaceTupleV3 = [
    p.name,
    dLat,
    dLng,
    flags,
    localName,
    staySlot,
    costSlot,
    manualDur,
    packNoteSlotV3(p, lite, omitNotesInLite),
    lite ? '' : p.openingHoursNote?.trim() || '',
    lite ? '' : p.externalUrl?.trim() ? packUrlV3(p.externalUrl) : '',
    legsSlot,
    parentSlot,
  ];

  // Trim trailing empty strings, empty arrays, and zero defaults so lite & sparse places stay tiny
  while (tuple.length > 3) {
    const last = tuple[tuple.length - 1];
    if (
      last === '' ||
      last === 0 ||
      (Array.isArray(last) && last.length === 0)
    ) {
      tuple.pop();
    } else {
      break;
    }
  }

  return tuple;
}

function unpackPlaceV3(
  tuple: PlaceTupleV3,
  baseCurrency: CurrencyCode,
  coordState: { lastLat: number; lastLng: number; hasAnchor: boolean }
): { item: PlaceItem; parentOneBasedIdx: number } {
  const name = String(tuple[0] || '未命名地点');
  const rawLat = Number(tuple[1] ?? 0);
  const rawLng = Number(tuple[2] ?? 0);

  const latInt = coordState.hasAnchor ? coordState.lastLat + rawLat : rawLat;
  const lngInt = coordState.hasAnchor ? coordState.lastLng + rawLng : rawLng;
  coordState.lastLat = latInt;
  coordState.lastLng = lngInt;
  coordState.hasAnchor = true;

  const flags = Number(tuple[3] ?? 0);
  const catIdx = flags & 0x7;
  const bookIdx = (flags >> 3) & 0x3;
  const isPlanB = ((flags >> 5) & 0x1) === 1;
  const modeCode = (flags >> 6) & 0x7;
  const curCode = (flags >> 9) & 0x7;

  const currency =
    curCode >= 1 && CUR_LIST[curCode - 1] ? CUR_LIST[curCode - 1] : baseCurrency;

  const placeId = generateId('place');
  const localName = tuple[4] ? String(tuple[4]) : '';
  const stayRaw = Number(tuple[5] ?? 0);
  const costRaw = Number(tuple[6] ?? 0);
  const manualDurRaw = Number(tuple[7] ?? 0);
  const { notes, noteCards } = unpackNoteSlotV3(tuple[8], placeId);
  const openingHoursNote = tuple[9] ? String(tuple[9]) : '';
  const externalUrl = tuple[10] ? unpackUrlV3(String(tuple[10])) : '';
  const unpackedLegs = unpackLegsSlotV3(tuple[11]);
  const parentOneBasedIdx =
    tuple[12] !== undefined && Number.isFinite(Number(tuple[12]))
      ? Math.max(0, Math.trunc(Number(tuple[12])))
      : 0;

  const item: PlaceItem = {
    id: placeId,
    name,
    localName,
    lat: latInt / 1e5,
    lng: lngInt / 1e5,
    category: CAT_LIST[catIdx] ?? 'attraction',
    stayMinutes:
      stayRaw === -1 ? 0 : Number.isFinite(stayRaw) && stayRaw > 0 ? stayRaw : 60,
    openingHoursNote,
    bookingStatus: BOOK_LIST[bookIdx] ?? 'none',
    cost: Number.isFinite(costRaw) && costRaw > 0 ? costRaw : 0,
    currency,
    notes,
    noteCards,
    externalUrl,
    isPlanB,
  };

  if (!isPlanB && unpackedLegs && unpackedLegs.length > 0) {
    const totalDur = unpackedLegs.reduce((s, l) => s + l.durationMinutes, 0);
    const totalDist = unpackedLegs.reduce(
      (s, l) => s + (l.distanceMeters ?? 0),
      0
    );
    item.transitToNext = {
      mode:
        unpackedLegs.length === 1
          ? unpackedLegs[0].mode
          : pickPrimaryModeFromLegs(unpackedLegs),
      durationMinutes: Math.max(1, totalDur),
      distanceMeters: totalDist,
      isManualOverride: true,
      legs: unpackedLegs,
    };
  } else if (!isPlanB && modeCode >= 1 && MODE_LIST[modeCode - 1]) {
    const manualDur =
      Number.isFinite(manualDurRaw) && manualDurRaw > 0
        ? Math.round(manualDurRaw)
        : 0;
    item.transitToNext = {
      mode: MODE_LIST[modeCode - 1],
      durationMinutes: manualDur > 0 ? manualDur : 15,
      distanceMeters: 0,
      isManualOverride: manualDur > 0,
    };
  }

  return { item, parentOneBasedIdx };
}

// =============================================================================
// Legacy v2 & v1 Packers / Unpackers
// =============================================================================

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

function buildV2Payload(trip: Trip, lite: boolean): TripTupleV2 {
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

  return payloadObj;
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

  const item: PlaceItem = normalizePlaceNoteFields({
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
  });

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

  const item: PlaceItem = normalizePlaceNoteFields({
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
  });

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

// =============================================================================
// Base64url + CJK-2B Compact String Coding + deflate-raw Compression Primitives
// =============================================================================

/**
 * Lossless compact byte codec for JSON strings containing CJK/Japanese text:
 * - ASCII 0x00..0x7F         -> 1 byte  (preserves JSON syntax & digits compactly)
 * - CJK U+4E00..U+9FFF       -> 2 bytes (0x80..0xD1 + low byte; saves 33% vs UTF-8's 3 bytes)
 * - Kana/CJK Punct U+3000..33FF -> 2 bytes (0xD2..0xD5 + low byte)
 * - Fullwidth U+FF00..U+FFEF -> 2 bytes (0xD6 + low byte)
 * - Any other UTF-16 unit    -> 3 bytes (0xFF + hi + lo; lossless for Emoji/Hangul/Latin-Ext)
 * Prefixed with 0x01 so the decoder seamlessly accepts both standard UTF-8 JSON ('{' / '[') and CJK-2B.
 */
function encodeCompactCjkJson(jsonStr: string): Uint8Array {
  const out: number[] = [0x01];
  for (let i = 0; i < jsonStr.length; i++) {
    const cp = jsonStr.charCodeAt(i);
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp >= 0x4e00 && cp <= 0x9fff) {
      const off = cp - 0x4e00;
      out.push(0x80 + (off >> 8), off & 0xff);
    } else if (cp >= 0x3000 && cp <= 0x33ff) {
      const off = cp - 0x3000;
      out.push(0xd2 + (off >> 8), off & 0xff);
    } else if (cp >= 0xff00 && cp <= 0xffef) {
      out.push(0xd6, cp - 0xff00);
    } else {
      out.push(0xff, cp >> 8, cp & 0xff);
    }
  }
  return new Uint8Array(out);
}

function decodeCompactCjkJson(bytes: Uint8Array): string {
  if (bytes.length === 0 || bytes[0] !== 0x01) {
    return new TextDecoder().decode(bytes);
  }
  const codes: number[] = [];
  let i = 1;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 0x80) {
      codes.push(b);
    } else if (b <= 0xd1 && i < bytes.length) {
      codes.push(0x4e00 + (((b - 0x80) << 8) | bytes[i++]));
    } else if (b <= 0xd5 && i < bytes.length) {
      codes.push(0x3000 + (((b - 0xd2) << 8) | bytes[i++]));
    } else if (b === 0xd6 && i < bytes.length) {
      codes.push(0xff00 + bytes[i++]);
    } else if (b === 0xff && i + 1 < bytes.length) {
      const hi = bytes[i++];
      const lo = bytes[i++];
      codes.push((hi << 8) | lo);
    } else {
      throw new Error('分享链接 (v3) 编码损坏');
    }
  }
  let result = '';
  const chunkSize = 0x8000;
  for (let off = 0; off < codes.length; off += chunkSize) {
    result += String.fromCharCode(...codes.slice(off, off + chunkSize));
  }
  return result;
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

// =============================================================================
// Public Encode / Decode API
// =============================================================================

/**
 * Encode a Trip into a v3 compressed share token (`d3.<base64url>`).
 * Automatically falls back to legacy v2 (`u2.<base64url>`) without throwing if
 * CompressionStream is unavailable on older browsers.
 */
export async function encodeTripToShareToken(
  trip: Trip,
  options: { lite?: boolean; forceV2?: boolean; omitNotesInLite?: boolean } = {}
): Promise<string> {
  const lite = Boolean(options.lite);
  const omitNotesInLite = Boolean(options.omitNotesInLite);

  // Explicit v2 mode (for testing or fallback)
  if (options.forceV2) {
    const v2Bytes = new TextEncoder().encode(JSON.stringify(buildV2Payload(trip, lite)));
    const comp = await compressDeflateRaw(v2Bytes);
    if (comp && comp.length < v2Bytes.length) {
      return `d2.${bytesToBase64Url(comp)}`;
    }
    return `u2.${bytesToBase64Url(v2Bytes)}`;
  }

  const baseCurIdx = Math.max(0, CUR_LIST.indexOf(trip.baseCurrency));
  const defaultRates = createDefaultExchangeRates(trip.baseCurrency);

  const customRates: Record<string, number> = {};
  for (const c of CUR_LIST) {
    if (c !== trip.baseCurrency && trip.exchangeRates[c] !== defaultRates[c]) {
      customRates[c] = trip.exchangeRates[c];
    }
  }

  const coordState = { lastLat: 0, lastLng: 0, hasAnchor: false };

  const daysTuple: DayTupleV3[] = trip.days.map((day, idx) => {
    const hierarchy = buildDayHierarchy(day.items);
    const indexById = new Map<string, number>();
    day.items.forEach((item, i) => indexById.set(item.id, i));

    const packedPlaces = day.items.map((p) => {
      const nextTarget = hierarchy.nextTargetById.get(p.id)?.target;
      const parentOneBasedIdx =
        !lite && p.parentId && indexById.has(p.parentId)
          ? indexById.get(p.parentId)! + 1
          : 0;
      return packPlaceV3(
        p,
        nextTarget,
        baseCurIdx,
        lite,
        coordState,
        omitNotesInLite,
        parentOneBasedIdx
      );
    });

    const defaultTitle = `第 ${idx + 1} 天行程`;
    const titleStr = day.title.trim() === defaultTitle ? '' : day.title.trim();
    const isCustomColor = day.color !== DAY_COLORS[idx % DAY_COLORS.length];

    if (isCustomColor) {
      return [titleStr, packedPlaces, day.color];
    }
    return [titleStr, packedPlaces];
  });

  const v3Obj: CompactTripV3 = {
    t: trip.title,
    s: packDateV3(trip.startDate),
    ...(baseCurIdx > 0 ? { b: baseCurIdx } : {}),
    ...(Object.keys(customRates).length > 0 ? { r: customRates } : {}),
    d: daysTuple,
  };

  if (!lite && trip.wishlist.length > 0) {
    v3Obj.w = trip.wishlist.map((p) =>
      packPlaceV3(p, undefined, baseCurIdx, false, coordState)
    );
  }

  const jsonStr = JSON.stringify(v3Obj);
  const utf8Bytes = new TextEncoder().encode(jsonStr);
  const cjkBytes = encodeCompactCjkJson(jsonStr);

  const [compUtf8, compCjk] = await Promise.all([
    compressDeflateRaw(utf8Bytes),
    compressDeflateRaw(cjkBytes),
  ]);

  const bestCompressed =
    compUtf8 && compCjk
      ? compCjk.length < compUtf8.length
        ? compCjk
        : compUtf8
      : compCjk || compUtf8;

  if (bestCompressed) {
    return `d3.${bytesToBase64Url(bestCompressed)}`;
  }

  // Fallback for legacy browsers without CompressionStream: encode as uncompressed v2 (`u2.`)
  const fallbackBytes = new TextEncoder().encode(
    JSON.stringify(buildV2Payload(trip, lite))
  );
  return `u2.${bytesToBase64Url(fallbackBytes)}`;
}

/**
 * Build full shareable URL with `#share=<token>`.
 */
export async function buildShareUrl(
  trip: Trip,
  options: { lite?: boolean; forceV2?: boolean; omitNotesInLite?: boolean } = {}
): Promise<{
  url: string;
  token: string;
}> {
  const token = await encodeTripToShareToken(trip, options);
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://fanunsabieh-arch.github.io/triparc/';
  return {
    url: `${base}#share=${token}`,
    token,
  };
}

function finalizeDayItems(rawItems: PlaceItem[]): PlaceItem[] {
  const hierarchy = buildDayHierarchy(rawItems);
  for (const item of rawItems) {
    const nextInfo = hierarchy.nextTargetById.get(item.id);
    if (nextInfo && item.transitToNext) {
      item.transitToNext.routeTargetId = nextInfo.target.id;
    }
  }
  return syncDayTransits(rawItems);
}

/**
 * Extract `#share=<token>` from a URL hash, pasted full link, or chat message, and decode back to Trip.
 * Dispatches cleanly across v3 (`d3.`), v2 (`d2.`/`u2.`), and legacy v1 (`d1.`/`u1.`).
 */
export async function decodeTripFromShareInput(
  hashOrUrl: string
): Promise<Trip | null> {
  const match = hashOrUrl.match(/#?share=((?:d1|u1|d2|u2|d3)\.[A-Za-z0-9_-]+)/);
  if (!match?.[1]) return null;

  const token = match[1];
  const prefix = token.slice(0, 3);
  const payload = token.slice(3);

  const rawBytes = base64UrlToBytes(payload);
  const isCompressed = prefix === 'd1.' || prefix === 'd2.' || prefix === 'd3.';
  const jsonBytes = isCompressed
    ? await decompressDeflateRaw(rawBytes)
    : rawBytes;
  const text =
    prefix === 'd3.'
      ? decodeCompactCjkJson(jsonBytes)
      : new TextDecoder().decode(jsonBytes);
  const parsed = JSON.parse(text) as CompactTripV3 | TripTupleV2 | CompactTripV1;

  const now = Date.now();

  // ---- Dispatch v3 (`d3.`) ----
  if (prefix === 'd3.') {
    const v3 = parsed as CompactTripV3;
    if (!v3 || !Array.isArray(v3.d)) {
      throw new Error('分享链接 (v3) 数据格式无效');
    }

    const baseCurrency =
      v3.b !== undefined && CUR_LIST[v3.b] ? CUR_LIST[v3.b] : 'CNY';
    const exchangeRates = createDefaultExchangeRates(baseCurrency);
    if (v3.r && typeof v3.r === 'object') {
      for (const c of CUR_LIST) {
        const val = Number(v3.r[c]);
        if (c !== baseCurrency && Number.isFinite(val) && val > 0) {
          exchangeRates[c] = val;
        }
      }
    }

    const coordState = { lastLat: 0, lastLng: 0, hasAnchor: false };

    const days = v3.d.map(([dayTitle, rawItems, customColor], idx) => {
      const unpacked = (rawItems || []).map((t) =>
        unpackPlaceV3(t, baseCurrency, coordState)
      );
      const items = unpacked.map((u) => u.item);
      unpacked.forEach((u, i) => {
        if (u.parentOneBasedIdx > 0) {
          const parentItem = items[u.parentOneBasedIdx - 1];
          if (parentItem && parentItem.id !== items[i].id && !items[i].isPlanB) {
            items[i].parentId = parentItem.id;
          }
        }
      });
      return {
        id: generateId('day'),
        dayIndex: idx + 1,
        title: dayTitle || `第 ${idx + 1} 天行程`,
        color: customColor || DAY_COLORS[idx % DAY_COLORS.length],
        items: finalizeDayItems(items),
      };
    });

    const wishlist = (v3.w || []).map((t) => ({
      ...unpackPlaceV3(t, baseCurrency, coordState).item,
      isPlanB: false,
    }));

    return {
      id: generateTripUuid(),
      title: v3.t || '好友分享的行程',
      startDate: unpackDateV3(v3.s),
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
      createdAt: now,
      updatedAt: now,
    };
  }

  // ---- Dispatch v2 (`d2.` / `u2.`) ----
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
      id: generateTripUuid(),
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
      createdAt: now,
      updatedAt: now,
    };
  }

  // ---- Dispatch legacy v1 (`d1.` / `u1.`) ----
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
    id: generateTripUuid(),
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
    createdAt: now,
    updatedAt: now,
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
    const hierarchy = buildDayHierarchy(day.items);
    const nonPlanB = day.items.filter((i) => !i.isPlanB);
    const stay = nonPlanB.reduce((s, p) => s + (p.stayMinutes || 0), 0);
    const transit = nonPlanB.reduce(
      (s, p) =>
        hierarchy.nextTargetById.has(p.id)
          ? s + (p.transitToNext?.durationMinutes ?? 0)
          : s,
      0
    );

    lines.push(`${dot} Day ${day.dayIndex} · ${day.title}`);
    lines.push(`   ⏱️ 总计 ${formatDuration(stay + transit)}`);

    hierarchy.topLevelMain.forEach((p) => {
      const seq = hierarchy.seqLabelById.get(p.id) || '';
      const cat = CATEGORY_META[p.category].label;
      lines.push(
        `   ${seq}. ${p.name} [${cat}] (${formatDuration(p.stayMinutes)})`
      );
      const kids = hierarchy.childrenByParent.get(p.id) ?? [];
      kids.forEach((kid) => {
        const kidSeq = hierarchy.seqLabelById.get(kid.id) || '';
        const kidCat = CATEGORY_META[kid.category].label;
        lines.push(
          `      └ ${kidSeq} ${kid.name} [${kidCat}] (${formatDuration(kid.stayMinutes)})`
        );
      });

      const nextInfo = hierarchy.nextTargetById.get(p.id);
      if (nextInfo && p.transitToNext) {
        const legs = getTransitLegs(p.transitToNext, p, nextInfo.target);
        if (legs.length > 1) {
          const chain = legs
            .map((l) => TRANSIT_MODE_META[l.mode].shortLabel)
            .join('→');
          lines.push(
            `      ↓ ${legs.length}段 (${chain}) · 共${formatDuration(p.transitToNext.durationMinutes)}`
          );
        } else {
          lines.push(
            `      ↓ ${TRANSIT_MODE_META[p.transitToNext.mode].shortLabel} ${formatDistance(
              p.transitToNext.distanceMeters
            )} · ${p.transitToNext.durationMinutes}分钟`
          );
        }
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
