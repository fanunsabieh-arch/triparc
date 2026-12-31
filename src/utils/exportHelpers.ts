import {
  BOOKING_STATUS_META,
  BookingStatus,
  CATEGORY_META,
  CURRENCY_META,
  CurrencyCode,
  DAY_COLORS,
  NOTE_CARD_KIND_META,
  PlaceCategory,
  PlaceItem,
  TRANSIT_MODE_META,
  Trip,
  createDefaultExchangeRates,
} from '../types/trip';
import {
  buildDayHierarchy,
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
  syncDayTransits,
} from './geo';
import { getTransitLegs } from './transitLegs';
import { getGoogleMapsPlaceUrl } from './externalMaps';
import { getPlaceNoteCards, normalizePlaceNoteFields } from './noteCards';
import {
  generateId,
  generateTripUuid,
  isValidUuid,
  normalizeTripRecord,
} from '../store/useTripStore';

export function serializeTripToJson(trip: Trip): string {
  const normalized = normalizeTripRecord(trip);
  return JSON.stringify(
    {
      schema: 'triparc/v1',
      exportedAt: new Date().toISOString(),
      trip: normalized,
    },
    null,
    2
  );
}

const VALID_CURRENCIES: CurrencyCode[] = ['CNY', 'JPY', 'KRW', 'USD', 'EUR'];
const VALID_CATEGORIES: PlaceCategory[] = [
  'attraction',
  'food',
  'hotel',
  'shopping',
  'transport',
  'other',
];

function sanitizePlace(raw: unknown): PlaceItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const currency = VALID_CURRENCIES.includes(r.currency as CurrencyCode)
    ? (r.currency as CurrencyCode)
    : 'CNY';
  const category = VALID_CATEGORIES.includes(r.category as PlaceCategory)
    ? (r.category as PlaceCategory)
    : 'other';
  const bookingStatus: BookingStatus =
    r.bookingStatus === 'todo' || r.bookingStatus === 'booked'
      ? r.bookingStatus
      : 'none';

  return normalizePlaceNoteFields({
    id: typeof r.id === 'string' && r.id ? r.id : generateId('place'),
    parentId:
      typeof r.parentId === 'string' && r.parentId.trim()
        ? r.parentId.trim()
        : undefined,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名地点',
    localName: typeof r.localName === 'string' ? r.localName : '',
    lat,
    lng,
    category,
    stayMinutes:
      Number.isFinite(Number(r.stayMinutes)) && Number(r.stayMinutes) >= 0
        ? Math.round(Number(r.stayMinutes))
        : 60,
    openingHoursNote:
      typeof r.openingHoursNote === 'string' ? r.openingHoursNote : '',
    bookingStatus,
    cost:
      Number.isFinite(Number(r.cost)) && Number(r.cost) >= 0
        ? Number(r.cost)
        : 0,
    currency,
    notes: typeof r.notes === 'string' ? r.notes : '',
    noteCards: r.noteCards,
    externalUrl: typeof r.externalUrl === 'string' ? r.externalUrl : '',
    isPlanB: Boolean(r.isPlanB),
    transitToNext:
      r.transitToNext && typeof r.transitToNext === 'object'
        ? (r.transitToNext as PlaceItem['transitToNext'])
        : undefined,
  });
}

