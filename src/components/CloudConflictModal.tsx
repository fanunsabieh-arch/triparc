import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  CloudUpload,
  CopyPlus,
  Loader2,
} from 'lucide-react';
import { useTripStore } from '../store/useTripStore';

interface CloudConflictModalProps {
  onKeepRemote: () => void;
  onKeepLocal: () => Promise<void>;
  onSaveLocalCopy: () => void;
}

function formatTs(ts?: number | string): string {
  if (!ts) return '未知时间';
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return String(ts);
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}:${sec}`;
}

export const CloudConflictModal: React.FC<CloudConflictModalProps> = ({
  onKeepRemote,
  onKeepLocal,
  onSaveLocalCopy,
}) => {
  const conflict = useTripStore((s) => s.cloudConflict);
  const [busy, setBusy] = useState(false);

  if (!conflict) return null;

  const localPlaces = conflict.localTrip.days.reduce(
    (s, d) => s + d.items.length,
    0
  );
  const remotePlaces = conflict.remoteTrip.days.reduce(
    (s, d) => s + d.items.length,
    0
  );

  const handleForceLocal = async () => {
    setBusy(true);
    try {
      await onKeepLocal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4">
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]" />

      <div className="relative w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-amber-200 overflow-hidden z-10 safe-bottom">
        <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-amber-950">
              检测到云端版本冲突（已暂停自动覆盖）
            </h3>
            <p className="text-[11px] text-amber-800 mt-0.5">
              行程「{conflict.localTrip.title}」在云端已被其他设备或 Muse 修改，请选择如何处理：
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-semibold text-slate-800">当前本地版本</div>
              <div className="text-[11px] text-slate-500">
                基线版本：v{conflict.localTrip.version ?? 1}（有未同步修改）
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                更新于：{formatTs(conflict.localTrip.updatedAt)}
              </div>
              <div className="text-[11px] text-slate-700 font-medium">
                {conflict.localTrip.days.length} 天 · {localPlaces} 个地点
              </div>
            </div>

            <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-1">
              <div className="font-semibold text-indigo-950">云端最新版本</div>
              <div className="text-[11px] text-indigo-700 font-medium">
                当前版本：v{conflict.remoteVersion}
              </div>
              <div className="text-[11px] text-indigo-700/80 tabular-nums">
                更新于：{formatTs(conflict.remoteUpdatedAt)}
              </div>
              <div className="text-[11px] text-indigo-900 font-medium">
                {conflict.remoteTrip.days.length} 天 · {remotePlaces} 个地点
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              onClick={onKeepRemote}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              <CloudDownload className="w-4 h-4" />
              保留云端版本（拉取 v{conflict.remoteVersion}，放弃本次本地修改）
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleForceLocal}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-white hover:bg-amber-50 border border-amber-300 text-amber-900 font-semibold transition cursor-pointer disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4" />
              )}
              保留本地版本（覆盖云端为 v{conflict.remoteVersion + 1}）
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onSaveLocalCopy}
              className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition cursor-pointer disabled:opacity-50"
            >
              <CopyPlus className="w-4 h-4" />
              两份都保留（云端不变，本地另存为新行程）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
