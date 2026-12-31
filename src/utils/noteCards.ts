import {
  NoteCard,
  NoteCardKind,
  PlaceItem,
  ShoppingChecklistItem,
} from '../types/trip';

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

export function generateShoppingItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `si-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `si-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isValidNoteCardKind(value: unknown): value is NoteCardKind {
  return (
    value === 'note' ||
    value === 'shopping' ||
    value === 'tip' ||
    value === 'transport'
  );
}

/**
 * Split multi-line body text into deterministic shopping checklist items.
 * Honors markdown-style `- [x] ` / `- [ ] ` prefixes if present; otherwise inherits `inheritDone`.
 */
export function parseBodyToShoppingItems(
  body: string,
  cardId: string,
  inheritDone = false
): ShoppingChecklistItem[] {
  if (!body || !body.trim()) return [];
  const rawLines = body.split(/\r?\n/);
  const items: ShoppingChecklistItem[] = [];
  const safePrefix = (cardId || 'shop').slice(0, 16);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let text = trimmed;
    let done = inheritDone;

    const checkedMatch = trimmed.match(/^(?:[-*•]\s*)?\[[xX]\]\s*(.+)$/);
    const uncheckedMatch = trimmed.match(/^(?:[-*•]\s*)?\[\s\]\s*(.+)$/);
    if (checkedMatch) {
      text = checkedMatch[1].trim();
      done = true;
    } else if (uncheckedMatch) {
      text = uncheckedMatch[1].trim();
      done = false;
    }

    if (!text) continue;
    items.push({
      id: `si-${safePrefix}-${items.length + 1}`,
      text,
      done,
    });
  }

  return items;
}

/**
 * Serialize shopping checklist items back into compatibility multi-line `body` text.
 */
export function serializeShoppingItemsToBody(
  items: ShoppingChecklistItem[]
): string {
  if (!items || items.length === 0) return '';
  return items
    .map((item) => item.text.trim())
    .filter((text) => text.length > 0)
    .join('\n');
}

/**
 * Sanitize raw unknown shopping checklist items array.
 */
export function sanitizeShoppingItems(raw: unknown): ShoppingChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set<string>();
  const out: ShoppingChecklistItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text : '';
    if (!text.trim()) continue;

    let id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : generateShoppingItemId();
    if (usedIds.has(id)) {
      id = generateShoppingItemId();
    }
    usedIds.add(id);

    out.push({
      id,
      text,
      done: Boolean(obj.done),
    });
  }

  return out;
}

/**
 * Normalize a single NoteCard (including shopping `items` <-> `body` & card-level `done`).
 */
export function normalizeSingleNoteCard(
  input: Partial<Omit<NoteCard, 'id' | 'items'>> & {
    id?: string;
    items?: unknown;
  }
): NoteCard {
  const id =
    typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : generateNoteCardId();
  const title = typeof input.title === 'string' ? input.title : '';
  const rawBody = typeof input.body === 'string' ? input.body : '';
  const kind: NoteCardKind = isValidNoteCardKind(input.kind)
    ? input.kind
    : 'note';
  const rawDone = Boolean(input.done);

  if (kind === 'shopping') {
    const items = Array.isArray(input.items)
      ? sanitizeShoppingItems(input.items)
      : parseBodyToShoppingItems(rawBody, id, rawDone);

    const syncedBody =
      items.length > 0 ? serializeShoppingItemsToBody(items) : rawBody;
    const syncedDone =
      items.length > 0 ? items.every((item) => item.done) : rawDone;

    return {
      id,
      title,
      body: syncedBody,
      kind: 'shopping',
      done: syncedDone,
      items,
    };
  }

  return {
    id,
    title,
    body: rawBody,
    kind,
    done: false,
  };
}

