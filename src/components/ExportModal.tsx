import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  FileJson,
  FileText,
  Printer,
  Download,
  Upload,
  Copy,
  Check,
  AlertCircle,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  generateTripMarkdown,
  parseImportedTripJson,
  serializeTripToJson,
  triggerFileDownload,
} from '../utils/exportHelpers';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ open, onClose }) => {
  const trip = useActiveTrip();

  const importTrip = useTripStore((s) => s.importTrip);
  const showToast = useTripStore((s) => s.showToast);

  const [tab, setTab] = useState<'json' | 'markdown' | 'print'>('markdown');
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const markdownContent = useMemo(
    () => (open ? generateTripMarkdown(trip) : ''),
    [open, trip]
  );

  const jsonContent = useMemo(
    () => (open ? serializeTripToJson(trip) : ''),
    [open, trip]
  );

  if (!open) return null;

  const safeFileBase =
    trip.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'triparc';

  const handleCopy = async (text: string, which: 'md' | 'json') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'md') {
        setCopiedMd(true);
        window.setTimeout(() => setCopiedMd(false), 1800);
      } else {
        setCopiedJson(true);
        window.setTimeout(() => setCopiedJson(false), 1800);
      }
      showToast('已复制到剪贴板', 'success');
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  };

  const handleImportFromText = (raw: string) => {
    setImportError('');
    if (!raw.trim()) {
      setImportError('请先粘贴 JSON 内容或选择本地 .json 文件');
      return;
    }
    const res = parseImportedTripJson(raw);
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    importTrip(res.trip, false);
    setImportText('');
    onClose();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      handleImportFromText(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleTriggerPrint = () => {
    onClose();
    window.setTimeout(() => {
      window.print();
    }, 150);
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div className="relative w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-10 max-h-[90dvh] flex flex-col safe-bottom">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <h3 className="text-sm font-bold text-slate-900">
            数据备份、导出与打印视图
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 flex items-center gap-1.5 bg-white">
          <button
            type="button"
            onClick={() => setTab('markdown')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'markdown'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Markdown 行程单
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'json'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            JSON 导出 / 导入
          </button>
          <button
            type="button"
            onClick={() => setTab('print')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'print'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            打印 / 存为 PDF
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 text-xs">
          {tab === 'markdown' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-slate-500">
                  纯文本 Markdown 格式，可直接粘贴到 Notion、飞书文档或发给同行伙伴。
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(markdownContent, 'md')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition cursor-pointer"
                  >
                    {copiedMd ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        复制 Markdown
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        markdownContent,
                        `${safeFileBase}.md`,
                        'text/markdown;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-medium shadow-xs transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载 .md
                  </button>
                </div>
              </div>

              <pre className="w-full h-72 overflow-auto p-3.5 rounded-xl bg-slate-900 text-slate-100 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                {markdownContent}
              </pre>
            </div>
          )}

          {tab === 'json' && (
            <div className="space-y-5">
              {/* Export JSON */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="font-semibold text-slate-800">
                  导出当前行程为 JSON（含坐标、汇率、备注与已缓存路线）
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        jsonContent,
                        `${safeFileBase}.json`,
                        'application/json;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-medium shadow-xs cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载 JSON 备份文件
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(jsonContent, 'json')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                  >
                    {copiedJson ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        已复制 JSON
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        复制 JSON 文本
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Import JSON */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">
                    从 JSON 导入行程（作为新行程加入本地列表）
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    选择本地 .json 文件
                  </button>
                </div>

                <textarea
                  rows={5}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setImportError('');
                  }}
                  placeholder="或者直接把导出的 JSON 文本粘贴在这里，再点击下方导入按钮..."
                  className="w-full p-3 rounded-xl border border-slate-200 font-mono text-[11px] focus:outline-none focus:border-indigo-500"
                />

                {importError && (
                  <div className="flex items-center gap-1.5 text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{importError}</span>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleImportFromText(importText)}
                    className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-medium cursor-pointer"
                  >
                    解析并导入粘贴的 JSON
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'print' && (
            <div className="space-y-4 py-3 text-center">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
                <Printer className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h4 className="text-sm font-bold text-slate-900">
                  干净的打印与存 PDF 行程单视图
                </h4>
                <p className="text-slate-500 leading-relaxed">
                  打印视图会自动隐藏地图和交互按钮，输出清晰的分天排版，完整保留每一站的
                  <strong>顺序编号、当地原名（打车直用）、营业时间、预约状态、段间交通耗时、备选 Plan B 与预算汇总</strong>。
                </p>
              </div>
              <button
                type="button"
                onClick={handleTriggerPrint}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-md transition cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                立即打开打印 / 另存为 PDF
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
