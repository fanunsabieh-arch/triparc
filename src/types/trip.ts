export type CurrencyCode = 'CNY' | 'JPY' | 'KRW' | 'USD' | 'EUR';

export type PlaceCategory =
  | 'attraction'
  | 'food'
  | 'hotel'
  | 'shopping'
  | 'transport'
  | 'other';

export type BookingStatus = 'none' | 'todo' | 'booked';

export type TransitMode = 'walk' | 'transit' | 'drive' | 'flight';

export type MapStyleId = 'liberty' | 'positron';

export type LayoutMode = 'vertical' | 'horizontal';

export interface RouteGeoJson {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface TransitInfo {
  mode: TransitMode;
  durationMinutes: number;
  distanceMeters: number;
  isManualOverride: boolean;
  routeGeoJson?: RouteGeoJson;
  /** Target PlaceItem ID that routeGeoJson was fetched for, used to invalidate stale routes on reorder */
  routeTargetId?: string;
}

export interface PlaceItem {
  id: string;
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
  notes: string;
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
  { label: string; shortLabel: string; gmapsMode: string; geoapifyMode: string }
> = {
  walk: {
    label: '步行',
    shortLabel: '步行',
    gmapsMode: 'walking',
    geoapifyMode: 'walk',
  },
  transit: {
    label: '地铁公交',
    shortLabel: '公交/地铁',
    gmapsMode: 'transit',
    geoapifyMode: 'transit',
  },
  drive: {
    label: '打车/驾车',
    shortLabel: '驾车',
    gmapsMode: 'driving',
    geoapifyMode: 'drive',
  },
  flight: {
    label: '航班/高铁',
    shortLabel: '航班/高铁',
    gmapsMode: 'transit',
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
