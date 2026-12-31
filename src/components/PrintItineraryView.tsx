import React from 'react';
import { useActiveTrip } from '../store/useTripStore';
import {
  BOOKING_STATUS_META,
  CATEGORY_META,
  CURRENCY_META,
  NOTE_CARD_KIND_META,
  TRANSIT_MODE_META,
} from '../types/trip';
import {
  buildDayHierarchy,
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
} from '../utils/geo';
import { getPlaceNoteCards } from '../utils/noteCards';
import { getTransitLegs } from '../utils/transitLegs';

export const PrintItineraryView: React.FC = () => {
  const trip = useActiveTrip();

  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;

  let grandBudget = 0;
  let totalMainStops = 0;
  trip.days.forEach((day) => {
    day.items.forEach((p) => {
      if (!p.isPlanB) {
        totalMainStops += 1;
        grandBudget += convertToBaseCurrency(
          p.cost,
          p.currency,
          trip.exchangeRates
        );
      }
    });
  });

  return (
    <div className="print-only p-6 text-slate-900 bg-white max-w-4xl mx-auto">
      {/* Header */}
      <div className="border-b-2 border-slate-900 pb-4 mb-6 flex items-end justify-between">
        <div>
          <div className="text-xs uppercase tracking-widest text-slate-500 font-semibold">
            拾途 · TRIPARC ITINERARY
          </div>
          <h1 className="text-2xl font-bold mt-1">{trip.title}</h1>
          <div className="text-xs text-slate-600 mt-1">
            出发日期：{trip.startDate} · 共 {trip.days.length} 天 ·{' '}
            {totalMainStops} 站主行程
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs text-slate-500">主行程预计总预算</div>
          <div className="text-lg font-bold tabular-nums">
            {baseSymbol}
            {Math.round(grandBudget).toLocaleString()} {trip.baseCurrency}
          </div>
        </div>
      </div>

      {/* Days */}
      <div className="space-y-6">
        {trip.days.map((day) => {
          const hierarchy = buildDayHierarchy(day.items);
          const mainItems = day.items.filter((i) => !i.isPlanB);
          const planBItems = hierarchy.planBItems;
          const stayTotal = mainItems.reduce(
            (s, p) => s + (p.stayMinutes || 0),
            0
          );
          const transitTotal = mainItems.reduce(
            (s, p) =>
              hierarchy.nextTargetById.has(p.id)
                ? s + (p.transitToNext?.durationMinutes ?? 0)
                : s,
            0
          );
          const dayBudget = mainItems.reduce(
            (s, p) =>
              s + convertToBaseCurrency(p.cost, p.currency, trip.exchangeRates),
            0
          );

          return (
            <section key={day.id} className="print-break-avoid">
              <div className="flex items-center justify-between border-b border-slate-300 pb-1.5 mb-3">
                <div className="flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 rounded text-xs font-bold text-white"
                    style={{ backgroundColor: day.color }}
                  >
                    Day {day.dayIndex}
                  </span>
                  <h2 className="text-base font-bold">{day.title}</h2>
                </div>
                <div className="text-xs text-slate-600 tabular-nums">
                  总耗时 {formatDuration(stayTotal + transitTotal)}（玩{' '}
                  {formatDuration(stayTotal)} + 路{' '}
                  {formatDuration(transitTotal)}）｜ 预算 {baseSymbol}
                  {Math.round(dayBudget).toLocaleString()}
                </div>
              </div>

              {mainItems.length === 0 ? (
                <p className="text-xs text-slate-400 italic">暂无安排</p>
              ) : (
                <div className="space-y-2">
                  {mainItems.map((place) => {
                    const seqLabel = hierarchy.seqLabelById.get(place.id) || '';
                    const isChild = hierarchy.parentById.has(place.id);
                    const nextInfo = hierarchy.nextTargetById.get(place.id);
                    const legs =
                      nextInfo && place.transitToNext
                        ? getTransitLegs(
                            place.transitToNext,
                            place,
                            nextInfo.target
                          )
                        : [];

                    return (
                    <div key={place.id} className={isChild ? 'ml-6' : ''}>
                      <div className="border border-slate-200 rounded-lg p-2.5 flex items-start gap-3">
                        <div
                          className={`h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                            isChild
                              ? 'min-w-[32px] px-1.5 bg-white'
                              : 'w-6 text-white'
                          }`}
                          style={
                            isChild
                              ? {
                                  border: `1.5px solid ${day.color}`,
                                  color: day.color,
                                }
                              : { backgroundColor: day.color }
                          }
                        >
                          {seqLabel}
                        </div>
                        <div className="flex-1 min-w-0 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-bold text-sm">
                              {place.name}{' '}
                              <span className="font-normal text-xs text-slate-500">
                                [{CATEGORY_META[place.category].label}]
                              </span>
                            </div>
                            <div className="text-slate-600 tabular-nums shrink-0">
                              停留 {formatDuration(place.stayMinutes)}
                              {place.bookingStatus !== 'none'
                                ? ` · ${BOOKING_STATUS_META[place.bookingStatus].label}`
                                : ''}
                              {place.cost > 0
                                ? ` · ${CURRENCY_META[place.currency].symbol}${place.cost.toLocaleString()} ${place.currency}`
                                : ''}
                            </div>
                          </div>
                          {place.localName && (
                            <div className="text-slate-600 mt-0.5">
                              当地原名：{place.localName}
                            </div>
                          )}
                          {place.openingHoursNote && (
                            <div className="text-slate-500 mt-0.5">
                              营业备注：{place.openingHoursNote}
                            </div>
                          )}
                          {(() => {
                            const cards = getPlaceNoteCards(place);
                            if (cards.length === 0) return null;
                            return (
                              <div className="mt-1 space-y-1">
                                {cards.map((card) => (
                                  <div
                                    key={card.id}
                                    className="pl-2 border-l-2 border-slate-300 text-slate-700"
                                  >
                                    <span className="font-semibold text-slate-600">
                                      [{NOTE_CARD_KIND_META[card.kind].shortLabel}
                                      {card.kind === 'shopping' && card.done
                                        ? ' · 已买'
                                        : ''}
                                      ]
                                    </span>{' '}
                                    {card.title.trim() && (
                                      <span className="font-bold mr-1">
                                        {card.title.trim()}
                                      </span>
                                    )}
                                    {card.kind === 'shopping' &&
                                    Array.isArray(card.items) &&
                                    card.items.length > 0 ? (
                                      <ul className="mt-0.5 space-y-0.5 pl-1">
                                        {card.items.map((it) => (
                                          <li
                                            key={it.id}
                                            className={
                                              it.done
                                                ? 'line-through text-slate-400'
                                                : ''
                                            }
                                          >
                                            {it.done ? '☑ ' : '☐ '}
                                            {it.text}
                                          </li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <span className="whitespace-pre-wrap break-words">
                                        {card.body}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      {nextInfo && place.transitToNext && (
                        <div className="pl-9 py-1 text-[11px] text-slate-500">
                          {legs.length > 1 ? (
                            <div className="space-y-0.5">
                              <div className="font-semibold text-slate-600">
                                ↓ 联程交通（{legs.length}段 · 共{' '}
                                {formatDuration(
                                  place.transitToNext.durationMinutes
                                )}
                                ）
                              </div>
                              {legs.map((leg, lIdx) => (
                                <div key={leg.id} className="pl-3">
                                  {lIdx + 1}.{' '}
                                  {TRANSIT_MODE_META[leg.mode].shortLabel}：
                                  {leg.fromName} → {leg.toName}（
                                  {formatDuration(leg.durationMinutes)}
                                  {leg.note ? ` · ${leg.note}` : ''}）
                                </div>
                              ))}
                            </div>
                          ) : (
                            <>
                              ↓{' '}
                              {TRANSIT_MODE_META[place.transitToNext.mode].label}{' '}
                              · 约{' '}
                              {formatDistance(
                                place.transitToNext.distanceMeters
                              )}{' '}
                              · {place.transitToNext.durationMinutes} 分钟
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                  })}
                </div>
              )}

              {planBItems.length > 0 && (
                <div className="mt-2.5 pl-3 border-l-2 border-dashed border-slate-300 text-xs text-slate-600">
                  <div className="font-semibold text-slate-700 mb-1">
                    当日备选替补位（Plan B）：
                  </div>
                  {planBItems.map((p) => (
                    <div key={p.id}>
                      • {p.name}
                      {p.localName ? `（${p.localName}）` : ''} — 停留{' '}
                      {formatDuration(p.stayMinutes)}
                      {p.notes ? ` · ${p.notes}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Wishlist */}
      {trip.wishlist.length > 0 && (
        <section className="mt-6 pt-4 border-t border-slate-300 print-break-avoid">
          <h3 className="text-sm font-bold mb-2">待选池（Wishlist）</h3>
          <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
            {trip.wishlist.map((p) => (
              <div key={p.id} className="border border-slate-200 rounded p-2">
                <div className="font-semibold text-slate-800">{p.name}</div>
                {p.localName && (
                  <div className="text-slate-500">{p.localName}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
