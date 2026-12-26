import React from 'react';
import { Gift, BookmarkPlus, X } from 'lucide-react';
import { useTripStore } from '../store/useTripStore';

export const SharedTripBanner: React.FC = () => {
  const sharedPreviewTrip = useTripStore((s) => s.sharedPreviewTrip);
  const saveSharedPreviewToTrips = useTripStore(
    (s) => s.saveSharedPreviewToTrips
  );
  const dismissSharedPreview = useTripStore((s) => s.dismissSharedPreview);

  if (!sharedPreviewTrip) return null;

  const cleanHash = () => {
    if (window.location.hash.includes('share=')) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`
      );
    }
  };

  const handleSave = () => {
    saveSharedPreviewToTrips();
    cleanHash();
  };

  const handleDismiss = () => {
    dismissSharedPreview();
    cleanHash();
  };

  return (
    <div className="no-print shrink-0 bg-gradient-to-r from-indigo-600 to-violet-600 text-white px-3 py-2 flex items-center justify-between gap-2 z-30 shadow-sm">
      <div className="flex items-center gap-2 min-w-0 text-xs">
        <Gift className="w-4 h-4 shrink-0 text-amber-200" />
        <span className="truncate font-medium">
          正在预览好友分享的行程「{sharedPreviewTrip.title}」
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleSave}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-semibold shadow-xs transition cursor-pointer"
        >
          <BookmarkPlus className="w-3.5 h-3.5" />
          保存到我的行程
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          title="关闭预览并返回我的行程"
          className="p-1 rounded-lg hover:bg-white/15 text-white/90 transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
