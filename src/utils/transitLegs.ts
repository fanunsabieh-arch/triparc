import { PlaceItem, TransitInfo, TransitLeg, TransitMode } from '../types/trip';

export const VALID_TRANSIT_MODES: TransitMode[] = [
  'walk',
  'transit',
  'train',
  'taxi',
  'drive',
  'bike',
  'flight',
];

export function isValidTransitMode(val: unknown): val is TransitMode {
  return (
    typeof val === 'string' &&
    (VALID_TRANSIT_MODES as string[]).includes(val)
  );
}

export function generateLegId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `leg-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `leg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createTransitLeg(
  input: Partial<TransitLeg> & { mode?: TransitMode } = {}
): TransitLeg {
  const leg: TransitLeg = {
    id:
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim()
        : generateLegId(),
    mode: isValidTransitMode(input.mode) ? input.mode : 'transit',
    fromName: typeof input.fromName === 'string' ? input.fromName : '',
    toName: typeof input.toName === 'string' ? input.toName : '',
    durationMinutes:
      Number.isFinite(Number(input.durationMinutes)) &&
      Number(input.durationMinutes) >= 0
        ? Math.max(1, Math.round(Number(input.durationMinutes)))
        : 15,
  };

  if (
    input.distanceMeters !== undefined &&
    Number.isFinite(Number(input.distanceMeters)) &&
    Number(input.distanceMeters) >= 0
  ) {
    leg.distanceMeters = Math.round(Number(input.distanceMeters));
  }
  if (typeof input.note === 'string' && input.note.trim()) {
    leg.note = input.note.trim();
  }
  if (
    typeof input.fromLat === 'number' &&
    Number.isFinite(input.fromLat) &&
    typeof input.fromLng === 'number' &&
    Number.isFinite(input.fromLng)
  ) {
    leg.fromLat = input.fromLat;
    leg.fromLng = input.fromLng;
  }
  if (
    typeof input.toLat === 'number' &&
    Number.isFinite(input.toLat) &&
    typeof input.toLng === 'number' &&
    Number.isFinite(input.toLng)
  ) {
    leg.toLat = input.toLat;
    leg.toLng = input.toLng;
  }

  return leg;
}

export function sanitizeTransitLegs(
  raw: unknown,
  fallbackFromName = '',
  fallbackToName = ''
): TransitLeg[] {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set<string>();
  const out: TransitLeg[] = [];

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    let id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : generateLegId();
    if (usedIds.has(id)) id = generateLegId();
    usedIds.add(id);

    const isFirst = out.length === 0;
    const isLast = i === raw.length - 1;
    const fromName =
      typeof obj.fromName === 'string' && obj.fromName.trim()
        ? obj.fromName.trim()
        : isFirst
          ? fallbackFromName
          : '';
    const toName =
      typeof obj.toName === 'string' && obj.toName.trim()
        ? obj.toName.trim()
        : isLast
          ? fallbackToName
          : '';

    out.push(
      createTransitLeg({
        id,
        mode: isValidTransitMode(obj.mode) ? obj.mode : 'transit',
        fromName,
        toName,
        durationMinutes: Number(obj.durationMinutes ?? 15),
        distanceMeters:
          obj.distanceMeters !== undefined
            ? Number(obj.distanceMeters)
            : undefined,
        note: typeof obj.note === 'string' ? obj.note : undefined,
        fromLat: typeof obj.fromLat === 'number' ? obj.fromLat : undefined,
        fromLng: typeof obj.fromLng === 'number' ? obj.fromLng : undefined,
        toLat: typeof obj.toLat === 'number' ? obj.toLat : undefined,
        toLng: typeof obj.toLng === 'number' ? obj.toLng : undefined,
      })
    );
  }

  return out;
}

/**
 * Pick the dominant (longest-duration) mode among multi-leg transit segments for legacy summary compatibility.
 */
