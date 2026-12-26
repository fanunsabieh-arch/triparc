import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Search,
  Link2,
  Crosshair,
  Loader2,
  Plus,
  Bookmark,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  X,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import { CATEGORY_META, PlaceCategory } from '../types/trip';
import { parseLocationInput } from '../utils/locationParser';
import { searchPlaces, SearchResultItem } from '../services/searchService';
import { PlaceCard } from './PlaceCard';

interface SearchAndWishlistPanelProps {
  mapCenter: { lat: number; lng: number } | null;
}

export const SearchAndWishlistPanel: React.FC<SearchAndWishlistPanelProps> = ({
  mapCenter,
}) => {
  const trip = useActiveTrip();

  const selectedDayId = useTripStore((s) => s.selectedDayId);
  const geoapifyApiKey = useTripStore((s) => s.geoapifyApiKey);
  const isPickingOnMap = useTripStore((s) => s.isPickingOnMap);
  const setIsPickingOnMap = useTripStore((s) => s.setIsPickingOnMap);
  const addPlace = useTripStore((s) => s.addPlace);

  const [tab, setTab] = useState<'search' | 'link'>('search');

  // Search tab state
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const debounceRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Link/Coords tab state
  const [rawLinkInput, setRawLinkInput] = useState('');
  const [customName, setCustomName] = useState('');
  const [customLocalName, setCustomLocalName] = useState('');
  const [customCategory, setCustomCategory] =
    useState<PlaceCategory>('attraction');

  // Target day for quick "+ Day X" buttons
  const defaultTargetDay = useMemo(() => {
    if (selectedDayId !== 'all') {
      return trip.days.find((d) => d.id === selectedDayId) ?? trip.days[0];
    }
    return trip.days[0];
  }, [selectedDayId, trip.days]);

  const parsedLink = useMemo(
    () => parseLocationInput(rawLinkInput),
    [rawLinkInput]
  );

  // Auto-fill name when a new Google Maps URL with /place/... is pasted
  useEffect(() => {
    if (parsedLink.ok && parsedLink.suggestedName) {
      setCustomName(parsedLink.suggestedName);
    }
  }, [parsedLink]);

  const executeSearch = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setResults([]);
      setSearchError('');
      setSearching(false);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setSearchError('');

    try {
      const items = await searchPlaces(trimmed, {
        signal: controller.signal,
        biasCenter: mapCenter,
        geoapifyApiKey,
      });
      setResults(items);
      if (items.length === 0) {
        setSearchError('未找到匹配地点，可换个关键词或用「链接/坐标」直达添加');
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setSearchError((err as Error).message || '搜索失败，请稍后重试');
      setResults([]);
    } finally {
      if (!controller.signal.aborted) {
        setSearching(false);
      }
    }
  };

  // Strict 500ms debounce on typing
  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (!val.trim()) {
      abortRef.current?.abort();
      setResults([]);
      setSearchError('');
      setSearching(false);
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      executeSearch(val);
    }, 500);
  };

  // Immediate trigger on Enter (cancels pending debounce)
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (debounceRef.current) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      executeSearch(query);
    }
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const handleAddFromSearch = (item: SearchResultItem, targetId: string) => {
    addPlace(targetId, {
      name: item.name,
      localName: item.localName || item.address,
      lat: item.lat,
      lng: item.lng,
      category: item.category,
      stayMinutes: 60,
      openingHoursNote: '',
      bookingStatus: 'none',
      cost: 0,
      currency: trip.baseCurrency,
      notes: item.address ? `地址参考：${item.address}` : '',
      externalUrl: '',
      isPlanB: false,
    });
  };

  const handleAddFromParsedLink = (targetId: string) => {
    if (!parsedLink.ok) return;
    const finalName =
      customName.trim() ||
      parsedLink.suggestedName ||
      `标记点 (${parsedLink.lat.toFixed(4)}, ${parsedLink.lng.toFixed(4)})`;

    addPlace(targetId, {
      name: finalName,
      localName: customLocalName.trim(),
      lat: parsedLink.lat,
      lng: parsedLink.lng,
      category: customCategory,
      stayMinutes: 60,
      openingHoursNote: '',
      bookingStatus: 'none',
      cost: 0,
      currency: trip.baseCurrency,
      notes: '',
      externalUrl: rawLinkInput.startsWith('http') ? rawLinkInput.trim() : '',
      isPlanB: false,
    });

    setRawLinkInput('');
    setCustomName('');
    setCustomLocalName('');
  };

  const { setNodeRef: setWishlistDropRef, isOver: isWishlistOver } =
    useDroppable({
      id: 'wishlist',
      data: { type: 'container', containerId: 'wishlist' },
    });

  return (
    <aside className="flex flex-col h-full bg-white border-r border-slate-200 min-h-0">
      {/* Add Place Tool Area */}
      <div className="p-3 border-b border-slate-200 bg-slate-50/70 shrink-0">
        <div className="flex items-center gap-1 mb-2.5">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${
              tab === 'search'
                ? 'bg-white text-indigo-700 shadow-xs border border-slate-200'
                : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>搜索添加</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('link')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${
              tab === 'link'
                ? 'bg-white text-indigo-700 shadow-xs border border-slate-200'
                : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>链接/坐标</span>
          </button>

          <button
            type="button"
            onClick={() => setIsPickingOnMap(!isPickingOnMap)}
            title="开启地图直接点击添加"
            className={`p-1.5 rounded-lg text-xs font-medium transition border cursor-pointer ${
              isPickingOnMap
                ? 'bg-emerald-600 text-white border-emerald-700'
                : 'bg-white text-slate-600 border-slate-200 hover:text-emerald-700 hover:border-emerald-300'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Tab 1: Photon / Geoapify Search */}
        {tab === 'search' && (
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="输入地点名搜索（500ms防抖 / 回车即搜）"
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-white rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
              />
              {searching ? (
                <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
              ) : (
                query && (
                  <button
                    type="button"
                    onClick={() => handleQueryChange('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 px-0.5">
              <span>
                引擎：
                {geoapifyApiKey ? (
                  <span className="text-emerald-600 font-medium">
                    Geoapify Autocomplete
                  </span>
                ) : (
                  <span>Photon OSM (免费免 Key)</span>
                )}
              </span>
              <span>回车可立即触发</span>
            </div>

            {searchError && (
              <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {searchError}
              </div>
            )}

            {results.length > 0 && (
              <div className="max-h-52 overflow-y-auto bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 shadow-xs">
                {results.map((item) => {
                  const cat = CATEGORY_META[item.category];
                  return (
                    <div
                      key={item.id}
                      className="p-2 hover:bg-slate-50 transition flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-slate-800 truncate">
                            {item.name}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded shrink-0 ${cat.bgClass} ${cat.textClass}`}
                          >
                            {cat.label}
                          </span>
                        </div>
                        {item.address && (
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {item.address}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {defaultTargetDay && (
                          <button
                            type="button"
                            onClick={() =>
                              handleAddFromSearch(item, defaultTargetDay.id)
                            }
                            className="px-2 py-1 rounded-md text-[11px] font-medium text-white shadow-xs transition cursor-pointer hover:opacity-90"
                            style={{ backgroundColor: defaultTargetDay.color }}
                            title={`直接加入 Day ${defaultTargetDay.dayIndex}`}
                          >
                            +D{defaultTargetDay.dayIndex}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAddFromSearch(item, 'wishlist')}
                          className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
                          title="加入待选池"
                        >
                          待选
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Direct URL / Coordinate Regex Parser */}
        {tab === 'link' && (
          <div className="space-y-2">
            <textarea
              rows={2}
              value={rawLinkInput}
              onChange={(e) => setRawLinkInput(e.target.value)}
              placeholder="粘贴 Google Maps 完整链接（含 !3d...!4d... 或 @lat,lng）或直接输入坐标如 35.6595, 139.7004"
              className="w-full px-2.5 py-1.5 text-xs bg-white rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 resize-none"
            />

            {!parsedLink.ok && parsedLink.kind === 'short_link' && (
              <div className="flex items-start gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{parsedLink.error}</span>
              </div>
            )}

            {!parsedLink.ok && parsedLink.kind === 'invalid' && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                {parsedLink.error}
              </div>
            )}

            {parsedLink.ok && (
              <div className="bg-white rounded-xl border border-emerald-200 p-2.5 space-y-2 shadow-xs">
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {parsedLink.sourceLabel}
                  </span>
                  <span className="text-slate-500 tabular-nums font-mono text-[10px]">
                    {parsedLink.lat.toFixed(6)}, {parsedLink.lng.toFixed(6)}
                  </span>
                </div>

                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="地点名称（如：东京塔）"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500"
                />

                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={customLocalName}
                    onChange={(e) => setCustomLocalName(e.target.value)}
                    placeholder="当地原名（可选）"
                    className="px-2 py-1 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                  <select
                    value={customCategory}
                    onChange={(e) =>
                      setCustomCategory(e.target.value as PlaceCategory)
                    }
                    className="px-2 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                  >
                    {(Object.keys(CATEGORY_META) as PlaceCategory[]).map(
                      (c) => (
                        <option key={c} value={c}>
                          {CATEGORY_META[c].label}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 pt-0.5">
                  {defaultTargetDay && (
                    <button
                      type="button"
                      onClick={() =>
                        handleAddFromParsedLink(defaultTargetDay.id)
                      }
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-xs font-medium text-white shadow-xs transition cursor-pointer hover:opacity-95"
                      style={{ backgroundColor: defaultTargetDay.color }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      加入 Day {defaultTargetDay.dayIndex}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleAddFromParsedLink('wishlist')}
                    className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    加入待选池
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Wishlist Header */}
      <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <Bookmark className="w-3.5 h-3.5 text-indigo-500" />
          <span>待选池 Wishlist</span>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] tabular-nums">
            {trip.wishlist.length}
          </span>
        </div>
        <span className="text-[10px] text-slate-400">可拖入任意天行程</span>
      </div>

      {/* Droppable & Sortable Wishlist Container */}
      <div
        ref={setWishlistDropRef}
        className={`flex-1 overflow-y-auto p-2.5 space-y-2 transition-colors ${
          isWishlistOver ? 'bg-indigo-50/70 ring-2 ring-inset ring-indigo-300' : ''
        }`}
      >
        <SortableContext
          items={trip.wishlist.map((p) => p.id)}
          strategy={verticalListSortingStrategy}
        >
          {trip.wishlist.length === 0 ? (
            <div className="h-32 border-2 border-dashed border-slate-200 rounded-xl flex flex-col items-center justify-center text-center px-4 text-slate-400">
              <Bookmark className="w-5 h-5 mb-1.5 opacity-50" />
              <div className="text-xs font-medium text-slate-500">
                待选池为空
              </div>
              <div className="text-[11px] mt-0.5">
                搜索、粘贴地图链接或地图点选添加，也可从右侧拖回暂存
              </div>
            </div>
          ) : (
            trip.wishlist.map((place) => (
              <PlaceCard
                key={place.id}
                place={place}
                containerId="wishlist"
                variant="wishlist"
                quickAddDay={defaultTargetDay}
              />
            ))
          )}
        </SortableContext>
      </div>
    </aside>
  );
};
