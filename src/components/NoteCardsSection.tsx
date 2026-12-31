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
  ChevronUp,
  ChevronDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import {
  NOTE_CARD_KIND_META,
  NoteCard,
  NoteCardKind,
} from '../types/trip';
import { NOTE_CARD_KINDS, createNoteCard } from '../utils/noteCards';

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
// 1. Inline Expanded Note Cards View (used inside expanded PlaceCard)
// =============================================================================

interface NoteCardsInlineListProps {
  cards: NoteCard[];
  readOnly?: boolean;
  onToggleShoppingDone: (cardId: string) => void;
  onOpenEditor: () => void;
  onCollapse: () => void;
}

export const NoteCardsInlineList: React.FC<NoteCardsInlineListProps> = ({
  cards,
  readOnly = false,
  onToggleShoppingDone,
  onOpenEditor,
  onCollapse,
}) => {
  return (
    <div
      data-testid="place-note-cards-expanded"
      className="mt-2 space-y-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      {cards.map((card) => {
        const meta = NOTE_CARD_KIND_META[card.kind];
        const isShopping = card.kind === 'shopping';
        const isDone = isShopping && card.done;

        return (
          <div
            key={card.id}
            data-note-card-id={card.id}
            className={`rounded-xl border border-l-[3px] px-2.5 py-2 text-[11.5px] transition ${
              meta.surfaceClass
            } ${meta.stripeClass} ${isDone ? 'opacity-70' : ''}`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {isShopping ? (
                <button
                  type="button"
                  disabled={readOnly}
                  data-testid={`shopping-done-toggle-${card.id}`}
                  aria-label={isDone ? '取消已买标记' : '标记已买'}
                  aria-pressed={isDone}
                  onClick={() => onToggleShoppingDone(card.id)}
                  className={`mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition cursor-pointer disabled:cursor-default ${
                    isDone
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white border-pink-300 hover:border-pink-500 text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </button>
              ) : (
                <span className={`mt-0.5 shrink-0 ${meta.iconClass}`}>
                  <NoteCardKindIcon kind={card.kind} className="w-3.5 h-3.5" />
                </span>
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium shrink-0 ${meta.badgeClass}`}
                  >
                    {isShopping && (
                      <ShoppingCart className="w-2.5 h-2.5 shrink-0" />
                    )}
                    {meta.shortLabel}
                  </span>

                  {isDone && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-700 text-[10px] font-semibold shrink-0">
                      <Check className="w-2.5 h-2.5" />
                      已买
                    </span>
                  )}

                  {card.title.trim() && (
                    <span
                      className={`font-bold text-slate-800 break-words ${
                        isDone ? 'line-through text-slate-500' : ''
                      }`}
                    >
                      {card.title.trim()}
                    </span>
                  )}
                </div>

                {card.body && (
                  <p
                    className={`mt-1 text-[11.5px] leading-relaxed whitespace-pre-wrap break-words ${
                      isDone
                        ? 'line-through text-slate-500'
                        : 'text-slate-700'
                    }`}
                  >
                    {card.body}
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      })}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={onCollapse}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
        >
          <ChevronUp className="w-3.5 h-3.5" />
          收起备注
        </button>

        <button
          type="button"
          onClick={onOpenEditor}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 transition cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
          {readOnly ? '查看详情' : '编辑 / 新增卡片'}
        </button>
      </div>
    </div>
  );
};

// =============================================================================
// 2. Full Interactive Note Cards Editor (inside PlaceDetailDrawer)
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
  const [done, setDone] = useState(initial.done);

  const canSave = title.trim().length > 0 || body.trim().length > 0;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    onSubmit({
      kind,
      title: title.trim(),
      body,
      done: kind === 'shopping' ? done : false,
    });
  };

  return (
    <form
      onSubmit={handleSave}
      data-testid="note-card-form"
      className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5"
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
              className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                active
                  ? 'border-indigo-500 bg-white text-indigo-800 shadow-2xs ring-1 ring-indigo-500/20'
                  : 'border-slate-200 bg-white/70 text-slate-600 hover:bg-white'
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
            ? '标题（可选，如：Olive Young 必买清单）'
            : kind === 'tip'
              ? '标题（可选，如：预约 / 排队提醒）'
              : kind === 'transport'
                ? '标题（可选，如：地铁出口与换乘）'
                : '标题（可选，如：拍照机位 / 必点菜）'
        }
        className="w-full px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
      />

      {/* Body Textarea */}
      <textarea
        rows={4}
        data-testid="note-card-body-input"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={
          kind === 'shopping'
            ? '写下要买的东西，支持换行分条目...'
            : '写下详细备注，支持多行换行...'
        }
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 resize-y"
      />

      {/* Shopping Done Toggle + Actions */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {kind === 'shopping' ? (
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={done}
              onChange={(e) => setDone(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>已购买</span>
          </label>
        ) : (
          <span className="text-[10.5px] text-slate-400">
            保存后自动同步云端与兼容摘要
          </span>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 text-[11px] font-medium transition cursor-pointer"
          >
            <X className="w-3 h-3" />
            取消
          </button>
          <button
            type="submit"
            disabled={!canSave}
            data-testid="note-card-submit-btn"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold shadow-2xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Check className="w-3 h-3" />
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
  onToggleDone: () => void;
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
  onToggleDone,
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
  const isDone = isShopping && card.done;

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-drawer-note-card-id={card.id}
      className={`rounded-xl border border-l-[3.5px] p-2.5 transition ${
        meta.surfaceClass
      } ${meta.stripeClass} ${
        isDragging ? 'opacity-50 shadow-lg ring-2 ring-indigo-400' : ''
      } ${isDone ? 'opacity-75' : ''}`}
    >
      <div className="flex items-start gap-1.5 min-w-0">
        {/* Drag Handle */}
        {!readOnly && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label="拖动排序备注卡片"
            title="按住拖动排序"
            className="mt-0.5 p-1 -ml-1 rounded text-slate-300 hover:text-slate-600 hover:bg-white/80 cursor-grab active:cursor-grabbing touch-none shrink-0"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Shopping Checkbox OR Kind Icon */}
        {isShopping ? (
          <button
            type="button"
            disabled={readOnly}
            data-testid={`drawer-shopping-done-${card.id}`}
            aria-label={isDone ? '取消已买' : '标记已买'}
            aria-pressed={isDone}
            onClick={onToggleDone}
            className={`mt-0.5 w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 transition cursor-pointer disabled:cursor-default ${
              isDone
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'bg-white border-pink-300 hover:border-pink-500 text-transparent'
            }`}
          >
            <Check className="w-3 h-3 stroke-[3]" />
          </button>
        ) : (
          <span className={`mt-1 shrink-0 ${meta.iconClass}`}>
            <NoteCardKindIcon kind={card.kind} className="w-3.5 h-3.5" />
          </span>
        )}

        {/* Card Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-1.5">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${meta.badgeClass}`}
              >
                {isShopping && <ShoppingCart className="w-2.5 h-2.5" />}
                {meta.label}
              </span>
              {isDone && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-semibold shrink-0">
                  <Check className="w-2.5 h-2.5" />
                  已买
                </span>
              )}
            </div>

            {!readOnly && (
              <div className="flex items-center gap-0.5 shrink-0">
                {total > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => onMoveByOffset(-1)}
                      title="上移卡片"
                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/80 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={index === total - 1}
                      onClick={() => onMoveByOffset(1)}
                      title="下移卡片"
                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/80 disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid={`edit-note-card-${card.id}`}
                  onClick={onStartEdit}
                  title="编辑卡片"
                  className="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-white/80 transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid={`delete-note-card-${card.id}`}
                  onClick={onDelete}
                  title="删除卡片"
                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-white/80 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {card.title.trim() && (
            <div
              className={`mt-1 text-xs font-bold break-words ${
                isDone ? 'line-through text-slate-500' : 'text-slate-900'
              }`}
            >
              {card.title.trim()}
            </div>
          )}

          {card.body && (
            <p
              className={`mt-1 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                isDone ? 'line-through text-slate-500' : 'text-slate-700'
              }`}
            >
              {card.body}
            </p>
          )}
        </div>
      </div>
    </div>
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

  const handleUpdateCard = (cardId: string, values: CardFormState) => {
    onChange(
      cards.map((c) =>
        c.id === cardId
          ? {
              ...c,
              kind: values.kind,
              title: values.title,
              body: values.body,
              done: values.kind === 'shopping' ? values.done : false,
            }
          : c
      )
    );
    setEditingCardId(null);
  };

  const handleDeleteCard = (cardId: string) => {
    onChange(cards.filter((c) => c.id !== cardId));
    if (editingCardId === cardId) setEditingCardId(null);
  };

  const handleToggleDone = (cardId: string) => {
    onChange(
      cards.map((c) =>
        c.id === cardId && c.kind === 'shopping'
          ? { ...c, done: !c.done }
          : c
      )
    );
  };

  const handleMoveByOffset = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    onChange(arrayMove(cards, index, target));
  };

  return (
    <div data-testid="note-cards-editor" className="space-y-2.5">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <StickyNote className="w-3.5 h-3.5 text-indigo-500" />
          <span className="font-semibold text-slate-700">备注卡片</span>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-medium tabular-nums">
            {cards.length} 张
          </span>
        </div>

        {!readOnly && (
          <button
            type="button"
            data-testid="add-note-card-btn"
            onClick={() => {
              setEditingCardId(null);
              setAddingKind(addingKind ? null : 'note');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            新增卡片
          </button>
        )}
      </div>

      {/* Add Form */}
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
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3 text-center space-y-2">
            <div className="text-[11px] text-slate-500">
              还没有备注卡片，按类别拆分备注与购物清单更清晰：
            </div>
            {!readOnly && (
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                {NOTE_CARD_KINDS.map((k) => {
                  const meta = NOTE_CARD_KIND_META[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      data-testid={`quick-add-kind-${k}`}
                      onClick={() => setAddingKind(k)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 hover:text-indigo-700 text-[11px] font-medium text-slate-600 transition cursor-pointer shadow-2xs"
                    >
                      <NoteCardKindIcon
                        kind={k}
                        className={`w-3 h-3 ${meta.iconClass}`}
                      />
                      +{meta.shortLabel}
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
            <div className="space-y-2">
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
                  onSaveEdit={(vals) => handleUpdateCard(card.id, vals)}
                  onCancelEdit={() => setEditingCardId(null)}
                  onDelete={() => handleDeleteCard(card.id)}
                  onToggleDone={() => handleToggleDone(card.id)}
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

export { ChevronDown, ChevronUp };
