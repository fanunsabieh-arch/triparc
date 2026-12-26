import React, { useRef, useState } from 'react';
import { GripHorizontal, GripVertical } from 'lucide-react';
import { LayoutMode } from '../types/trip';

interface ResizableSplitLayoutProps {
  mode: LayoutMode;
  ratio: number;
  onRatioChange: (ratio: number) => void;
  primary: React.ReactNode;
  secondary: React.ReactNode;
}

export const ResizableSplitLayout: React.FC<ResizableSplitLayoutProps> = ({
  mode,
  ratio,
  onRatioChange,
  primary,
  secondary,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setIsDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const container = wrapperRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (mode === 'vertical') {
        const nextRatio = (moveEvent.clientY - rect.top) / rect.height;
        onRatioChange(Math.max(0.22, Math.min(0.76, nextRatio)));
      } else {
        const nextRatio = (moveEvent.clientX - rect.left) / rect.width;
        onRatioChange(Math.max(0.28, Math.min(0.72, nextRatio)));
      }
    };

    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const pct = `${(ratio * 100).toFixed(2)}%`;

  return (
    <div
      ref={wrapperRef}
      className={`flex flex-1 min-h-0 min-w-0 overflow-hidden ${
        mode === 'vertical' ? 'flex-col' : 'flex-row'
      }`}
    >
      {/* Primary Pane (Map) */}
      <div
        className="relative shrink-0 min-h-0 min-w-0 overflow-hidden"
        style={mode === 'vertical' ? { height: pct } : { width: pct }}
      >
        {primary}
      </div>

      {/* Draggable Splitter Handle */}
      <div
        role="separator"
        aria-orientation={mode === 'vertical' ? 'horizontal' : 'vertical'}
        onPointerDown={handlePointerDown}
        title="拖拽调节地图与工作区比例"
        className={`group shrink-0 flex items-center justify-center transition-colors select-none touch-none z-20 ${
          mode === 'vertical'
            ? 'h-2.5 w-full cursor-row-resize border-y border-slate-200/90'
            : 'w-2.5 h-full cursor-col-resize border-x border-slate-200/90'
        } ${
          isDragging
            ? 'bg-indigo-500/20 border-indigo-400'
            : 'bg-slate-100 hover:bg-indigo-50'
        }`}
      >
        {mode === 'vertical' ? (
          <GripHorizontal
            className={`w-4 h-4 transition-colors ${
              isDragging
                ? 'text-indigo-600'
                : 'text-slate-400 group-hover:text-indigo-500'
            }`}
          />
        ) : (
          <GripVertical
            className={`w-4 h-4 transition-colors ${
              isDragging
                ? 'text-indigo-600'
                : 'text-slate-400 group-hover:text-indigo-500'
            }`}
          />
        )}
      </div>

      {/* Secondary Pane (Workspace) */}
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden bg-slate-50">
        {secondary}
      </div>
    </div>
  );
};