export function createNoteCard(
  input: Partial<Omit<NoteCard, 'id'>> & { id?: string } = {}
): NoteCard {
  return normalizeSingleNoteCard(input);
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

    result.push(
      normalizeSingleNoteCard({
        id,
        title: typeof obj.title === 'string' ? obj.title : '',
        body: typeof obj.body === 'string' ? obj.body : '',
        kind: isValidNoteCardKind(obj.kind) ? obj.kind : 'note',
        done: Boolean(obj.done),
        items: obj.items,
      })
    );
  }

  return result;
}

/**
 * Merge edited multi-line body text into a shopping card while preserving existing `done`
 * states for lines whose text still matches.
 */
export function mergeEditedBodyIntoShoppingItems(
  newBody: string,
  existingItems: ShoppingChecklistItem[] | undefined,
  cardId: string,
  fallbackDone = false
): ShoppingChecklistItem[] {
  const prevByText = new Map<string, ShoppingChecklistItem[]>();
  for (const item of existingItems ?? []) {
    const key = item.text.trim();
    const list = prevByText.get(key) ?? [];
    list.push(item);
    prevByText.set(key, list);
  }

  const parsed = parseBodyToShoppingItems(newBody, cardId, fallbackDone);
  return parsed.map((candidate) => {
    const key = candidate.text.trim();
    const pool = prevByText.get(key);
    if (pool && pool.length > 0) {
      const matched = pool.shift()!;
      return {
        id: matched.id,
        text: candidate.text,
        done: matched.done,
      };
    }
    return {
      id: generateShoppingItemId(),
      text: candidate.text,
      done: candidate.done,
    };
  });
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
    const effectiveBody =
      card.kind === 'shopping' && Array.isArray(card.items) && card.items.length > 0
        ? serializeShoppingItemsToBody(card.items)
        : card.body;
    if (effectiveBody && effectiveBody.trim().length > 0) {
      parts.push(effectiveBody);
    } else if (card.title && card.title.trim().length > 0) {
      parts.push(card.title.trim());
    }
  }
  return parts.join('\n\n');
}

/**
 * Idempotent migration & normalization of `notes` <-> `noteCards` on any place-like object:
 * - If `noteCards` is already an array: sanitize each card (including shopping `items`) and write back `notes`.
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
export function getPlaceNoteCards(
  place: Pick<PlaceItem, 'id' | 'notes' | 'noteCards'>
): NoteCard[] {
  if (Array.isArray(place.noteCards)) {
    return place.noteCards.map((c) =>
      c.kind === 'shopping' && !Array.isArray(c.items)
        ? normalizeSingleNoteCard(c)
        : c
    );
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
 * - First card's first non-empty line of `body` (or first checklist item / title)
 * - Total card count and shopping checklist progress (item-level when available, else card-level)
 */
export function getPlaceNoteSummary(
  place: Pick<PlaceItem, 'id' | 'notes' | 'noteCards'>
): {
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
  let firstLine = '';
  if (
    firstCard.kind === 'shopping' &&
    Array.isArray(firstCard.items) &&
    firstCard.items.length > 0
  ) {
    firstLine = firstCard.items[0].text.trim();
  } else {
    firstLine =
      firstCard.body
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? '';
  }

  const titleTrimmed = firstCard.title.trim();
  firstLine = firstLine || titleTrimmed || '（空备注卡）';

  let shoppingItemTotal = 0;
  let shoppingItemDone = 0;
  let shoppingCardTotal = 0;
  let shoppingCardDone = 0;

  for (const c of cards) {
    if (c.kind === 'shopping') {
      shoppingCardTotal += 1;
      if (c.done) shoppingCardDone += 1;
      if (Array.isArray(c.items) && c.items.length > 0) {
        shoppingItemTotal += c.items.length;
        shoppingItemDone += c.items.filter((i) => i.done).length;
      }
    }
  }

  return {
    cards,
    firstCard,
    firstLine,
    totalCards: cards.length,
    shoppingTotal: shoppingItemTotal > 0 ? shoppingItemTotal : shoppingCardTotal,
    shoppingDone: shoppingItemTotal > 0 ? shoppingItemDone : shoppingCardDone,
  };
}
