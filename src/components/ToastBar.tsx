import React, { useEffect } from 'react';
import {
  CheckCircle2,
  Info,
  AlertTriangle,
  XCircle,
  X,
  RotateCcw,
} from 'lucide-react';
import { useTripStore } from '../store/useTripStore';

export const ToastBar: React.FC = () => {
  const toast = useTripStore((s) => s.toast);
  const clearToast = useTripStore((s) => s.clearToast);
  const undoLastRouteOptimize = useTripStore((s) => s.undoLastRouteOptimize);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.durationMs ?? 3600;
    const timer = window.setTimeout(() => {
      clearToast();
    }, ms);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  if (!toast) return null;

  const styles = {
    success: 'bg-slate-900 text-white border-slate-700',
    info: 'bg-slate-900 text-white border-slate-700',
    warning: 'bg-amber-950 text-amber-50 border-amber-700',
    error: 'bg-rose-950 text-rose-50 border-rose-700',
  }[toast.type];

  const Icon = {
    success: CheckCircle2,
    info: Info,
    warning: AlertTriangle,
    error: XCircle,
  }[toast.type];

  const iconColor = {
    success: 'text-emerald-400',
    info: 'text-indigo-400',
    warning: 'text-amber-400',
    error: 'text-rose-400',
  }[toast.type];

  return (
    <div className="no-print fixed bottom-20 sm:bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-50 flex justify-center sm:justify-end pointer-events-none">
      <div
        data-testid="toast-bar"
        className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl text-xs font-medium max-w-md ${styles}`}
      >
        <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
        <span className="leading-snug flex-1">{toast.text}</span>
        {toast.action?.kind === 'undo-optimize' && (
          <button
            type="button"
            data-testid="toast-undo-optimize-btn"
            onClick={() => undoLastRouteOptimize()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-[11px] shrink-0 transition cursor-pointer shadow-xs"
          >
            <RotateCcw className="w-3 h-3" />
            {toast.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={clearToast}
          aria-label="关闭提示"
          className="ml-0.5 p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
