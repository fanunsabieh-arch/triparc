import {
  BOOKING_STATUS_META,
  CATEGORY_META,
  CURRENCY_META,
  TRANSIT_MODE_META,
  Trip,
} from '../types/trip';
import {
  buildDayHierarchy,
  buildQuadraticBezierArc,
  convertToBaseCurrency,
  formatDistance,
  formatDuration,
} from './geo';
import { getTransitLegs } from './transitLegs';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '…';
}

/**
 * Pure client-side high-DPI (2x) PNG itinerary poster generator with a scaled
 * geographic route arc schematic (100% CORS-free & offline safe on Android/iOS).
 */
export async function generateTripPosterPng(trip: Trip): Promise<{
  dataUrl: string;
  blob: Blob;
}> {
  const W = 750;
  const PAD = 36;
  const CONTENT_W = W - PAD * 2;
  const FONT =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';

  // Collect all points for route schematic
  const allPoints: { lat: number; lng: number }[] = [];
  let totalMainStops = 0;
  let totalBudget = 0;

  trip.days.forEach((day) => {
    day.items.forEach((p) => {
      allPoints.push({ lat: p.lat, lng: p.lng });
      if (!p.isPlanB) {
        totalMainStops += 1;
        totalBudget += convertToBaseCurrency(
          p.cost,
          p.currency,
          trip.exchangeRates
        );
      }
    });
  });

  const hasMapCard = allPoints.length >= 2;
  const HERO_H = 190;
  const MAP_CARD_H = hasMapCard ? 260 : 0;

  // Estimate total height accurately
  let estimatedH = PAD + HERO_H + (hasMapCard ? 20 + MAP_CARD_H : 0) + 24;
  trip.days.forEach((day) => {
    const mainItems = day.items.filter((i) => !i.isPlanB);
    const planBItems = day.items.filter((i) => i.isPlanB);
    estimatedH += 74; // Day header block
    if (mainItems.length === 0) {
      estimatedH += 44;
    } else {
      mainItems.forEach((p, idx) => {
        estimatedH += p.localName ? 70 : 54;
        if (idx < mainItems.length - 1 && p.transitToNext) {
          estimatedH += 26;
        }
      });
    }
    if (planBItems.length > 0) {
      estimatedH += 34 + planBItems.length * 24;
    }
    estimatedH += 24; // card bottom padding & gap
  });
  estimatedH += 76; // footer

  const H = Math.max(640, estimatedH);
  const DPR = 2;

  const canvas = document.createElement('canvas');
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(DPR, DPR);

  // Page Background
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, W, H);

  let y = PAD;

  // 1. Hero Card
  const heroGrad = ctx.createLinearGradient(PAD, y, PAD + CONTENT_W, y + HERO_H);
  heroGrad.addColorStop(0, '#4338CA');
  heroGrad.addColorStop(0.55, '#4F46E5');
  heroGrad.addColorStop(1, '#7C3AED');
  drawRoundedRect(ctx, PAD, y, CONTENT_W, HERO_H, 24);
  ctx.fillStyle = heroGrad;
  ctx.fill();

  // Decorative orbital rings inside hero
  ctx.save();
  drawRoundedRect(ctx, PAD, y, CONTENT_W, HERO_H, 24);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(PAD + CONTENT_W - 60, y + 36, 110, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(PAD + CONTENT_W - 60, y + 36, 160, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Brand Eyebrow
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = `600 13px ${FONT}`;
  ctx.fillText('TRIPARC · 拾途旅行行程单', PAD + 28, y + 38);

  // Trip Title
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText(
    truncateText(ctx, trip.title, CONTENT_W - 56),
    PAD + 28,
    y + 88
  );

  // Summary Pills
  const baseSymbol = CURRENCY_META[trip.baseCurrency].symbol;
  const pills = [
    `📅 ${trip.startDate}`,
    `🗓 ${trip.days.length} 天 · ${totalMainStops} 站`,
    `💰 预算约 ${baseSymbol}${Math.round(totalBudget).toLocaleString()} ${trip.baseCurrency}`,
  ];
  let px = PAD + 28;
  const py = y + 126;
  ctx.font = `500 14px ${FONT}`;
  for (const pill of pills) {
    const tw = ctx.measureText(pill).width;
    const pw = tw + 24;
    drawRoundedRect(ctx, px, py, pw, 34, 17);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(pill, px + 12, py + 22);
    px += pw + 10;
  }

  y += HERO_H + 20;

  // 2. Geographic Route Arc Schematic Card
  if (hasMapCard) {
    drawRoundedRect(ctx, PAD, y, CONTENT_W, MAP_CARD_H, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Subtle map grid inside card
    ctx.save();
    drawRoundedRect(ctx, PAD, y, CONTENT_W, MAP_CARD_H, 20);
    ctx.clip();
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    for (let gx = PAD + 40; gx < PAD + CONTENT_W; gx += 48) {
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + MAP_CARD_H);
      ctx.stroke();
    }
    for (let gy = y + 36; gy < y + MAP_CARD_H; gy += 48) {
      ctx.beginPath();
      ctx.moveTo(PAD, gy);
      ctx.lineTo(PAD + CONTENT_W, gy);
      ctx.stroke();
    }

    // Card label
    ctx.fillStyle = '#64748B';
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText('行程轨迹弧线总览', PAD + 20, y + 26);

    // Project coordinates maintaining aspect ratio
    let minLat = Infinity,
      maxLat = -Infinity,
      minLng = Infinity,
      maxLng = -Infinity;
    for (const pt of allPoints) {
      minLat = Math.min(minLat, pt.lat);
      maxLat = Math.max(maxLat, pt.lat);
      minLng = Math.min(minLng, pt.lng);
      maxLng = Math.max(maxLng, pt.lng);
    }

    const avgLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
    const cosLat = Math.max(0.25, Math.cos(avgLatRad));
    const spanLng = Math.max(0.004, (maxLng - minLng) * cosLat);
    const spanLat = Math.max(0.004, maxLat - minLat);

    const innerLeft = PAD + 52;
    const innerTop = y + 48;
    const innerW = CONTENT_W - 104;
    const innerH = MAP_CARD_H - 86;

    const scale = Math.min(innerW / spanLng, innerH / spanLat);
    const drawW = spanLng * scale;
    const drawH = spanLat * scale;
    const offsetX = innerLeft + (innerW - drawW) / 2;
    const offsetY = innerTop + (innerH - drawH) / 2;

    const project = (lat: number, lng: number): [number, number] => [
      offsetX + (lng - minLng) * cosLat * scale,
      offsetY + (maxLat - lat) * scale,
    ];

    // Draw day curves
    trip.days.forEach((day) => {
      const mainItems = day.items.filter((i) => !i.isPlanB);
      for (let i = 0; i < mainItems.length - 1; i++) {
        const a = mainItems[i];
        const b = mainItems[i + 1];
        const arc = buildQuadraticBezierArc([a.lng, a.lat], [b.lng, b.lat], 28, 0.18);

        ctx.beginPath();
        arc.coordinates.forEach(([lng, lat], idx) => {
          const [cx, cy] = project(lat, lng);
          if (idx === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.strokeStyle = day.color;
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }
    });

    // Draw numbered pins
    trip.days.forEach((day) => {
      let seq = 0;
      day.items.forEach((p) => {
        const [cx, cy] = project(p.lat, p.lng);
        if (p.isPlanB) {
          ctx.beginPath();
          ctx.arc(cx, cy, 10, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.fill();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = day.color;
          ctx.lineWidth = 1.8;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = day.color;
          ctx.font = `700 10px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('B', cx, cy + 0.5);
        } else {
          seq += 1;
          ctx.beginPath();
          ctx.arc(cx, cy, 12, 0, Math.PI * 2);
          ctx.fillStyle = day.color;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 11px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(seq), cx, cy + 0.5);
        }
      });
    });

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Day color legend at bottom of schematic card
    let lx = PAD + 20;
    const ly = y + MAP_CARD_H - 14;
    ctx.font = `600 11px ${FONT}`;
    trip.days.forEach((day) => {
      ctx.beginPath();
      ctx.arc(lx + 4, ly - 4, 4, 0, Math.PI * 2);
      ctx.fillStyle = day.color;
      ctx.fill();
      ctx.fillStyle = '#475569';
      const label = `Day ${day.dayIndex}`;
      ctx.fillText(label, lx + 12, ly);
      lx += ctx.measureText(label).width + 26;
    });

    ctx.restore();
    y += MAP_CARD_H + 20;
  }

  // 3. Day Cards
  trip.days.forEach((day) => {
    const mainItems = day.items.filter((i) => !i.isPlanB);
    const planBItems = day.items.filter((i) => i.isPlanB);
    const stayTotal = mainItems.reduce((s, p) => s + (p.stayMinutes || 0), 0);
    const transitTotal = mainItems.reduce(
      (s, p, idx) =>
        idx < mainItems.length - 1
          ? s + (p.transitToNext?.durationMinutes ?? 0)
          : s,
      0
    );
    const dayBudget = mainItems.reduce(
      (s, p) =>
        s + convertToBaseCurrency(p.cost, p.currency, trip.exchangeRates),
      0
    );

    let cardH = 74;
    if (mainItems.length === 0) {
      cardH += 40;
    } else {
      mainItems.forEach((p, idx) => {
        cardH += p.localName ? 68 : 52;
        if (idx < mainItems.length - 1 && p.transitToNext) cardH += 26;
      });
    }
    if (planBItems.length > 0) {
      cardH += 32 + planBItems.length * 24;
    }
    cardH += 14;

    // Card Background
    drawRoundedRect(ctx, PAD, y, CONTENT_W, cardH, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Day Header Band
    let cy = y + 20;
    drawRoundedRect(ctx, PAD + 20, cy, 62, 26, 13);
    ctx.fillStyle = day.color;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(`Day ${day.dayIndex}`, PAD + 51, cy + 17);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#0F172A';
    ctx.font = `700 17px ${FONT}`;
    ctx.fillText(
      truncateText(ctx, day.title, CONTENT_W - 115),
      PAD + 92,
      cy + 18
    );

    cy += 36;
    ctx.fillStyle = '#64748B';
    ctx.font = `500 12px ${FONT}`;
    ctx.fillText(
      `总计 ${formatDuration(stayTotal + transitTotal)}（玩 ${formatDuration(
        stayTotal
      )} + 路 ${formatDuration(transitTotal)}）  ·  预算 ${baseSymbol}${Math.round(
        dayBudget
      ).toLocaleString()} ${trip.baseCurrency}`,
      PAD + 20,
      cy + 8
    );

    cy += 22;
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD + 20, cy);
    ctx.lineTo(PAD + CONTENT_W - 20, cy);
    ctx.stroke();
    cy += 14;

    if (mainItems.length === 0) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = `400 13px ${FONT}`;
      ctx.fillText('当日暂未安排主行程站点', PAD + 22, cy + 16);
    } else {
      mainItems.forEach((p, idx) => {
        const hierarchy = buildDayHierarchy(day.items);
        const seqLabel = hierarchy.seqLabelById.get(p.id) || String(idx + 1);
        const isChild = hierarchy.parentById.has(p.id);
        const indentX = isChild ? 20 : 0;

        // Sequence circle / pill
        if (isChild) {
          drawRoundedRect(ctx, PAD + 22 + indentX, cy + 4, 30, 20, 10);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = day.color;
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.fillStyle = day.color;
          ctx.font = `700 10.5px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seqLabel, PAD + 37 + indentX, cy + 14.5);
        } else {
          ctx.beginPath();
          ctx.arc(PAD + 33, cy + 14, 12, 0, Math.PI * 2);
          ctx.fillStyle = day.color;
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 12px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(seqLabel, PAD + 33, cy + 14.5);
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';

        // Place Name + Meta
        ctx.fillStyle = '#0F172A';
        ctx.font = `700 15px ${FONT}`;
        const nameText = truncateText(
          ctx,
          p.name,
          CONTENT_W - 220 - indentX
        );
        ctx.fillText(nameText, PAD + 56 + indentX, cy + 18);

        // Right-aligned Stay + Booking
        const metaRight = [
          formatDuration(p.stayMinutes),
          p.bookingStatus !== 'none'
            ? BOOKING_STATUS_META[p.bookingStatus].label
            : '',
          p.cost > 0
            ? `${CURRENCY_META[p.currency].symbol}${p.cost.toLocaleString()}`
            : '',
        ]
          .filter(Boolean)
          .join(' · ');

        ctx.fillStyle = '#475569';
        ctx.font = `500 12px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.fillText(metaRight, PAD + CONTENT_W - 20, cy + 17);
        ctx.textAlign = 'left';

        let rowAdvance = 34;
        if (p.localName) {
          ctx.fillStyle = '#64748B';
          ctx.font = `400 12px ${FONT}`;
          ctx.fillText(
            truncateText(
              ctx,
              `[${CATEGORY_META[p.category].label}] ${p.localName}`,
              CONTENT_W - 80 - indentX
            ),
            PAD + 56 + indentX,
            cy + 36
          );
          rowAdvance = 50;
        } else {
          ctx.fillStyle = '#94A3B8';
          ctx.font = `400 12px ${FONT}`;
          ctx.fillText(
            `[${CATEGORY_META[p.category].label}]`,
            PAD + 56 + indentX,
            cy + 34
          );
        }

        cy += rowAdvance + 16;

        // Transit connector to next stop
        const nextInfo = hierarchy.nextTargetById.get(p.id);
        if (nextInfo && p.transitToNext) {
          const legs = getTransitLegs(p.transitToNext, p, nextInfo.target);
          ctx.strokeStyle = `${day.color}55`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(PAD + 33 + indentX, cy - 16);
          ctx.lineTo(PAD + 33 + indentX, cy + 10);
          ctx.stroke();

          ctx.fillStyle = '#64748B';
          ctx.font = `500 11.5px ${FONT}`;
          const transitSummaryText =
            legs.length > 1
              ? `↓ ${legs.length}段 (${legs
                  .map((l) => TRANSIT_MODE_META[l.mode].shortLabel)
                  .join('→')}) · 共${formatDuration(p.transitToNext.durationMinutes)}`
              : `↓ ${TRANSIT_MODE_META[p.transitToNext.mode].label} · 约 ${formatDistance(
                  p.transitToNext.distanceMeters
                )} · ${p.transitToNext.durationMinutes} 分钟`;
          ctx.fillText(
            truncateText(ctx, transitSummaryText, CONTENT_W - 80 - indentX),
            PAD + 56 + indentX,
            cy + 2
          );
          cy += 26;
        }
      });
    }

    // Plan B list
    if (planBItems.length > 0) {
      cy += 4;
      ctx.fillStyle = '#64748B';
      ctx.font = `600 12px ${FONT}`;
      ctx.fillText('备选替补位（Plan B）：', PAD + 22, cy + 12);
      cy += 22;
      ctx.font = `400 12px ${FONT}`;
      planBItems.forEach((bp) => {
        ctx.fillText(
          truncateText(
            ctx,
            `• ${bp.name}${bp.localName ? ` (${bp.localName})` : ''}`,
            CONTENT_W - 44
          ),
          PAD + 26,
          cy + 12
        );
        cy += 24;
      });
    }

    y += cardH + 16;
  });

  // 4. Footer
  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    '由 拾途 · TripArc 纯前端本地生成 ｜ 打开分享链接查看交互矢量地图',
    W / 2,
    Math.min(H - 22, y + 26)
  );
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('生成海报 PNG 失败'));
    }, 'image/png');
  });

  return { dataUrl, blob };
}