export function pickPrimaryModeFromLegs(legs: TransitLeg[]): TransitMode {
  if (!legs.length) return 'transit';
  let best = legs[0];
  for (const leg of legs) {
    if (leg.durationMinutes > best.durationMinutes) {
      best = leg;
    }
  }
  return best.mode;
}

/**
 * Ensure a TransitInfo object always has normalized `legs` and synced top-level
 * compatibility fields (`mode`, `durationMinutes`, `distanceMeters`).
 * Idempotently migrates legacy no-`legs` transit info into a deterministic single leg.
 */
export function normalizeTransitInfo(
  transit: TransitInfo,
  from: Pick<PlaceItem, 'id' | 'name'>,
  to: Pick<PlaceItem, 'id' | 'name'>
): TransitInfo {
  const safeMode: TransitMode = isValidTransitMode(transit.mode)
    ? transit.mode
    : 'transit';
  const safeDist =
    Number.isFinite(transit.distanceMeters) && transit.distanceMeters >= 0
      ? Math.round(transit.distanceMeters)
      : 0;
  const safeDur =
    Number.isFinite(transit.durationMinutes) && transit.durationMinutes > 0
      ? Math.round(transit.durationMinutes)
      : 15;

  if (Array.isArray(transit.legs) && transit.legs.length > 0) {
    const cleanLegs = sanitizeTransitLegs(transit.legs, from.name, to.name);
    if (cleanLegs.length > 0) {
      const totalDur = cleanLegs.reduce(
        (sum, leg) => sum + (leg.durationMinutes || 0),
        0
      );
      const explicitDistSum = cleanLegs.reduce(
        (sum, leg) => sum + (leg.distanceMeters ?? 0),
        0
      );
      const hasAnyDist = cleanLegs.some(
        (leg) =>
          leg.distanceMeters !== undefined && leg.distanceMeters > 0
      );

      return {
        ...transit,
        mode:
          cleanLegs.length === 1
            ? cleanLegs[0].mode
            : pickPrimaryModeFromLegs(cleanLegs),
        durationMinutes: Math.max(1, totalDur),
        distanceMeters: hasAnyDist ? explicitDistSum : safeDist,
        isManualOverride:
          cleanLegs.length > 1 ? true : Boolean(transit.isManualOverride),
        routeTargetId: transit.routeTargetId || to.id,
        legs: cleanLegs,
      };
    }
  }

  // Legacy data without legs -> idempotently migrate into single leg preserving exact mode & duration
  const migratedLeg: TransitLeg = {
    id: `leg-mig-${from.id.slice(0, 10)}-${to.id.slice(0, 10)}`,
    mode: safeMode,
    fromName: from.name,
    toName: to.name,
    durationMinutes: safeDur,
    distanceMeters: safeDist,
  };

  return {
    ...transit,
    mode: safeMode,
    durationMinutes: safeDur,
    distanceMeters: safeDist,
    routeTargetId: transit.routeTargetId || to.id,
    legs: [migratedLeg],
  };
}

/**
 * Return normalized legs for display (falling back to single synthesized leg if missing).
 */
export function getTransitLegs(
  transit: TransitInfo | undefined,
  from: Pick<PlaceItem, 'id' | 'name'>,
  to: Pick<PlaceItem, 'id' | 'name'>
): TransitLeg[] {
  if (!transit) return [];
  const normalized = normalizeTransitInfo(transit, from, to);
  return normalized.legs ?? [];
}

/**
 * Check whether a TransitInfo has custom multi-leg or customized leg metadata worth preserving verbatim.
 */
export function hasCustomLegs(
  transit: TransitInfo | undefined,
  fromName: string,
  toName: string
): boolean {
  if (!transit?.legs || transit.legs.length === 0) return false;
  if (transit.legs.length > 1) return true;
  const single = transit.legs[0];
  return Boolean(
    (single.note && single.note.trim()) ||
      (single.fromName && single.fromName.trim() !== fromName.trim()) ||
      (single.toName && single.toName.trim() !== toName.trim())
  );
}
