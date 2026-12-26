import React, { useEffect } from 'react';
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { useTripStore } from '../store/useTripStore';

export const ToastBar: React.FC = () => {
  const toast = useTripStore((s) => s.toast);
  const clearToast = useTripStore((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      clearToast();
    }, 3600);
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
        className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl text-xs font-medium max-w-sm ${styles}`}
      >
        <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
        <span className="leading-snug">{toast.text}</span>
        <button
          type="button"
          onClick={clearToast}
          className="ml-1 p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
