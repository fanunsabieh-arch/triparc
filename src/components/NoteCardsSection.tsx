import React, { useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ShoppingCart,
  Bell,
  Route,
  StickyNote,
  Plus,
  Pencil,
  Trash2,
  GripVertical,
  Check,
  X,
  ArrowUp,
  ArrowDown,
  CheckCheck,
} from 'lucide-react';
import {
  NOTE_CARD_KIND_META,
  NoteCard,
  NoteCardKind,
  ShoppingChecklistItem,
} from '../types/trip';
import {
  NOTE_CARD_KINDS,
  createNoteCard,
  generateShoppingItemId,
  mergeEditedBodyIntoShoppingItems,
  normalizeSingleNoteCard,
} from '../utils/noteCards';

export const NoteCardKindIcon: React.FC<{
  kind: NoteCardKind;
  className?: string;
}> = ({ kind, className = 'w-3.5 h-3.5' }) => {
  switch (kind) {
    case 'shopping':
      return <ShoppingCart className={className} />;
    case 'tip':
      return <Bell className={className} />;
    case 'transport':
      return <Route className={className} />;
    case 'note':
    default:
      return <StickyNote className={className} />;
  }
};

// =============================================================================
// Interactive Line-by-Line Notebook Checklist inside a `shopping` NoteCard
// =============================================================================

interface ShoppingChecklistBodyProps {
  card: NoteCard;
  readOnly: boolean;
  onUpdateCard: (updated: NoteCard) => void;
}

