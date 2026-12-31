import { NoteCard, NoteCardKind, PlaceItem } from '../types/trip';

export const NOTE_CARD_KINDS: NoteCardKind[] = [
  'note',
  'shopping',
  'tip',
  'transport',
];

export function generateNoteCardId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `nc-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `nc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isValidNoteCardKind(value: unknown): value is NoteCardKind {
  return (
    value === 'note' ||
    value === 'shopping' ||
    value === 'tip' ||
    value === 'transport'
  );
}

export function createNoteCard(
  input: Partial<Omit<NoteCard, 'id'>> & { id?: string } = {}
): NoteCard {
  return {
    id:
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim()
        : generateNoteCardId(),
    title: typeof input.title === 'string' ? input.title : '',
    body: typeof input.body === 'string' ? input.body : '',
    kind: isValidNoteCardKind(input.kind) ? input.kind : 'note',
    done: Boolean(input.done),
  };
}

/**
 * Normalize an array of raw unknown note card entries into strict `NoteCard[]`.
 */
export function sanitizeNoteCardsArray(raw: unknown): NoteCard[] {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set<string>();
  const result: NoteCard[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    let id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : generateNoteCardId();
    if (usedIds.has(id)) {
      id = generateNoteCardId();
    }
    usedIds.add(id);

    result.push({
      id,
      title: typeof obj.title === 'string' ? obj.title : '',
      body: typeof obj.body === 'string' ? obj.body : '',
      kind: isValidNoteCardKind(obj.kind) ? obj.kind : 'note',
      done: Boolean(obj.done),
    });
  }

  return result;
}

/**
 * Serialize `noteCards` back into the legacy `notes` compatibility string.
 * Joins each card's `body` (falling back to `title` only if `body` is blank) with `\n\n`.
 * For a single migrated card `{ title: '', body: originalNotes }`, returns `originalNotes` verbatim.
 */
export function serializeNoteCardsToLegacyNotes(cards: NoteCard[]): string {
  if (!cards || cards.length === 0) return '';
  const parts: string[] = [];
  for (const card of cards) {
    if (card.body && card.body.trim().length > 0) {
      parts.push(card.body);
    } else if (card.title && card.title.trim().length > 0) {
      parts.push(card.title.trim());
    }
  }
  return parts.join('\n\n');
}

/**
 * Idempotent migration & normalization of `notes` <-> `noteCards` on any place-like object:
 * - If `noteCards` is already an array: sanitize each card and write back compatibility `notes`.
 * - If `noteCards` is missing and `notes` is non-empty: migrate into 1 `kind: 'note'` card
 *   with `title: ''`, `body: rawNotes` (0 characters lost), and deterministic id `nc-mig-<placeId>`.
 * - If both are empty: returns `noteCards: []`, `notes: ''`.
 */
export function normalizePlaceNoteFields<
  T extends { id?: string; notes?: unknown; noteCards?: unknown },
>(place: T): Omit<T, 'notes' | 'noteCards'> & { notes: string; noteCards: NoteCard[] } {
  const rawNotes = typeof place.notes === 'string' ? place.notes : '';

  if (Array.isArray(place.noteCards)) {
    const cards = sanitizeNoteCardsArray(place.noteCards);
    return {
      ...place,
      noteCards: cards,
      notes: serializeNoteCardsToLegacyNotes(cards),
    };
  }

  if (rawNotes.trim().length > 0) {
    const stablePrefix =
      typeof place.id === 'string' && place.id.trim()
        ? place.id.trim().slice(0, 24)
        : 'legacy';
    const migratedCard: NoteCard = {
      id: `nc-mig-${stablePrefix}`,
      title: '',
      body: rawNotes,
      kind: 'note',
      done: false,
    };
    return {
      ...place,
      noteCards: [migratedCard],
      notes: rawNotes,
    };
  }

  return {
    ...place,
    noteCards: [],
    notes: '',
  };
}

/**
 * Read normalized noteCards from a PlaceItem without mutating it.
 */
export function getPlaceNoteCards(place: Pick<PlaceItem, 'id' | 'notes' | 'noteCards'>): NoteCard[] {
  if (Array.isArray(place.noteCards)) {
    return place.noteCards;
  }
  if (place.notes && place.notes.trim().length > 0) {
    return [
      {
        id: `nc-mig-${place.id.slice(0, 24)}`,
        title: '',
        body: place.notes,
        kind: 'note',
        done: false,
      },
    ];
  }
  return [];
}

/**
 * Extract collapsed summary info for timeline/wishlist cards:
 * - First card's first non-empty line of `body` (fallback to `title`), never sprawling paragraphs.
 * - Total card count and shopping card done/total stats.
 */
export function getPlaceNoteSummary(place: Pick<PlaceItem, 'id' | 'notes' | 'noteCards'>): {
  cards: NoteCard[];
  firstCard: NoteCard | null;
  firstLine: string;
  totalCards: number;
  shoppingTotal: number;
  shoppingDone: number;
} {
  const cards = getPlaceNoteCards(place);
  if (cards.length === 0) {
    return {
      cards,
      firstCard: null,
      firstLine: '',
      totalCards: 0,
      shoppingTotal: 0,
      shoppingDone: 0,
    };
  }

  const firstCard = cards[0];
  const bodyFirstLine =
    firstCard.body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  const titleTrimmed = firstCard.title.trim();

  // Prefer first card's body first line (per spec); if title is present and body also exists, show title + snippet or body first line cleanly
  const firstLine = bodyFirstLine || titleTrimmed || '（空备注卡）';

  let shoppingTotal = 0;
  let shoppingDone = 0;
  for (const c of cards) {
    if (c.kind === 'shopping') {
      shoppingTotal += 1;
      if (c.done) shoppingDone += 1;
    }
  }

  return {
    cards,
    firstCard,
    firstLine,
    totalCards: cards.length,
    shoppingTotal,
    shoppingDone,
  };
}