export function parseImportedTripJson(
  rawText: string
): { ok: true; trip: Trip } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const candidate = (
      parsed && typeof parsed === 'object' && 'trip' in parsed
        ? parsed.trip
        : parsed
    ) as Record<string, unknown> | null;

    if (!candidate || typeof candidate !== 'object') {
      return { ok: false, error: 'JSON 根对象格式不正确，未找到行程数据。' };
    }

    if (!Array.isArray(candidate.days)) {
      return { ok: false, error: '缺少有效的 days 数组，请确认是拾途导出的 JSON。' };
    }

    const baseCurrency = VALID_CURRENCIES.includes(
      candidate.baseCurrency as CurrencyCode
    )
      ? (candidate.baseCurrency as CurrencyCode)
      : 'CNY';

    const defaultRates = createDefaultExchangeRates(baseCurrency);
    const rawRates =
      candidate.exchangeRates && typeof candidate.exchangeRates === 'object'
        ? (candidate.exchangeRates as Record<string, unknown>)
        : {};
    const exchangeRates = { ...defaultRates };
    for (const c of VALID_CURRENCIES) {
      const val = Number(rawRates[c]);
      if (Number.isFinite(val) && val > 0) {
        exchangeRates[c] = val;
      }
    }
    exchangeRates[baseCurrency] = 1;

    const days = candidate.days.map((rawDay, idx) => {
      const d = (rawDay && typeof rawDay === 'object'
        ? rawDay
        : {}) as Record<string, unknown>;
      const rawItems = Array.isArray(d.items) ? d.items : [];
      const items = syncDayTransits(
        rawItems
          .map((item) => sanitizePlace(item))
          .filter((item): item is PlaceItem => item !== null)
      );
      return {
        id: typeof d.id === 'string' && d.id ? d.id : generateId('day'),
        dayIndex: idx + 1,
        title:
          typeof d.title === 'string' && d.title.trim()
            ? d.title.trim()
            : `第 ${idx + 1} 天行程`,
        color:
          typeof d.color === 'string' && d.color
            ? d.color
            : DAY_COLORS[idx % DAY_COLORS.length],
        items,
      };
    });

    const wishlistRaw = Array.isArray(candidate.wishlist)
      ? candidate.wishlist
      : [];
    const wishlist = wishlistRaw
      .map((item) => sanitizePlace(item))
      .filter((item): item is PlaceItem => item !== null)
      .map((item) => {
        const { parentId: _p, ...rest } = item;
        return { ...rest, isPlanB: false };
      });

    const trip: Trip = {
      id:
        typeof candidate.id === 'string' && isValidUuid(candidate.id)
          ? candidate.id
          : generateTripUuid(),
      title:
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim()
          : '导入的旅行行程',
      startDate:
        typeof candidate.startDate === 'string' && candidate.startDate
          ? candidate.startDate
          : new Date().toISOString().slice(0, 10),
      baseCurrency,
      exchangeRates,
      days,
      wishlist,
    };

    return { ok: true, trip };
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${(err as Error).message}`,
    };
  }
}

export function generateTripMarkdown(trip: Trip): string {
  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;
  const lines: string[] = [];

  let grandBudget = 0;
  let totalMainStops = 0;
  trip.days.forEach((d) => {
    d.items.forEach((item) => {
      if (!item.isPlanB) {
        totalMainStops += 1;
        grandBudget += convertToBaseCurrency(
          item.cost,
          item.currency,
          trip.exchangeRates
        );
      }
    });
  });

  lines.push(`# ${trip.title}`);
  lines.push('');
  lines.push(
    `- **出发日期**：${trip.startDate}（共 ${trip.days.length} 天 · ${totalMainStops} 个主行程站点）`
  );
  lines.push(
    `- **预计总预算**：${baseSymbol}${Math.round(grandBudget).toLocaleString()} ${trip.baseCurrency}`
  );
  lines.push('');

  trip.days.forEach((day) => {
    const hierarchy = buildDayHierarchy(day.items);
    const nonPlanB = day.items.filter((i) => !i.isPlanB);
    const planBItems = hierarchy.planBItems;

    const stayTotal = nonPlanB.reduce((s, p) => s + (p.stayMinutes || 0), 0);
    const transitTotal = nonPlanB.reduce(
      (s, p) =>
        hierarchy.nextTargetById.has(p.id)
          ? s + (p.transitToNext?.durationMinutes ?? 0)
          : s,
      0
    );
    const dayBudget = nonPlanB.reduce(
      (s, p) =>
        s + convertToBaseCurrency(p.cost, p.currency, trip.exchangeRates),
      0
    );

    lines.push(`## Day ${day.dayIndex} · ${day.title}`);
    lines.push(
      `> 总耗时：**${formatDuration(stayTotal + transitTotal)}**（游玩 ${formatDuration(
        stayTotal
      )} + 通勤 ${formatDuration(transitTotal)}）｜ 当日预算：**${baseSymbol}${Math.round(
        dayBudget
      ).toLocaleString()} ${trip.baseCurrency}**${
        stayTotal + transitTotal > 600 ? ' ｜ ⚠️ 行程超过 10 小时' : ''
      }`
    );
    lines.push('');

    if (nonPlanB.length === 0) {
      lines.push('_当日暂未安排主行程站点。_');
      lines.push('');
    } else {
      const renderPlaceBlock = (place: PlaceItem, isChild: boolean) => {
        const seqLabel = hierarchy.seqLabelById.get(place.id) || '';
        const cat = CATEGORY_META[place.category].label;
        const booking =
          place.bookingStatus !== 'none'
            ? ` · [${BOOKING_STATUS_META[place.bookingStatus].label}]`
            : '';
        const costStr =
          place.cost > 0
            ? ` · ${CURRENCY_META[place.currency].symbol}${place.cost.toLocaleString()} ${place.currency}`
            : '';

        lines.push(
          `${isChild ? '####' : '###'} ${seqLabel}. ${place.name}（${cat}）${booking}`
        );
        if (place.localName) {
          lines.push(`- **当地原名**：\`${place.localName}\``);
        }
        lines.push(
          `- **停留**：${formatDuration(place.stayMinutes)}${costStr} · [Google Maps](${getGoogleMapsPlaceUrl(
            place.lat,
            place.lng
          )})`
        );
        if (place.openingHoursNote) {
          lines.push(`- **营业时间**：${place.openingHoursNote}`);
        }
        const placeCards = getPlaceNoteCards(place);
        if (placeCards.length > 0) {
          if (
            placeCards.length === 1 &&
            placeCards[0].kind === 'note' &&
            !placeCards[0].title.trim()
          ) {
            lines.push(`- **备注**：${placeCards[0].body}`);
          } else {
            lines.push(`- **备注卡片**（${placeCards.length} 张）：`);
            placeCards.forEach((card) => {
              const kindLabel = NOTE_CARD_KIND_META[card.kind].shortLabel;
              const titlePart = card.title.trim()
                ? `**${card.title.trim()}**`
                : '';
              if (
                card.kind === 'shopping' &&
                Array.isArray(card.items) &&
                card.items.length > 0
              ) {
                lines.push(
                  `  - [${kindLabel}]${titlePart ? ` ${titlePart}` : ''}${
                    card.done ? '（已买完）' : ''
                  }`
                );
                card.items.forEach((it) => {
                  lines.push(`    - [${it.done ? 'x' : ' '}] ${it.text}`);
                });
              } else {
                const checkMark =
                  card.kind === 'shopping' ? (card.done ? '[x] ' : '[ ] ') : '';
                const bodyPart = card.body.trim().replace(/\r?\n/g, ' / ');
                lines.push(
                  `  - ${checkMark}[${kindLabel}] ${
                    titlePart ? `${titlePart}：` : ''
                  }${bodyPart}`
                );
              }
            });
          }
        } else if (place.notes) {
          lines.push(`- **备注**：${place.notes}`);
        }
        if (place.externalUrl) {
          lines.push(`- **攻略/订票**：${place.externalUrl}`);
        }
      };

      const renderTransitBlock = (place: PlaceItem) => {
        const nextInfo = hierarchy.nextTargetById.get(place.id);
        if (!nextInfo || !place.transitToNext) return;
        const t = place.transitToNext;
        const legs = getTransitLegs(t, place, nextInfo.target);
        lines.push('');
        if (legs.length > 1) {
          lines.push(
            `> ↓ **联程交通（${legs.length}段 · 共 ${formatDuration(t.durationMinutes)}）**：`
          );
          legs.forEach((leg, i) => {
            lines.push(
              `> ${i + 1}. **${TRANSIT_MODE_META[leg.mode].shortLabel}** ${leg.fromName} → ${leg.toName}（${formatDuration(leg.durationMinutes)}${leg.note ? ` · ${leg.note}` : ''}）`
            );
          });
        } else {
          lines.push(
            `> ↓ **${TRANSIT_MODE_META[t.mode].label}** · 约 ${formatDistance(
              t.distanceMeters
            )} · 预计 **${t.durationMinutes} 分钟**${
              t.isManualOverride ? '（手动指定）' : ''
            }`
          );
        }
      };

      hierarchy.topLevelMain.forEach((place) => {
        renderPlaceBlock(place, false);
        const kids = hierarchy.childrenByParent.get(place.id) ?? [];
        if (kids.length > 0) {
          lines.push('');
          kids.forEach((kid) => {
            renderPlaceBlock(kid, true);
            renderTransitBlock(kid);
            lines.push('');
          });
        }
        renderTransitBlock(place);
        lines.push('');
      });
    }

    if (planBItems.length > 0) {
      lines.push(`#### 备选替补位（Plan B）`);
      planBItems.forEach((p) => {
        lines.push(
          `- **${p.name}**${p.localName ? `（${p.localName}）` : ''} — 停留 ${formatDuration(
            p.stayMinutes
          )}${p.notes ? ` · ${p.notes}` : ''}`
        );
      });
      lines.push('');
    }
  });

  if (trip.wishlist.length > 0) {
    lines.push('---');
    lines.push('## 待选池 Wishlist');
    lines.push('');
    trip.wishlist.forEach((p) => {
      lines.push(
        `- **${p.name}**（${CATEGORY_META[p.category].label}）${
          p.localName ? ` · \`${p.localName}\`` : ''
        }${p.notes ? ` — ${p.notes}` : ''}`
      );
    });
    lines.push('');
  }

  return lines.join('\n');
}

export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
