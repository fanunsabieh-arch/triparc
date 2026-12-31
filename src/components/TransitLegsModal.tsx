import React, { useEffect, useState } from 'react';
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
  X,
  Plus,
  Trash2,
  GripVertical,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Clock,
  Check,
  Route,
} from 'lucide-react';
import {
  PlaceItem,
  TRANSIT_MODE_META,
  TransitLeg,
  TransitMode,
} from '../types/trip';
import { formatDuration } from '../utils/geo';
import { createTransitLeg } from '../utils/transitLegs';
import { useTripStore } from '../store/useTripStore';
import {
  TRANSIT_MODE_ORDER,
  TransitModeIcon,
} from './TransitModeIcon';

interface SortableLegCardProps {
  leg: TransitLeg;
  index: number;
  total: number;
  onUpdate: (id: string, patch: Partial<TransitLeg>) => void;
  onDelete: (id: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
}

const SortableLegCard: React.FC<SortableLegCardProps> = ({
  leg,
  index,
  total,
  onUpdate,
  onDelete,
  onMove,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: leg.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`transit-leg-editor-row-${index}`}
      className={`rounded-2xl border bg-white p-3 space-y-2.5 transition ${
        isDragging
          ? 'opacity-50 border-indigo-400 shadow-lg'
          : 'border-slate-200/90 shadow-2xs'
      }`}
    >
      {/* Row Header: Drag + Step Number + Reorder / Delete */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label="拖动调整交通段顺序"
            className="p-1 -ml-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-grab active:cursor-grabbing touch-none"
          >
            <GripVertical className="w-4 h-4" />
          </button>
          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-bold tabular-nums">
            第 {index + 1} 段
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(index, -1)}
            title="上移一段"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(index, 1)}
            title="下移一段"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={total <= 1}
            onClick={() => onDelete(leg.id)}
            title={total <= 1 ? '至少保留 1 段交通' : '删除此交通段'}
            data-testid={`transit-leg-delete-${index}`}
            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Mode Picker */}
      <div className="flex items-center gap-1 flex-wrap">
        {TRANSIT_MODE_ORDER.map((m: TransitMode) => {
          const active = leg.mode === m;
          return (
            <button
              key={m}
              type="button"
              data-testid={`leg-${index}-mode-${m}`}
              onClick={() => onUpdate(leg.id, { mode: m })}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <TransitModeIcon mode={m} className="w-3 h-3 shrink-0" />
              <span>{TRANSIT_MODE_META[m].shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* From -> To */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
        <div>
          <label className="block text-[10px] font-medium text-slate-400 mb-0.5">
            起点站 / 地名
          </label>
          <input
            type="text"
            data-testid={`leg-${index}-from-input`}
            value={leg.fromName}
            onChange={(e) => onUpdate(leg.id, { fromName: e.target.value })}
            placeholder="如：弘大入口站"
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <ArrowRight className="w-3.5 h-3.5 text-slate-400 mt-4 shrink-0" />
        <div>
          <label className="block text-[10px] font-medium text-slate-400 mb-0.5">
            终点站 / 地名
          </label>
          <input
            type="text"
            data-testid={`leg-${index}-to-input`}
            value={leg.toName}
            onChange={(e) => onUpdate(leg.id, { toName: e.target.value })}
            placeholder="如：首尔站 / 珍富站"
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Duration & Optional Distance & Note */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] font-medium text-slate-400 mb-0.5">
            耗时（分钟）
          </label>
          <div className="relative">
            <input
              type="number"
              min={1}
              max={1440}
              data-testid={`leg-${index}-duration-input`}
              value={leg.durationMinutes}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                onUpdate(leg.id, {
                  durationMinutes: Number.isFinite(n) && n > 0 ? n : 1,
                });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:border-indigo-500"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
              分
            </span>
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-medium text-slate-400 mb-0.5">
            备注（车次/路线，可选）
          </label>
          <input
            type="text"
            data-testid={`leg-${index}-note-input`}
            value={leg.note ?? ''}
            onChange={(e) => onUpdate(leg.id, { note: e.target.value })}
            placeholder="如：2号线 / KTX 809"
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>
    </div>
  );
};

interface TransitLegsModalProps {
  open: boolean;
  onClose: () => void;
  dayId: string;
  from: PlaceItem;
  to: PlaceItem;
  initialLegs: TransitLeg[];
}

export const TransitLegsModal: React.FC<TransitLegsModalProps> = ({
  open,
  onClose,
  dayId,
  from,
  to,
  initialLegs,
}) => {
  const updateTransitLegs = useTripStore((s) => s.updateTransitLegs);
  const showToast = useTripStore((s) => s.showToast);

  const [draftLegs, setDraftLegs] = useState<TransitLeg[]>([]);

  useEffect(() => {
    if (!open) return;
    if (initialLegs.length > 0) {
      setDraftLegs(initialLegs.map((l) => ({ ...l })));
    } else {
      setDraftLegs([
        createTransitLeg({
          mode: from.transitToNext?.mode ?? 'transit',
          fromName: from.name,
          toName: to.name,
          durationMinutes: from.transitToNext?.durationMinutes ?? 20,
          distanceMeters: from.transitToNext?.distanceMeters,
        }),
      ]);
    }
  }, [open, initialLegs, from, to]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 120, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  if (!open) return null;

  const totalMinutes = draftLegs.reduce(
    (sum, l) => sum + (Number.isFinite(l.durationMinutes) ? l.durationMinutes : 0),
    0
  );

  const handleUpdateLeg = (id: string, patch: Partial<TransitLeg>) => {
    setDraftLegs((prev) =>
      prev.map((leg) => (leg.id === id ? { ...leg, ...patch } : leg))
    );
  };

  const handleDeleteLeg = (id: string) => {
    setDraftLegs((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((l) => l.id !== id);
    });
  };

  const handleMoveLeg = (index: number, delta: -1 | 1) => {
    setDraftLegs((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      return arrayMove(prev, index, target);
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setDraftLegs((prev) => {
      const oldIdx = prev.findIndex((l) => l.id === active.id);
      const newIdx = prev.findIndex((l) => l.id === over.id);
      if (oldIdx < 0 || newIdx < 0) return prev;
      return arrayMove(prev, oldIdx, newIdx);
    });
  };

  const handleAddLeg = () => {
    setDraftLegs((prev) => {
      const last = prev[prev.length - 1];
      const nextFrom = last?.toName?.trim() || from.name;
      const newLeg = createTransitLeg({
        mode: 'taxi',
        fromName: nextFrom === to.name ? '' : nextFrom,
        toName: to.name,
        durationMinutes: 20,
      });
      return [...prev, newLeg];
    });
  };

  const handleSave = () => {
    if (draftLegs.length === 0) return;
    updateTransitLegs(dayId, from.id, draftLegs);
    showToast(
      draftLegs.length > 1
        ? `已保存 ${draftLegs.length} 段联程交通（共 ${formatDuration(totalMinutes)}）`
        : `已更新交通段（${formatDuration(totalMinutes)}）`,
      'success'
    );
    onClose();
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="编辑多段交通"
        data-testid="transit-legs-modal"
        className="relative z-10 w-full sm:max-w-lg max-h-[88dvh] bg-slate-50 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Route className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>编辑联程 / 多段交通</span>
            </div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5">
              {from.name} → {to.name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Legs List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={draftLegs.map((l) => l.id)}
              strategy={verticalListSortingStrategy}
            >
              {draftLegs.map((leg, idx) => (
                <SortableLegCard
                  key={leg.id}
                  leg={leg}
                  index={idx}
                  total={draftLegs.length}
                  onUpdate={handleUpdateLeg}
                  onDelete={handleDeleteLeg}
                  onMove={handleMoveLeg}
                />
              ))}
            </SortableContext>
          </DndContext>

          <button
            type="button"
            data-testid="add-transit-leg-btn"
            onClick={handleAddLeg}
            className="w-full py-2.5 px-3 rounded-xl border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            添加下一换乘段（如 地铁 → KTX → 打车）
          </button>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 safe-bottom">
          <div className="flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
            <Clock className="w-3.5 h-3.5 text-indigo-500" />
            <span>
              共 <strong className="text-slate-900">{draftLegs.length}</strong> 段 · 合计{' '}
              <strong className="text-indigo-700">
                {formatDuration(totalMinutes)}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="save-transit-legs-btn"
              onClick={handleSave}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
