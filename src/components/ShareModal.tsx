import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Share2,
  Link2,
  Image as ImageIcon,
  MessageSquareText,
  Copy,
  Check,
  Download,
  Loader2,
  QrCode,
  Smartphone,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  buildShareUrl,
  decodeTripFromShareInput,
  generateChatShareText,
} from '../utils/shareCodec';
import { generateTripPosterPng } from '../utils/sharePoster';

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({ open, onClose }) => {
  const trip = useActiveTrip();
  const enterSharedPreview = useTripStore((s) => s.enterSharedPreview);
  const showToast = useTripStore((s) => s.showToast);

  const [tab, setTab] = useState<'link' | 'poster' | 'chat'>('link');
  const [fullShareUrl, setFullShareUrl] = useState('');
  const [liteShareUrl, setLiteShareUrl] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrTooLong, setQrTooLong] = useState(false);
  const [buildingLink, setBuildingLink] = useState(false);

  const [posterUrl, setPosterUrl] = useState('');
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [buildingPoster, setBuildingPoster] = useState(false);

  const [includeLinkInChat, setIncludeLinkInChat] = useState(true);
  const [copiedKey, setCopiedKey] = useState<'full' | 'lite' | 'chat' | null>(
    null
  );

  // Paste friend's share link input
  const [incomingLink, setIncomingLink] = useState('');
  const [incomingError, setIncomingError] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Generate BOTH v3 Detailed link and v3 Lite link + crisp scannable QR code on open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const run = async () => {
      setBuildingLink(true);
      setQrDataUrl('');
      setFullShareUrl('');
      setLiteShareUrl('');
      setQrTooLong(false);
      try {
        const [{ url: fullUrl }, { url: liteUrl }] = await Promise.all([
          buildShareUrl(trip, { lite: false }),
          buildShareUrl(trip, { lite: true }),
        ]);
        if (cancelled) return;

        setFullShareUrl(fullUrl);
        setLiteShareUrl(liteUrl);

        // QR always prefers v3 Lite URL; if a very large trip with short note summaries
        // exceeds 1800 chars, auto-generate a compact QR-safe lite link omitting notes so cameras scan cleanly
        let targetQrUrl = liteUrl;
        if (targetQrUrl.length > 1800) {
          const qrSafe = await buildShareUrl(trip, {
            lite: true,
            omitNotesInLite: true,
          });
          if (!cancelled) targetQrUrl = qrSafe.url;
        }
        if (targetQrUrl.length <= 2400) {
          const qr = await QRCode.toDataURL(targetQrUrl, {
            width: 260,
            margin: 2,
            errorCorrectionLevel: 'L',
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          if (!cancelled) setQrDataUrl(qr);
        } else {
          setQrTooLong(true);
        }
      } catch {
        if (!cancelled) {
          showToast('生成分享链接失败，请尝试导出 JSON 或海报', 'error');
        }
      } finally {
        if (!cancelled) setBuildingLink(false);
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [open, trip, showToast]);

  // Generate high-DPI Canvas poster when Poster tab is active
  useEffect(() => {
    if (!open || tab !== 'poster') return;
    let cancelled = false;

    const run = async () => {
      setBuildingPoster(true);
      try {
        const { dataUrl, blob } = await generateTripPosterPng(trip);
        if (!cancelled) {
          setPosterUrl(dataUrl);
          setPosterBlob(blob);
        }
      } catch {
        if (!cancelled) showToast('生成行程长图海报失败', 'error');
      } finally {
        if (!cancelled) setBuildingPoster(false);
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [open, tab, trip, showToast]);

  // Chat summary uses compact lite link so WeChat messages stay clean
  const chatText = useMemo(
    () =>
      open
        ? generateChatShareText(
            trip,
            includeLinkInChat ? liteShareUrl || fullShareUrl : undefined
          )
        : '',
    [open, trip, includeLinkInChat, liteShareUrl, fullShareUrl]
  );

  if (!open) return null;

  const safeFileBase =
    trip.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'triparc';

  const copyText = async (text: string, key: 'full' | 'lite' | 'chat') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      showToast(
        key === 'full'
          ? `已复制详细版链接（${text.length} 字符，含全部备注）`
          : key === 'lite'
            ? `已复制精简版链接（${text.length} 字符，适合转发）`
            : '微信行程文案已复制到剪贴板',
        'success'
      );
    } catch {
      showToast('复制失败，请长按文本框手动复制', 'error');
    }
  };

  // System native share defaults to Lite URL for shortest, most reliable forwarding
  const handleNativeShareLink = async () => {
    const targetUrl = liteShareUrl || fullShareUrl;
    if (!targetUrl) return;
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: `${trip.title} · 拾途行程`,
          text: `我用拾途规划了「${trip.title}」（${trip.days.length}天），点开链接即可在手机上看交互地图路线并保存到本地：`,
          url: targetUrl,
        });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    copyText(targetUrl, 'lite');
  };

  const handleDownloadPoster = () => {
    if (!posterUrl) return;
    const a = document.createElement('a');
    a.href = posterUrl;
    a.download = `${safeFileBase}-行程海报.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('行程长图已开始保存（PNG）', 'success');
  };

  const handleNativeSharePoster = async () => {
    if (!posterBlob) return;
    const file = new File([posterBlob], `${safeFileBase}-行程海报.png`, {
      type: 'image/png',
    });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
    ) {
      try {
        await navigator.share({
          title: `${trip.title} · 行程长图`,
          files: [file],
        });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    handleDownloadPoster();
  };

  const handleOpenFriendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setIncomingError('');
    if (!incomingLink.trim()) return;
    try {
      const decoded = await decodeTripFromShareInput(incomingLink.trim());
      if (!decoded) {
        setIncomingError(
          '未识别到有效的 #share= 行程分享链接，请确认完整粘贴。'
        );
        return;
      }
      enterSharedPreview(decoded);
      setIncomingLink('');
      onClose();
    } catch (err) {
      setIncomingError((err as Error).message || '解析分享链接失败');
    }
  };

  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div className="relative w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-10 max-h-[90dvh] flex flex-col safe-bottom">
        {/* Mobile drag pill visual */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 bg-slate-50/80">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                分享行程给好友
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {trip.title} · v3 压缩编码 · 兼容旧链接
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-4 pt-2 border-b border-slate-200 grid grid-cols-3 gap-1 bg-white">
          <button
            type="button"
            onClick={() => setTab('link')}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'link'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            交互链接/扫码
          </button>
          <button
            type="button"
            onClick={() => setTab('poster')}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'poster'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            长图海报
          </button>
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
              tab === 'chat'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            微信文字版
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 text-xs space-y-4">
          {tab === 'link' && (
            <>
              {/* Detailed v3 Share Link */}
              <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-100 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="font-semibold text-indigo-950 text-xs">
                    详细版（含全部备注）
                  </div>
                  {fullShareUrl && (
                    <span
                      data-testid="share-full-len"
                      className="px-2 py-0.5 rounded-full bg-white text-indigo-700 border border-indigo-200 text-[10px] font-mono tabular-nums"
                    >
                      {fullShareUrl.length} 字符
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-indigo-700/80 leading-relaxed">
                  完整包含所有天数、坐标、备注卡片（含分类与购物已买状态）、营业时间、攻略链接、花销与待选池；好友点开即可看交互地图并保存到本地。
                </p>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    data-testid="share-full-url-input"
                    value={buildingLink ? '正在压缩生成 v3 分享链接...' : fullShareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-indigo-200 text-slate-600 font-mono text-[11px] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!fullShareUrl}
                    onClick={() => copyText(fullShareUrl, 'full')}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-semibold transition cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {copiedKey === 'full' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        复制详细版
                        {fullShareUrl && (
                          <span className="text-[10px] opacity-75 tabular-nums">
                            ({fullShareUrl.length}字)
                          </span>
                        )}
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!liteShareUrl && !fullShareUrl}
                    onClick={handleNativeShareLink}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-sm transition cursor-pointer disabled:opacity-50"
                  >
                    <Smartphone className="w-4 h-4" />
                    {supportsNativeShare
                      ? '调用系统分享（默认精简版）'
                      : `一键复制精简版链接${liteShareUrl ? ` (${liteShareUrl.length}字)` : ''}`}
                  </button>
                </div>
              </div>

              {/* Lite v3 Share Link + QR Code Card */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row items-center gap-4">
                {qrDataUrl ? (
                  <div className="bg-white p-2 rounded-2xl border border-slate-200 shadow-xs shrink-0">
                    <img
                      src={qrDataUrl}
                      alt="行程分享二维码"
                      className="w-36 h-36 block"
                    />
                  </div>
                ) : qrTooLong ? (
                  <div className="w-36 h-36 rounded-2xl bg-slate-100 border border-dashed border-slate-300 flex flex-col items-center justify-center text-center p-3 text-slate-500 shrink-0">
                    <QrCode className="w-6 h-6 mb-1 opacity-50" />
                    <span className="text-[10px]">
                      行程站点过多，建议使用链接或长图分享
                    </span>
                  </div>
                ) : (
                  <div className="w-36 h-36 rounded-2xl bg-slate-100 flex items-center justify-center shrink-0">
                    <Loader2 className="w-5 h-5 text-indigo-500 animate-spin" />
                  </div>
                )}

                <div className="flex-1 text-center sm:text-left space-y-2">
                  <div className="font-semibold text-slate-800 flex items-center justify-center sm:justify-start gap-1.5 flex-wrap">
                    <QrCode className="w-4 h-4 text-indigo-600" />
                    <span>精简版（适合扫码/转发）</span>
                    {liteShareUrl && (
                      <span
                        data-testid="share-lite-len"
                        className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono tabular-nums"
                      >
                        {liteShareUrl.length} 字符
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    自动精简长备注（仅保留短摘要）并省略待选池，确保手机相机秒扫打开（完整保留全部天数、坐标、顺序、当地原名、预约状态、Plan B、交通与花销）。
                  </p>
                  <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                    {qrDataUrl && (
                      <a
                        href={qrDataUrl}
                        download={`${safeFileBase}-二维码.png`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-medium transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        保存二维码
                      </a>
                    )}
                    {liteShareUrl && (
                      <button
                        type="button"
                        data-testid="copy-lite-btn"
                        onClick={() => copyText(liteShareUrl, 'lite')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium transition cursor-pointer"
                      >
                        {copiedKey === 'lite' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            复制精简版 ({liteShareUrl.length}字)
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Open a friend's shared link directly (supports d3, d2, u2, d1, u1) */}
              <form
                onSubmit={handleOpenFriendLink}
                className="pt-2 border-t border-slate-100 space-y-2"
              >
                <label className="block font-semibold text-slate-700">
                  收到好友的分享链接？粘贴在这里直接导入预览
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={incomingLink}
                    onChange={(e) => {
                      setIncomingLink(e.target.value);
                      setIncomingError('');
                    }}
                    placeholder="支持新 v3 (#share=d3...) 及旧版 (#share=d2...) 链接"
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium cursor-pointer shrink-0"
                  >
                    打开
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                {incomingError && (
                  <div className="flex items-center gap-1.5 text-rose-600 text-[11px]">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    {incomingError}
                  </div>
                )}
              </form>
            </>
          )}

          {tab === 'poster' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-slate-500">
                  自动生成 2x 高清行程长图（含轨迹弧线总览），发微信/小红书最方便。
                </span>
                <div className="flex items-center gap-1.5">
                  {supportsNativeShare && posterBlob && (
                    <button
                      type="button"
                      onClick={handleNativeSharePoster}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      系统分享图片
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!posterUrl}
                    onClick={handleDownloadPoster}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    保存长图 PNG
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-100 border border-slate-200 p-3 flex justify-center max-h-[48dvh] overflow-y-auto">
                {buildingPoster || !posterUrl ? (
                  <div className="py-16 flex flex-col items-center gap-2 text-slate-500">
                    <Loader2 className="w-6 h-6 text-indigo-500 animate-spin" />
                    <span>正在绘制高清行程长图...</span>
                  </div>
                ) : (
                  <img
                    src={posterUrl}
                    alt={`${trip.title} 行程长图`}
                    className="w-full max-w-[380px] rounded-xl shadow-md h-auto self-start"
                  />
                )}
              </div>
            </div>
          )}

          {tab === 'chat' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeLinkInChat}
                    onChange={(e) => setIncludeLinkInChat(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>末尾附带精简交互地图链接</span>
                </label>

                <button
                  type="button"
                  onClick={() => copyText(chatText, 'chat')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs transition cursor-pointer"
                >
                  {copiedKey === 'chat' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已复制，去微信粘贴
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      一键复制群聊版
                    </>
                  )}
                </button>
              </div>

              <textarea
                readOnly
                rows={13}
                value={chatText}
                className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-slate-800 leading-relaxed resize-none focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