const ShoppingChecklistBody: React.FC<ShoppingChecklistBodyProps> = ({
  card,
  readOnly,
  onUpdateCard,
}) => {
  const items: ShoppingChecklistItem[] = Array.isArray(card.items)
    ? card.items
    : [];

  const [newLineText, setNewLineText] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const commitItems = (nextItems: ShoppingChecklistItem[]) => {
    onUpdateCard(
      normalizeSingleNoteCard({
        ...card,
        kind: 'shopping',
        items: nextItems,
        done: nextItems.length > 0 ? nextItems.every((i) => i.done) : card.done,
      })
    );
  };

  const handleToggleItem = (itemId: string) => {
    if (readOnly) return;
    const nextItems = items.map((it) =>
      it.id === itemId ? { ...it, done: !it.done } : it
    );
    commitItems(nextItems);
  };

  const handleAddLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const trimmed = newLineText.trim();
    if (!trimmed) return;
    const nextItems: ShoppingChecklistItem[] = [
      ...items,
      { id: generateShoppingItemId(), text: trimmed, done: false },
    ];
    commitItems(nextItems);
    setNewLineText('');
  };

  const handleDeleteLine = (itemId: string) => {
    if (readOnly) return;
    if (editingItemId === itemId) setEditingItemId(null);
    commitItems(items.filter((it) => it.id !== itemId));
  };

  const startInlineEdit = (item: ShoppingChecklistItem) => {
    if (readOnly) return;
    setEditingItemId(item.id);
    setEditingText(item.text);
  };

  const saveInlineEdit = (itemId: string) => {
    const trimmed = editingText.trim();
    setEditingItemId(null);
    if (!trimmed) {
      commitItems(items.filter((it) => it.id !== itemId));
      return;
    }
    const existing = items.find((i) => i.id === itemId);
    if (!existing || existing.text === trimmed) return;
    commitItems(
      items.map((it) => (it.id === itemId ? { ...it, text: trimmed } : it))
    );
  };

  return (
    <div className="mt-2 space-y-1">
      {items.length === 0 ? (
        <div className="text-xs text-slate-400 italic py-1">
          清单为空，在下方直接添加要买的东西
        </div>
      ) : (
        <ul
          data-testid={`shopping-checklist-${card.id}`}
          className="divide-y divide-slate-100/90"
        >
          {items.map((item) => {
            const isEditingLine = editingItemId === item.id;
            return (
              <li
                key={item.id}
                data-shopping-item-id={item.id}
                className="flex items-start gap-2 py-1.5 group/line min-w-0"
              >
                {/* Tactile Checkbox with generous tap padding */}
                <button
                  type="button"
                  disabled={readOnly}
                  data-testid={`shopping-item-check-${item.id}`}
                  aria-label={item.done ? `取消勾选 ${item.text}` : `勾选 ${item.text}`}
                  aria-pressed={item.done}
                  onClick={() => handleToggleItem(item.id)}
                  className="p-1 -m-1 mt-0 shrink-0 cursor-pointer disabled:cursor-default focus:outline-none"
                >
                  <span
                    className={`w-5 h-5 rounded-md border-[1.5px] flex items-center justify-center transition ${
                      item.done
                        ? 'bg-emerald-600 border-emerald-600 text-white shadow-2xs'
                        : 'bg-white border-pink-300 hover:border-pink-500 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                </button>

                {/* Inline Editable Line Text */}
                <div className="flex-1 min-w-0 pt-0.5">
                  {isEditingLine ? (
                    <input
                      type="text"
                      autoFocus
                      data-testid={`shopping-item-edit-input-${item.id}`}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      onBlur={() => saveInlineEdit(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          saveInlineEdit(item.id);
                        } else if (e.key === 'Escape') {
                          setEditingItemId(null);
                        }
                      }}
                      className="w-full px-2 py-1 rounded-lg bg-white border border-indigo-400 text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  ) : (
                    <button
                      type="button"
                      disabled={readOnly}
                      data-testid={`shopping-item-text-${item.id}`}
                      onClick={() => startInlineEdit(item)}
                      title={readOnly ? undefined : '点击直接修改文字'}
                      className={`w-full text-left text-[13.5px] leading-snug whitespace-pre-wrap break-words transition ${
                        readOnly ? 'cursor-default' : 'cursor-text hover:text-indigo-700'
                      } ${
                        item.done
                          ? 'line-through text-slate-400'
                          : 'text-slate-800'
                      }`}
                    >
                      {item.text}
                    </button>
                  )}
                </div>

                {/* Delete Single Line */}
                {!readOnly && !isEditingLine && (
                  <button
                    type="button"
                    data-testid={`shopping-item-delete-${item.id}`}
                    aria-label={`删除 ${item.text}`}
                    title="删除此项"
                    onClick={() => handleDeleteLine(item.id)}
                    className="p-1.5 -mr-1 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Quick Inline Add Line Input */}
      {!readOnly && (
        <form
          onSubmit={handleAddLine}
          data-testid={`shopping-quick-add-form-${card.id}`}
          className="pt-2 flex items-center gap-1.5"
        >
          <input
            type="text"
            data-testid={`shopping-quick-add-input-${card.id}`}
            value={newLineText}
            onChange={(e) => setNewLineText(e.target.value)}
            placeholder="+ 添加一项清单，回车保存..."
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-pink-500/20 focus:border-pink-400"
          />
          <button
            type="submit"
            disabled={!newLineText.trim()}
            data-testid={`shopping-quick-add-btn-${card.id}`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-xs font-semibold shadow-2xs transition cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        </form>
      )}
    </div>
  );
};

// =============================================================================
// Full Interactive Note Cards Editor (used in PlaceDetailPage & fallback drawer)
// =============================================================================

interface CardFormState {
  kind: NoteCardKind;
  title: string;
  body: string;
  done: boolean;
}

interface CardFormPanelProps {
  initial: CardFormState;
  submitLabel: string;
  onSubmit: (values: CardFormState) => void;
  onCancel: () => void;
}

const CardFormPanel: React.FC<CardFormPanelProps> = ({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}) => {
  const [kind, setKind] = useState<NoteCardKind>(initial.kind);
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);

  const canSave = title.trim().length > 0 || body.trim().length > 0;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    onSubmit({
      kind,
      title: title.trim(),
      body,
      done: kind === 'shopping' ? initial.done : false,
    });
  };

  return (
    <form
      onSubmit={handleSave}
      data-testid="note-card-form"
      className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5"
    >
      {/* Kind Picker */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {NOTE_CARD_KINDS.map((k) => {
          const meta = NOTE_CARD_KIND_META[k];
          const active = kind === k;
          return (
            <button
              key={k}
              type="button"
              data-testid={`note-card-kind-${k}`}
              onClick={() => setKind(k)}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border text-xs font-medium transition cursor-pointer ${
                active
                  ? 'border-indigo-500 bg-white text-indigo-800 shadow-2xs ring-1 ring-indigo-500/20'
                  : 'border-slate-200 bg-white/80 text-slate-600 hover:bg-white'
              }`}
            >
              <NoteCardKindIcon
                kind={k}
                className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`}
              />
              <span>{meta.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Title Input */}
      <input
        type="text"
        data-testid="note-card-title-input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={
          kind === 'shopping'
            ? '标题（可选，如：Olive Young 弘大必买清单）'
            : kind === 'tip'
              ? '标题（可选，如：退税 / 预约提醒）'
              : kind === 'transport'
                ? '标题（可选，如：地铁出口与换乘）'
                : '标题（可选，如：拍照机位 / 必点菜）'
        }
        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
      />

      {/* Body Textarea */}
      <textarea
        rows={4}
        data-testid="note-card-body-input"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={
          kind === 'shopping'
            ? '每行一项，保存后自动生成逐行可勾选清单：\nTorriden 玻尿酸精华\nMediheal 棉片\nUNOVE 护发精油'
            : '写下详细备注，支持多行换行...'
        }
        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 resize-y"
      />

      {/* Actions */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {kind === 'shopping' ? (
          <span className="text-[11px] text-pink-700/80">
            每行会自动拆成独立可勾划清单项
          </span>
        ) : (
          <span className="text-[11px] text-slate-400">
            保存后自动同步云端与兼容摘要
          </span>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-xs font-medium transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            取消
          </button>
          <button
            type="submit"
            disabled={!canSave}
            data-testid="note-card-submit-btn"
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-2xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Check className="w-3.5 h-3.5" />
            {submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
};

interface SortableNoteCardItemProps {
  card: NoteCard;
  index: number;
  total: number;
  readOnly: boolean;
  isEditing: boolean;
  onStartEdit: () => void;
  onSaveEdit: (values: CardFormState) => void;
  onCancelEdit: () => void;
  onDelete: () => void;
  onUpdateCard: (updated: NoteCard) => void;
  onToggleWholeCardDone: () => void;
  onMoveByOffset: (delta: -1 | 1) => void;
}

const SortableNoteCardItem: React.FC<SortableNoteCardItemProps> = ({
  card,
  index,
  total,
  readOnly,
  isEditing,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  onUpdateCard,
  onToggleWholeCardDone,
  onMoveByOffset,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    disabled: readOnly || isEditing,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  if (isEditing) {
    return (
      <div ref={setNodeRef} style={style}>
        <CardFormPanel
          initial={{
            kind: card.kind,
            title: card.title,
            body: card.body,
            done: card.done,
          }}
          submitLabel="保存修改"
          onSubmit={onSaveEdit}
          onCancel={onCancelEdit}
        />
      </div>
    );
  }

  const meta = NOTE_CARD_KIND_META[card.kind];
  const isShopping = card.kind === 'shopping';
  const shopItems = isShopping && Array.isArray(card.items) ? card.items : [];
  const shopDoneCount = shopItems.filter((i) => i.done).length;
  const isCardDone =
    isShopping &&
    (shopItems.length > 0 ? shopDoneCount === shopItems.length : card.done);

  return (
    <article
      ref={setNodeRef}
      style={style}
      data-note-card-id={card.id}
      data-drawer-note-card-id={card.id}
      className={`rounded-2xl border border-l-[4px] bg-white shadow-2xs p-3.5 transition ${
        meta.stripeClass
      } ${
        isCardDone ? 'border-emerald-200/90 bg-emerald-50/20' : 'border-slate-200/90'
      } ${isDragging ? 'opacity-55 shadow-xl ring-2 ring-indigo-400' : ''}`}
    >
      {/* Card Header Row */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {!readOnly && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label="拖动排序备注卡片"
              title="按住拖动排序"
              className="p-1 -ml-1.5 rounded-lg text-slate-300 hover:text-slate-600 hover:bg-slate-100 cursor-grab active:cursor-grabbing touch-none shrink-0"
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}

          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold shrink-0 ${meta.badgeClass}`}
          >
            <NoteCardKindIcon kind={card.kind} className="w-3 h-3 shrink-0" />
            {meta.label}
          </span>

          {isShopping && shopItems.length > 0 && (
            <span
              data-testid={`shopping-progress-${card.id}`}
              className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg text-[11px] font-semibold tabular-nums shrink-0 ${
                isCardDone
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {isCardDone && <Check className="w-3 h-3" />}
              {shopDoneCount}/{shopItems.length}
              {isCardDone ? ' 已买完' : ''}
            </span>
          )}

          {isShopping && shopItems.length === 0 && isCardDone && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-700 text-[11px] font-semibold shrink-0">
              <Check className="w-3 h-3" />
              已买
            </span>
          )}
        </div>

        {/* Card Action Buttons */}
        {!readOnly && (
          <div className="flex items-center gap-0.5 shrink-0">
            {isShopping && (
              <button
                type="button"
                data-testid={`shopping-card-done-btn-${card.id}`}
                onClick={onToggleWholeCardDone}
                title={isCardDone ? '取消整卡完成' : '一键标记整卡已买完'}
                className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  isCardDone
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'text-slate-400 hover:text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {isCardDone ? '取消全选' : '全选'}
                </span>
              </button>
            )}

            {total > 1 && (
              <>
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => onMoveByOffset(-1)}
                  title="上移卡片"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-25 cursor-pointer disabled:cursor-default"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={index === total - 1}
                  onClick={() => onMoveByOffset(1)}
                  title="下移卡片"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-25 cursor-pointer disabled:cursor-default"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              data-testid={`edit-note-card-${card.id}`}
              onClick={onStartEdit}
              title="编辑卡片"
              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-testid={`delete-note-card-${card.id}`}
              onClick={onDelete}
              title="删除卡片"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Card Title */}
      {card.title.trim() && (
        <h4
          className={`mt-2 text-sm font-bold leading-snug break-words ${
            isCardDone ? 'line-through text-slate-400' : 'text-slate-900'
          }`}
        >
          {card.title.trim()}
        </h4>
      )}

      {/* Body: Live Line-by-Line Checklist for Shopping OR Spacious Multi-line Text for Others */}
      {isShopping ? (
        <ShoppingChecklistBody
          card={card}
          readOnly={readOnly}
          onUpdateCard={onUpdateCard}
        />
      ) : (
        card.body && (
          <p className="mt-2 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-slate-700">
            {card.body}
          </p>
        )
      )}
    </article>
  );
};

interface NoteCardsEditorProps {
  cards: NoteCard[];
  readOnly?: boolean;
  onChange: (nextCards: NoteCard[]) => void;
}

export const NoteCardsEditor: React.FC<NoteCardsEditorProps> = ({
  cards,
  readOnly = false,
  onChange,
}) => {
  const [addingKind, setAddingKind] = useState<NoteCardKind | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 140, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = cards.findIndex((c) => c.id === active.id);
    const newIndex = cards.findIndex((c) => c.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onChange(arrayMove(cards, oldIndex, newIndex));
  };

  const handleAddCard = (values: CardFormState) => {
    const next = createNoteCard({
      title: values.title,
      body: values.body,
      kind: values.kind,
      done: values.kind === 'shopping' ? values.done : false,
    });
    onChange([...cards, next]);
    setAddingKind(null);
  };

  const handleSaveCardEdit = (cardId: string, values: CardFormState) => {
    onChange(
      cards.map((c) => {
        if (c.id !== cardId) return c;
        if (values.kind === 'shopping') {
          const mergedItems = mergeEditedBodyIntoShoppingItems(
            values.body,
            c.items,
            c.id,
            values.done
          );
          return normalizeSingleNoteCard({
            id: c.id,
            kind: 'shopping',
            title: values.title,
            body: values.body,
            done: values.done,
            items: mergedItems,
          });
        }
        return normalizeSingleNoteCard({
          id: c.id,
          kind: values.kind,
          title: values.title,
          body: values.body,
          done: false,
        });
      })
    );
    setEditingCardId(null);
  };

  const handleDirectUpdateCard = (updated: NoteCard) => {
    onChange(cards.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleToggleWholeCardDone = (cardId: string) => {
    onChange(
      cards.map((c) => {
        if (c.id !== cardId || c.kind !== 'shopping') return c;
        const items = Array.isArray(c.items) ? c.items : [];
        if (items.length > 0) {
          const currentlyAllDone = items.every((i) => i.done);
          const nextDone = !currentlyAllDone;
          return normalizeSingleNoteCard({
            ...c,
            done: nextDone,
            items: items.map((i) => ({ ...i, done: nextDone })),
          });
        }
        return { ...c, done: !c.done };
      })
    );
  };

  const handleDeleteCard = (cardId: string) => {
    onChange(cards.filter((c) => c.id !== cardId));
    if (editingCardId === cardId) setEditingCardId(null);
  };

  const handleMoveByOffset = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    onChange(arrayMove(cards, index, target));
  };

  return (
    <div data-testid="note-cards-editor" className="space-y-3">
      {/* Section Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <StickyNote className="w-4 h-4 text-indigo-500" />
          <h3 className="text-sm font-bold text-slate-900">备注卡片</h3>
          <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 text-[11px] font-semibold tabular-nums">
            {cards.length} 张
          </span>
        </div>

        {!readOnly && (
          <button
            type="button"
            data-testid="add-note-card-btn"
            onClick={() => {
              setEditingCardId(null);
              setAddingKind(addingKind ? null : 'shopping');
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-2xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            新增卡片
          </button>
        )}
      </div>

      {/* Add Card Form */}
      {addingKind && !readOnly && (
        <CardFormPanel
          initial={{ kind: addingKind, title: '', body: '', done: false }}
          submitLabel="添加卡片"
          onSubmit={handleAddCard}
          onCancel={() => setAddingKind(null)}
        />
      )}

      {/* Cards List or Quick-Start Empty State */}
      {cards.length === 0 ? (
        !addingKind && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center space-y-3">
            <div className="text-xs text-slate-500">
              还没有备注卡片，点击下方按类型记一笔（购物清单支持逐行勾划）：
            </div>
            {!readOnly && (
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {NOTE_CARD_KINDS.map((k) => {
                  const meta = NOTE_CARD_KIND_META[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      data-testid={`quick-add-kind-${k}`}
                      onClick={() => setAddingKind(k)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 text-xs font-medium text-slate-700 transition cursor-pointer"
                    >
                      <NoteCardKindIcon
                        kind={k}
                        className={`w-3.5 h-3.5 ${meta.iconClass}`}
                      />
                      +{meta.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={cards.map((c) => c.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-3">
              {cards.map((card, index) => (
                <SortableNoteCardItem
                  key={card.id}
                  card={card}
                  index={index}
                  total={cards.length}
                  readOnly={readOnly}
                  isEditing={editingCardId === card.id}
                  onStartEdit={() => {
                    setAddingKind(null);
                    setEditingCardId(card.id);
                  }}
                  onSaveEdit={(vals) => handleSaveCardEdit(card.id, vals)}
                  onCancelEdit={() => setEditingCardId(null)}
                  onDelete={() => handleDeleteCard(card.id)}
                  onUpdateCard={handleDirectUpdateCard}
                  onToggleWholeCardDone={() => handleToggleWholeCardDone(card.id)}
                  onMoveByOffset={(delta) => handleMoveByOffset(index, delta)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
};
