export type CurrencyCode = 'CNY' | 'JPY' | 'KRW' | 'USD' | 'EUR';

export type PlaceCategory =
  | 'attraction'
  | 'food'
  | 'hotel'
  | 'shopping'
  | 'transport'
  | 'other';

export type BookingStatus = 'none' | 'todo' | 'booked';

export type NoteCardKind = 'note' | 'shopping' | 'tip' | 'transport';

export interface ShoppingChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteCard {
  id: string;
  title: string;
  body: string;
  kind: NoteCardKind;
  done: boolean;
  /** Line-by-line interactive checklist items for `kind === 'shopping'` cards */
  items?: ShoppingChecklistItem[];
}

export type TransitMode =
  | 'walk'
  | 'transit'
  | 'train'
  | 'taxi'
  | 'drive'
  | 'bike'
  | 'flight';

export type MapStyleId = 'liberty' | 'positron';

export type LayoutMode = 'vertical' | 'horizontal';

export interface RouteGeoJson {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface TransitLeg {
  id: string;
  mode: TransitMode;
  fromName: string;
  toName: string;
  durationMinutes: number;
  distanceMeters?: number;
  note?: string;
  fromLat?: number;
  fromLng?: number;
  toLat?: number;
  toLng?: number;
}

export interface TransitInfo {
  mode: TransitMode;
  durationMinutes: number;
  distanceMeters: number;
  isManualOverride: boolean;
  routeGeoJson?: RouteGeoJson;
  /** Target PlaceItem ID that routeGeoJson was fetched for, used to invalidate stale routes on reorder */
  routeTargetId?: string;
  /** Multi-segment transit legs (auto-migrated to a single leg for legacy data) */
  legs?: TransitLeg[];
}

export interface PlaceItem {
  id: string;
  /** Optional parent PlaceItem ID in the same DayPlan for 1-level nested sub-places */
  parentId?: string | null;
  name: string;
  localName: string;
  lat: number;
  lng: number;
  category: PlaceCategory;
  stayMinutes: number;
  openingHoursNote: string;
  bookingStatus: BookingStatus;
  cost: number;
  currency: CurrencyCode;
  /** Compatibility plain-text summary auto-synced from noteCards bodies */
  notes: string;
  /** Structured note cards (note / shopping / tip / transport) */
  noteCards?: NoteCard[];
  externalUrl: string;
  isPlanB: boolean;
  transitToNext?: TransitInfo;
}

export interface DayPlan {
  id: string;
  dayIndex: number;
  title: string;
  color: string;
  items: PlaceItem[];
}

export interface Trip {
  id: string;
  title: string;
  startDate: string;
  baseCurrency: CurrencyCode;
  /** Exchange rate: 1 unit of key currency equals X units of baseCurrency */
  exchangeRates: Record<CurrencyCode, number>;
  days: DayPlan[];
  wishlist: PlaceItem[];
  /** Local/cloud creation timestamp (epoch ms) */
  createdAt?: number;
  /** Last modified timestamp (epoch ms), used for login merge */
  updatedAt?: number;
  /** Cloud optimistic-lock version from Supabase `trips.version` */
  version?: number;
}

export const DAY_COLORS = [
  '#4F46E5', // Indigo
  '#E11D48', // Rose
  '#059669', // Emerald
  '#D97706', // Amber
  '#7C3AED', // Violet
  '#0891B2', // Cyan
  '#DB2777', // Pink
  '#2563EB', // Blue
] as const;

export const CURRENCY_META: Record<
  CurrencyCode,
  { symbol: string; label: string; defaultRateToCNY: number }
> = {
  CNY: { symbol: '¥', label: '人民币 CNY', defaultRateToCNY: 1 },
  JPY: { symbol: '円', label: '日元 JPY', defaultRateToCNY: 0.048 },
  KRW: { symbol: '₩', label: '韩元 KRW', defaultRateToCNY: 0.0052 },
  USD: { symbol: '$', label: '美元 USD', defaultRateToCNY: 7.25 },
  EUR: { symbol: '€', label: '欧元 EUR', defaultRateToCNY: 7.85 },
};

export const CATEGORY_META: Record<
  PlaceCategory,
  { label: string; color: string; bgClass: string; textClass: string }
> = {
  attraction: {
    label: '景点',
    color: '#4F46E5',
    bgClass: 'bg-indigo-50',
    textClass: 'text-indigo-700',
  },
  food: {
    label: '美食',
    color: '#EA580C',
    bgClass: 'bg-orange-50',
    textClass: 'text-orange-700',
  },
  hotel: {
    label: '住宿',
    color: '#0D9488',
    bgClass: 'bg-teal-50',
    textClass: 'text-teal-700',
  },
  shopping: {
    label: '购物',
    color: '#DB2777',
    bgClass: 'bg-pink-50',
    textClass: 'text-pink-700',
  },
  transport: {
    label: '交通',
    color: '#2563EB',
    bgClass: 'bg-blue-50',
    textClass: 'text-blue-700',
  },
  other: {
    label: '其他',
    color: '#64748B',
    bgClass: 'bg-slate-100',
    textClass: 'text-slate-700',
  },
};

export const TRANSIT_MODE_META: Record<
  TransitMode,
  {
    label: string;
    shortLabel: string;
    gmapsMode: string;
    naverMode: 'walk' | 'transit' | 'car' | 'bicycle';
    appleDirflg: string;
    geoapifyMode: string;
  }
> = {
  walk: {
    label: '步行',
    shortLabel: '步行',
    gmapsMode: 'walking',
    naverMode: 'walk',
    appleDirflg: 'w',
    geoapifyMode: 'walk',
  },
  transit: {
    label: '地铁公交',
    shortLabel: '地铁/公交',
    gmapsMode: 'transit',
    naverMode: 'transit',
    appleDirflg: 'r',
    geoapifyMode: 'transit',
  },
  train: {
    label: '铁路 / KTX / 高铁',
    shortLabel: '铁路/KTX',
    gmapsMode: 'transit',
    naverMode: 'transit',
    appleDirflg: 'r',
    geoapifyMode: 'transit',
  },
  taxi: {
    label: '打车',
    shortLabel: '打车',
    gmapsMode: 'driving',
    naverMode: 'car',
    appleDirflg: 'd',
    geoapifyMode: 'drive',
  },
  drive: {
    label: '驾车',
    shortLabel: '驾车',
    gmapsMode: 'driving',
    naverMode: 'car',
    appleDirflg: 'd',
    geoapifyMode: 'drive',
  },
  bike: {
    label: '骑行',
    shortLabel: '骑行',
    gmapsMode: 'bicycling',
    naverMode: 'bicycle',
    appleDirflg: 'w',
    geoapifyMode: 'bicycle',
  },
  flight: {
    label: '航班 / 城际',
    shortLabel: '航班',
    gmapsMode: 'transit',
    naverMode: 'transit',
    appleDirflg: 'r',
    geoapifyMode: 'drive',
  },
};

export const BOOKING_STATUS_META: Record<
  BookingStatus,
  { label: string; badgeClass: string }
> = {
  none: { label: '无需预约', badgeClass: 'bg-slate-100 text-slate-600' },
  todo: { label: '待预约', badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200' },
  booked: { label: '已预约', badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
};

export const NOTE_CARD_KIND_META: Record<
  NoteCardKind,
  {
    label: string;
    shortLabel: string;
    accentColor: string;
    stripeClass: string;
    surfaceClass: string;
    badgeClass: string;
    iconClass: string;
  }
> = {
  note: {
    label: '普通备注',
    shortLabel: '备注',
    accentColor: '#64748B',
    stripeClass: 'border-l-slate-400',
    surfaceClass: 'bg-slate-50/90 border-slate-200/80',
    badgeClass: 'bg-slate-200/70 text-slate-700',
    iconClass: 'text-slate-500',
  },
  shopping: {
    label: '购物清单',
    shortLabel: '购物',
    accentColor: '#DB2777',
    stripeClass: 'border-l-pink-500',
    surfaceClass: 'bg-pink-50/55 border-pink-200/70',
    badgeClass: 'bg-pink-100 text-pink-700',
    iconClass: 'text-pink-600',
  },
  tip: {
    label: '提醒',
    shortLabel: '提醒',
    accentColor: '#D97706',
    stripeClass: 'border-l-amber-500',
    surfaceClass: 'bg-amber-50/60 border-amber-200/75',
    badgeClass: 'bg-amber-100 text-amber-800',
    iconClass: 'text-amber-600',
  },
  transport: {
    label: '交通',
    shortLabel: '交通',
    accentColor: '#2563EB',
    stripeClass: 'border-l-blue-500',
    surfaceClass: 'bg-blue-50/55 border-blue-200/70',
    badgeClass: 'bg-blue-100 text-blue-700',
    iconClass: 'text-blue-600',
  },
};

export const MAP_STYLES: Record<MapStyleId, { label: string; url: string }> = {
  liberty: {
    label: 'Liberty 立体',
    url: 'https://tiles.openfreemap.org/styles/liberty',
  },
  positron: {
    label: 'Positron 极简',
    url: 'https://tiles.openfreemap.org/styles/positron',
  },
};

export function createDefaultExchangeRates(
  baseCurrency: CurrencyCode = 'CNY'
): Record<CurrencyCode, number> {
  const baseToCNY = CURRENCY_META[baseCurrency].defaultRateToCNY;
  const codes: CurrencyCode[] = ['CNY', 'JPY', 'KRW', 'USD', 'EUR'];
  const rates = {} as Record<CurrencyCode, number>;
  for (const code of codes) {
    if (code === baseCurrency) {
      rates[code] = 1;
    } else {
      const raw = CURRENCY_META[code].defaultRateToCNY / baseToCNY;
      rates[code] = Number(raw.toPrecision(4));
    }
  }
  return rates;
}
