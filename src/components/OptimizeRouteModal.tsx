import React, { useEffect, useMemo } from 'react';
import {
  Sparkles,
  X,
  ArrowRight,
  Check,
  Info,
  FolderTree,
} from 'lucide-react';
import { DayPlan } from '../types/trip';
import {
  buildDayHierarchy,
  formatDistance,
  optimizeDayOrderNearestNeighbor,
} from '../utils/geo';

interface OptimizeRouteModalProps {
  day: DayPlan | null;
  onClose: () => void;
  onConfirm: (dayId: string) => void;
}

export const OptimizeRouteModal: React.FC<OptimizeRouteModalProps> = ({
  day,
  onClose,
  onConfirm,
}) => {
  useEffect(() => {
    if (!day) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [day, onClose]);

  const preview = useMemo(() => {
    if (!day) return null;
    const hierarchy = buildDayHierarchy(day.items);
    const result = optimizeDayOrderNearestNeighbor(day.items);
    const oldIndexById = new Map(
      result.beforeOrder.map((p, idx) => [p.id, idx])
    );
    return {
      hierarchy,
      ...result,
      oldIndexById,
    };
  }, [day]);

  if (!day || !preview) return null;

  const canOptimize = preview.beforeOrder.length > 2;
  const hasNestedChildren = Array.from(
    preview.hierarchy.childrenByParent.values()
  ).some((kids) => kids.length > 0);
  const planBCount = preview.hierarchy.planBItems.length;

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
        aria-label="智能顺路排序预览"
        data-testid="optimize-route-modal"
        className="relative z-10 w-full sm:max-w-lg max-h-[86dvh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white shrink-0"
              style={{ backgroundColor: day.color }}
            >
              Day {day.dayIndex}
            </span>
            <h3 className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
              智能顺路排序预览
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
          {/* Explanation Banner */}
          <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/70 text-indigo-900 space-y-1 leading-relaxed">
            <div className="font-semibold flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              将固定第 1 站，按距离重排当天剩余顶级主行程
            </div>
            <div className="text-[11px] text-indigo-700/90">
              {hasNestedChildren || planBCount > 0
                ? `Plan B 备选${planBCount > 0 ? `（${planBCount} 个）` : ''}与嵌套子地点不参与重排，子地点会随所属父地点整体移动、不被打散；确认重排后支持一键撤销恢复。`
                : 'Plan B 备选与嵌套子地点不参与重排、不被打散；确认执行后若不满意可一键撤销恢复原顺序与交通段。'}
            </div>
          </div>

          {!canOptimize ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-slate-500">
              当天顶级主行程不足 3 个站点，无需重排。
            </div>
          ) : !preview.changed ? (
            <div
              data-testid="optimize-already-optimal"
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium text-center"
            >
              Day {day.dayIndex} 当前顺序已是最近邻最优路线，无需调整。
            </div>
          ) : (
            <>
              {preview.savedMeters > 20 && (
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-800">
                  <span className="font-medium">预计减少折返直线距离</span>
                  <span className="font-bold tabular-nums">
                    约 {formatDistance(preview.savedMeters)}
                  </span>
                </div>
              )}

              {/* Before vs After Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Old Order */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 px-1">
                    当前顺序（重排前）
                  </div>
                  <ol
                    data-testid="optimize-before-list"
                    className="space-y-1"
                  >
                    {preview.beforeOrder.map((p, idx) => {
                      const kidsCount =
                        preview.hierarchy.childrenByParent.get(p.id)?.length ??
                        0;
                      const moved = preview.afterOrder[idx]?.id !== p.id;
                      return (
                        <li
                          key={p.id}
                          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] ${
                            moved
                              ? 'bg-amber-50/80 text-slate-700 border border-amber-200/70'
                              : 'bg-white text-slate-600 border border-slate-200/70'
                          }`}
                        >
                          <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 font-bold text-[10px] flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>
                          <span className="truncate flex-1 font-medium">
                            {p.name}
                          </span>
                          {kidsCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 shrink-0">
                              <FolderTree className="w-2.5 h-2.5" />
                              +{kidsCount}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>

                {/* New Order */}
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-indigo-700 px-1 flex items-center gap-1">
                    <ArrowRight className="w-3 h-3" />
                    预览新顺序（重排后）
                  </div>
                  <ol data-testid="optimize-after-list" className="space-y-1">
                    {preview.afterOrder.map((p, idx) => {
                      const oldIdx = preview.oldIndexById.get(p.id) ?? idx;
                      const moved = oldIdx !== idx;
                      const kidsCount =
                        preview.hierarchy.childrenByParent.get(p.id)?.length ??
                        0;
                      return (
                        <li
                          key={p.id}
                          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] ${
                            moved
                              ? 'bg-white text-indigo-950 border border-indigo-300 shadow-2xs'
                              : 'bg-white/90 text-slate-600 border border-slate-200/70'
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-full text-white font-bold text-[10px] flex items-center justify-center shrink-0 tabular-nums"
                            style={{ backgroundColor: day.color }}
                          >
                            {idx + 1}
                          </span>
                          <span className="truncate flex-1 font-semibold">
                            {p.name}
                          </span>
                          {kidsCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-indigo-500 shrink-0">
                              <FolderTree className="w-2.5 h-2.5" />
                              +{kidsCount}
                            </span>
                          )}
                          {moved && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700 text-[9.5px] font-semibold tabular-nums shrink-0">
                              原#{oldIdx + 1}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0 safe-bottom">
          <button
            type="button"
            data-testid="optimize-cancel-btn"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition cursor-pointer"
          >
            取消
          </button>
          {canOptimize && preview.changed && (
            <button
              type="button"
              data-testid="optimize-confirm-btn"
              onClick={() => {
                onConfirm(day.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              确认重排
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
