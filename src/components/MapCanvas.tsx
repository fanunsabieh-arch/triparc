import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

maplibregl.setWorkerUrl(maplibreWorkerUrl);
import {
  Layers,
  Crosshair,
  Maximize2,
  Columns2,
  Rows2,
  Plus,
  X,
  Check,
  MapPin,
} from 'lucide-react';
import { useActiveTrip, useTripStore } from '../store/useTripStore';
import {
  CATEGORY_META,
  MAP_STYLES,
  PlaceCategory,
  PlaceItem,
} from '../types/trip';
import {
  buildDayHierarchy,
  buildQuadraticBezierArc,
  getLineMidpointAndBearing,
  formatDuration,
} from '../utils/geo';

const ROUTE_SOURCE_ID = 'orbit-routes';
const ARROW_SOURCE_ID = 'orbit-arrows';
const ARROW_ICON_ID = 'orbit-arrow-sdf';

function createArrowImageData(): ImageData {
  const size = 28;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Upward-pointing sleek chevron arrow (bearing 0 = North)
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.moveTo(size / 2, 3);
  ctx.lineTo(size - 4, size - 5);
  ctx.lineTo(size / 2, size - 10);
  ctx.lineTo(4, size - 5);
  ctx.closePath();
  ctx.fill();

  return ctx.getImageData(0, 0, size, size);
}

function ensureRouteLayers(map: maplibregl.Map) {
  if (!map.hasImage(ARROW_ICON_ID)) {
    map.addImage(ARROW_ICON_ID, createArrowImageData(), { sdf: true });
  }

  if (!map.getSource(ROUTE_SOURCE_ID)) {
    map.addSource(ROUTE_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }

  if (!map.getSource(ARROW_SOURCE_ID)) {
    map.addSource(ARROW_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }

  if (!map.getLayer('orbit-routes-casing')) {
    map.addLayer({
      id: 'orbit-routes-casing',
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['!=', ['get', 'isSubRoute'], true],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#ffffff',
        'line-width': ['case', ['get', 'active'], 6.5, 4],
        'line-opacity': ['case', ['get', 'active'], 0.92, 0.25],
      },
    });
  }

  if (!map.getLayer('orbit-routes-line')) {
    map.addLayer({
      id: 'orbit-routes-line',
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['!=', ['get', 'isSubRoute'], true],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['get', 'active'], 3.5, 2.2],
        'line-opacity': ['case', ['get', 'active'], 0.95, 0.22],
      },
    });
  }

  if (!map.getLayer('orbit-routes-sub')) {
    map.addLayer({
      id: 'orbit-routes-sub',
      type: 'line',
      source: ROUTE_SOURCE_ID,
      filter: ['==', ['get', 'isSubRoute'], true],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['get', 'active'], 2.4, 1.5],
        'line-dasharray': [2, 2],
        'line-opacity': ['case', ['get', 'active'], 0.78, 0.16],
      },
    });
  }

  if (!map.getLayer('orbit-arrows-layer')) {
    map.addLayer({
      id: 'orbit-arrows-layer',
      type: 'symbol',
      source: ARROW_SOURCE_ID,
      layout: {
        'icon-image': ARROW_ICON_ID,
        'icon-size': ['case', ['get', 'active'], 0.68, 0.45],
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: {
        'icon-color': ['get', 'color'],
        'icon-halo-color': '#ffffff',
        'icon-halo-width': 1.4,
        'icon-opacity': ['case', ['get', 'active'], 0.98, 0.18],
      },
    });
  }
}

interface GeoJSONFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean>;
  geometry:
    | { type: 'LineString'; coordinates: [number, number][] }
    | { type: 'Point'; coordinates: [number, number] };
}

interface MarkerMeta {
  place: PlaceItem;
  kind: 'day-main' | 'day-child' | 'day-planb' | 'wishlist';
  dayId?: string;
  dayIndex?: number;
  dayColor?: string;
  seqLabel?: string;
  parentName?: string;
  active: boolean;
}

export const MapCanvas: React.FC<{
  onMapCenterChange?: (center: { lat: number; lng: number }) => void;
}> = ({ onMapCenterChange }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef(false);
  const currentStyleUrlRef = useRef<string>('');
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const markerMetaRef = useRef<Map<string, MarkerMeta>>(new Map());
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const pickMarkerRef = useRef<maplibregl.Marker | null>(null);

  const trip = useActiveTrip();

  const mapStyle = useTripStore((s) => s.mapStyle);
  const setMapStyle = useTripStore((s) => s.setMapStyle);
  const layoutMode = useTripStore((s) => s.layoutMode);
  const setLayoutMode = useTripStore((s) => s.setLayoutMode);
  const selectedDayId = useTripStore((s) => s.selectedDayId);
  const setSelectedDayId = useTripStore((s) => s.setSelectedDayId);
  const selectedPlaceId = useTripStore((s) => s.selectedPlaceId);
  const selectPlaceFromMap = useTripStore((s) => s.selectPlaceFromMap);
  const openPlaceDetail = useTripStore((s) => s.openPlaceDetail);
  const moveWishlistToDay = useTripStore((s) => s.moveWishlistToDay);
  const togglePlanB = useTripStore((s) => s.togglePlanB);
  const addDay = useTripStore((s) => s.addDay);
  const addPlace = useTripStore((s) => s.addPlace);
  const isPickingOnMap = useTripStore((s) => s.isPickingOnMap);
  const setIsPickingOnMap = useTripStore((s) => s.setIsPickingOnMap);
  const pendingMapPick = useTripStore((s) => s.pendingMapPick);
  const setPendingMapPick = useTripStore((s) => s.setPendingMapPick);
  const flyToRequest = useTripStore((s) => s.flyToRequest);
  const fitBoundsNonce = useTripStore((s) => s.fitBoundsNonce);
  const triggerFitBounds = useTripStore((s) => s.triggerFitBounds);

  // Quick-add form state when picking on map
  const [pickName, setPickName] = useState('');
  const [pickLocalName, setPickLocalName] = useState('');
  const [pickCategory, setPickCategory] = useState<PlaceCategory>('attraction');
  const [pickTarget, setPickTarget] = useState<string>('wishlist');

  const isPickingRef = useRef(isPickingOnMap);
  isPickingRef.current = isPickingOnMap;

  const selectedDayRef = useRef(selectedDayId);
  selectedDayRef.current = selectedDayId;

  const tripRef = useRef(trip);
  tripRef.current = trip;

  const onMapCenterChangeRef = useRef(onMapCenterChange);
  onMapCenterChangeRef.current = onMapCenterChange;

  // Update default target whenever selectedDayId changes
  useEffect(() => {
    if (selectedDayId !== 'all') {
      setPickTarget(selectedDayId);
    } else if (trip.days[0]) {
      setPickTarget(trip.days[0].id);
    }
  }, [selectedDayId, trip.days]);

  // Escape key cancels map pick mode
  useEffect(() => {
    if (!isPickingOnMap) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPickingOnMap(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPickingOnMap, setIsPickingOnMap]);

  // Build popup DOM cleanly (no innerHTML injection)
  const openPopupForMeta = (meta: MarkerMeta) => {
    const map = mapRef.current;
    if (!map) return;

    if (popupRef.current) {
      popupRef.current.remove();
    }

    const { place } = meta;
    const cat = CATEGORY_META[place.category];
    const currentTrip = tripRef.current;
    const targetDayForWishlist =
      selectedDayRef.current !== 'all'
        ? currentTrip.days.find((d) => d.id === selectedDayRef.current) ??
          currentTrip.days[0]
        : currentTrip.days[0];

    const root = document.createElement('div');
    root.className = 'p-3 min-w-[220px] max-w-[265px] bg-white text-slate-800';

    const topRow = document.createElement('div');
    topRow.className = 'flex items-center gap-1.5 mb-1.5 pr-4 flex-wrap';

    const tag = document.createElement('span');
    tag.className =
      'inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold';
    if (meta.kind === 'day-main') {
      tag.style.backgroundColor = `${meta.dayColor}18`;
      tag.style.color = meta.dayColor || '#4F46E5';
      tag.textContent = `Day ${meta.dayIndex} · #${meta.seqLabel}`;
    } else if (meta.kind === 'day-child') {
      tag.style.backgroundColor = '#ffffff';
      tag.style.color = meta.dayColor || '#4F46E5';
      tag.style.border = `1.5px solid ${meta.dayColor || '#4F46E5'}`;
      tag.textContent = meta.parentName
        ? `Day ${meta.dayIndex} · #${meta.seqLabel}（属 ${meta.parentName}）`
        : `Day ${meta.dayIndex} · #${meta.seqLabel}`;
    } else if (meta.kind === 'day-planb') {
      tag.style.backgroundColor = '#F1F5F9';
      tag.style.color = '#475569';
      tag.style.border = `1px dashed ${meta.dayColor || '#64748B'}`;
      tag.textContent = `Day ${meta.dayIndex} · 备选 Plan B`;
    } else {
      tag.style.backgroundColor = '#F1F5F9';
      tag.style.color = '#475569';
      tag.textContent = '待选池';
    }
    topRow.appendChild(tag);

    const catTag = document.createElement('span');
    catTag.className = 'text-[11px] px-1.5 py-0.5 rounded font-medium';
    catTag.style.backgroundColor = `${cat.color}15`;
    catTag.style.color = cat.color;
    catTag.textContent = cat.label;
    topRow.appendChild(catTag);
    root.appendChild(topRow);

    const titleEl = document.createElement('div');
    titleEl.className = 'font-semibold text-sm text-slate-900 leading-snug';
    titleEl.textContent = place.name;
    root.appendChild(titleEl);

    if (place.localName) {
      const localEl = document.createElement('div');
      localEl.className = 'text-xs text-slate-500 mt-0.5 truncate';
      localEl.textContent = place.localName;
      root.appendChild(localEl);
    }

    const metaRow = document.createElement('div');
    metaRow.className = 'text-[11px] text-slate-500 mt-1.5 flex items-center gap-2';
    metaRow.textContent = `停留 ${formatDuration(place.stayMinutes)}`;
    if (place.openingHoursNote) {
      metaRow.textContent += ` · ${place.openingHoursNote.slice(0, 22)}${
        place.openingHoursNote.length > 22 ? '…' : ''
      }`;
    }
    root.appendChild(metaRow);

    const btnRow = document.createElement('div');
    btnRow.className = 'mt-2.5 flex items-center gap-1.5';

    if (meta.kind === 'wishlist' && targetDayForWishlist) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className =
        'flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white transition cursor-pointer';
      addBtn.style.backgroundColor = targetDayForWishlist.color;
      addBtn.textContent = `加入 Day ${targetDayForWishlist.dayIndex}`;
      addBtn.onclick = () => {
        moveWishlistToDay(place.id, targetDayForWishlist.id);
        popupRef.current?.remove();
      };
      btnRow.appendChild(addBtn);
    }

    if (meta.kind === 'day-planb') {
      const promoteBtn = document.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.className =
        'flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-700 text-white transition cursor-pointer';
      promoteBtn.textContent = '转为主行程';
      promoteBtn.onclick = () => {
        togglePlanB(place.id);
        popupRef.current?.remove();
      };
      btnRow.appendChild(promoteBtn);
    }

    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className =
      'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition cursor-pointer';
    detailBtn.textContent = '查看详情';
    detailBtn.onclick = () => {
      popupRef.current?.remove();
      openPlaceDetail(place.id);
    };
    btnRow.appendChild(detailBtn);

    root.appendChild(btnRow);

    const popup = new maplibregl.Popup({
      offset: meta.kind === 'wishlist' ? 12 : 18,
      closeButton: true,
      closeOnClick: false,
      maxWidth: '280px',
    })
      .setLngLat([place.lng, place.lat])
      .setDOMContent(root)
      .addTo(map);

    popupRef.current = popup;
  };

  // Sync routes & arrows GeoJSON onto MapLibre sources
  const syncRouteGeoJson = () => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    ensureRouteLayers(map);

    const currentTrip = tripRef.current;
    const activeFilter = selectedDayRef.current;

    const inactiveRouteFeatures: GeoJSONFeature[] = [];
    const activeRouteFeatures: GeoJSONFeature[] = [];
    const inactiveArrowFeatures: GeoJSONFeature[] = [];
    const activeArrowFeatures: GeoJSONFeature[] = [];

    currentTrip.days.forEach((day) => {
      const isActive = activeFilter === 'all' || activeFilter === day.id;
      const hierarchy = buildDayHierarchy(day.items);
      const mainItems = hierarchy.topLevelMain;

      // Primary route arcs between top-level main stops
      for (let i = 0; i < mainItems.length - 1; i++) {
        const from = mainItems[i];
        const to = mainItems[i + 1];

        const cachedRoute =
          from.transitToNext?.routeGeoJson &&
          from.transitToNext.routeTargetId === to.id
            ? from.transitToNext.routeGeoJson
            : null;

        let coords: [number, number][];
        let midpoint: [number, number];
        let midBearing: number;

        if (cachedRoute && cachedRoute.coordinates.length >= 2) {
          coords = cachedRoute.coordinates;
          const mid = getLineMidpointAndBearing(coords);
          midpoint = mid.midpoint;
          midBearing = mid.midBearing;
        } else {
          const arc = buildQuadraticBezierArc(
            [from.lng, from.lat],
            [to.lng, to.lat],
            36,
            0.18
          );
          coords = arc.coordinates;
          midpoint = arc.midpoint;
          midBearing = arc.midBearing;
        }

        const routeFeature: GeoJSONFeature = {
          type: 'Feature',
          properties: {
            dayId: day.id,
            color: day.color,
            active: isActive,
            isRealRoute: Boolean(cachedRoute),
            isSubRoute: false,
          },
          geometry: {
            type: 'LineString',
            coordinates: coords,
          },
        };

        const arrowFeature: GeoJSONFeature = {
          type: 'Feature',
          properties: {
            dayId: day.id,
            color: day.color,
            active: isActive,
            bearing: midBearing,
          },
          geometry: {
            type: 'Point',
            coordinates: midpoint,
          },
        };

        if (isActive) {
          activeRouteFeatures.push(routeFeature);
          activeArrowFeatures.push(arrowFeature);
        } else {
          inactiveRouteFeatures.push(routeFeature);
          inactiveArrowFeatures.push(arrowFeature);
        }
      }

      // Dashed sub-route arcs connecting each parent -> child1 -> child2 ...
      hierarchy.childrenByParent.forEach((kids, parentId) => {
        const parent = mainItems.find((p) => p.id === parentId);
        if (!parent || kids.length === 0) return;
        const chain = [parent, ...kids];
        for (let j = 0; j < chain.length - 1; j++) {
          const a = chain[j];
          const b = chain[j + 1];
          const arc = buildQuadraticBezierArc(
            [a.lng, a.lat],
            [b.lng, b.lat],
            20,
            0.12
          );
          const subFeature: GeoJSONFeature = {
            type: 'Feature',
            properties: {
              dayId: day.id,
              color: day.color,
              active: isActive,
              isSubRoute: true,
            },
            geometry: {
              type: 'LineString',
              coordinates: arc.coordinates,
            },
          };
          if (isActive) {
            activeRouteFeatures.push(subFeature);
          } else {
            inactiveRouteFeatures.push(subFeature);
          }
        }
      });
    });

    const routeSource = map.getSource(ROUTE_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    routeSource?.setData({
      type: 'FeatureCollection',
      features: [...inactiveRouteFeatures, ...activeRouteFeatures],
    });

    const arrowSource = map.getSource(ARROW_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    arrowSource?.setData({
      type: 'FeatureCollection',
      features: [...inactiveArrowFeatures, ...activeArrowFeatures],
    });
  };

  // Fit bounds helper
  const runFitBounds = (animate = true) => {
    const map = mapRef.current;
    if (!map) return;

    const currentTrip = tripRef.current;
    const activeFilter = selectedDayRef.current;

    let points: { lat: number; lng: number }[] = [];
    if (activeFilter !== 'all') {
      const targetDay = currentTrip.days.find((d) => d.id === activeFilter);
      if (targetDay && targetDay.items.length > 0) {
        points = targetDay.items.map((p) => ({ lat: p.lat, lng: p.lng }));
      }
    }

    if (points.length === 0) {
      currentTrip.days.forEach((d) =>
        d.items.forEach((p) => points.push({ lat: p.lat, lng: p.lng }))
      );
      if (points.length === 0) {
        currentTrip.wishlist.forEach((p) =>
          points.push({ lat: p.lat, lng: p.lng })
        );
      }
    }

    if (points.length === 0) return;

    if (points.length === 1) {
      map.flyTo({
        center: [points[0].lng, points[0].lat],
        zoom: 14.2,
        duration: animate ? 650 : 0,
      });
      return;
    }

    const bounds = new maplibregl.LngLatBounds();
    points.forEach((p) => bounds.extend([p.lng, p.lat]));
    map.fitBounds(bounds, {
      padding: { top: 68, bottom: 48, left: 56, right: 56 },
      maxZoom: 14.5,
      duration: animate ? 700 : 0,
    });
  };

  // 1. Mount MapLibre GL instance
  useEffect(() => {
    if (!containerRef.current) return;

    const initialStyleUrl = MAP_STYLES[mapStyle].url;
    currentStyleUrlRef.current = initialStyleUrl;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyleUrl,
      center: [139.75, 35.68],
      zoom: 11.4,
      attributionControl: { compact: true },
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      'bottom-right'
    );

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      ensureRouteLayers(map);
      syncRouteGeoJson();
    });

    map.on('load', () => {
      styleLoadedRef.current = true;
      ensureRouteLayers(map);
      syncRouteGeoJson();
      runFitBounds(false);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      onMapCenterChangeRef.current?.({ lat: c.lat, lng: c.lng });
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (!isPickingRef.current) return;
      const lat = Number(e.lngLat.lat.toFixed(6));
      const lng = Number(e.lngLat.lng.toFixed(6));
      setPendingMapPick({ lat, lng });
      setPickName('');
      setPickLocalName('');
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(containerRef.current);

    mapRef.current = map;

    return () => {
      ro.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      popupRef.current?.remove();
      pickMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      styleLoadedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Switch basemap style cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextUrl = MAP_STYLES[mapStyle].url;
    if (currentStyleUrlRef.current === nextUrl) return;
    currentStyleUrlRef.current = nextUrl;
    styleLoadedRef.current = false;
    map.setStyle(nextUrl);
  }, [mapStyle]);

  // 3. Sync cursor when picking on map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = isPickingOnMap ? 'crosshair' : '';
  }, [isPickingOnMap]);

  // 4. Sync temporary pick marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickMarkerRef.current) {
      pickMarkerRef.current.remove();
      pickMarkerRef.current = null;
    }

    if (pendingMapPick) {
      const wrapper = document.createElement('div');
      const inner = document.createElement('div');
      inner.className =
        'w-7 h-7 rounded-full bg-emerald-500 border-[3px] border-white shadow-lg flex items-center justify-center text-white orbit-marker-pulse';
      inner.innerHTML =
        '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
      wrapper.appendChild(inner);

      pickMarkerRef.current = new maplibregl.Marker({
        element: wrapper,
        anchor: 'center',
      })
        .setLngLat([pendingMapPick.lng, pendingMapPick.lat])
        .addTo(map);
    }
  }, [pendingMapPick]);

  // 5. Sync routes and DOM markers whenever trip data / day filter / selection changes
  useEffect(() => {
    syncRouteGeoJson();

    const map = mapRef.current;
    if (!map) return;

    const desiredMetas: MarkerMeta[] = [];

    // Wishlist dots first (lower z-index)
    trip.wishlist.forEach((place) => {
      desiredMetas.push({
        place,
        kind: 'wishlist',
        active: true,
      });
    });

    // Day markers (inactive days first, active day on top)
    const sortedDays = [...trip.days].sort((a, b) => {
      const aAct = selectedDayId === 'all' || selectedDayId === a.id ? 1 : 0;
      const bAct = selectedDayId === 'all' || selectedDayId === b.id ? 1 : 0;
      return aAct - bAct;
    });

    sortedDays.forEach((day) => {
      const isActive = selectedDayId === 'all' || selectedDayId === day.id;
      const hierarchy = buildDayHierarchy(day.items);
      day.items.forEach((place) => {
        if (place.isPlanB) {
          desiredMetas.push({
            place,
            kind: 'day-planb',
            dayId: day.id,
            dayIndex: day.dayIndex,
            dayColor: day.color,
            active: isActive,
          });
        } else {
          const parent = hierarchy.parentById.get(place.id);
          const seqLabel = hierarchy.seqLabelById.get(place.id) ?? '';
          desiredMetas.push({
            place,
            kind: parent ? 'day-child' : 'day-main',
            dayId: day.id,
            dayIndex: day.dayIndex,
            dayColor: day.color,
            seqLabel,
            parentName: parent?.name,
            active: isActive,
          });
        }
      });
    });

    const desiredIds = new Set(desiredMetas.map((m) => m.place.id));
    markerMetaRef.current.clear();
    desiredMetas.forEach((m) => markerMetaRef.current.set(m.place.id, m));

    // Remove stale markers
    markersRef.current.forEach((marker, id) => {
      if (!desiredIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    });

    // Upsert markers in place (keep MapLibre's outer wrapper class untouched so position:absolute & transform stay intact)
    desiredMetas.forEach((meta) => {
      const { place } = meta;
      const isSelected = selectedPlaceId === place.id;
      let marker = markersRef.current.get(place.id);
      let wrapper: HTMLDivElement;
      let el: HTMLDivElement;

      if (!marker) {
        wrapper = document.createElement('div');
        el = document.createElement('div');
        el.dataset.placeId = place.id;
        el.addEventListener('click', (evt) => {
          if (isPickingRef.current) return;
          evt.stopPropagation();
          const latestMeta = markerMetaRef.current.get(place.id);
          if (!latestMeta) return;
          selectPlaceFromMap(place.id);
          openPopupForMeta(latestMeta);
        });
        wrapper.appendChild(el);
        marker = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
          .setLngLat([place.lng, place.lat])
          .addTo(map);
        markersRef.current.set(place.id, marker);
      } else {
        wrapper = marker.getElement() as HTMLDivElement;
        el = wrapper.firstElementChild as HTMLDivElement;
        marker.setLngLat([place.lng, place.lat]);
      }

      // Style inner marker badge cleanly without touching MapLibre's outer .maplibregl-marker wrapper
      el.className = `orbit-marker ${isSelected ? 'orbit-marker-selected' : ''}`;
      el.dataset.seqLabel = meta.seqLabel ?? '';
      el.title =
        meta.kind === 'day-main'
          ? `Day ${meta.dayIndex} #${meta.seqLabel} ${place.name}`
          : meta.kind === 'day-child'
            ? `Day ${meta.dayIndex} #${meta.seqLabel} ${place.name}${meta.parentName ? `（属 ${meta.parentName}）` : ''}`
            : meta.kind === 'day-planb'
              ? `Day ${meta.dayIndex} 备选 · ${place.name}`
              : `待选池 · ${place.name}`;

      if (meta.kind === 'day-main') {
        const size = meta.active ? (isSelected ? 32 : 28) : 22;
        el.style.width = `${size}px`;
        el.style.minWidth = '';
        el.style.padding = '';
        el.style.height = `${size}px`;
        el.style.borderRadius = '9999px';
        el.style.backgroundColor = meta.dayColor || '#4F46E5';
        el.style.color = '#ffffff';
        el.style.fontWeight = '700';
        el.style.fontSize = meta.active ? '12px' : '10px';
        el.style.border = '2.5px solid #ffffff';
        el.style.opacity = meta.active ? '1' : '0.26';
        el.style.boxShadow = isSelected
          ? `0 0 0 4px ${meta.dayColor}40, 0 4px 12px rgba(15,23,42,0.32)`
          : '0 2px 8px rgba(15,23,42,0.28)';
        wrapper.style.zIndex = isSelected ? '40' : meta.active ? '22' : '5';
        el.textContent = meta.seqLabel || '';
      } else if (meta.kind === 'day-child') {
        const height = meta.active ? (isSelected ? 26 : 22) : 18;
        el.style.width = 'auto';
        el.style.minWidth = meta.active ? '32px' : '26px';
        el.style.padding = '0 6px';
        el.style.height = `${height}px`;
        el.style.borderRadius = '9999px';
        el.style.backgroundColor = '#ffffff';
        el.style.color = meta.dayColor || '#4F46E5';
        el.style.fontWeight = '700';
        el.style.fontSize = meta.active ? '10.5px' : '9px';
        el.style.whiteSpace = 'nowrap';
        el.style.border = `2px solid ${meta.dayColor || '#4F46E5'}`;
        el.style.opacity = meta.active ? '0.98' : '0.24';
        el.style.boxShadow = isSelected
          ? `0 0 0 4px ${meta.dayColor}38, 0 3px 10px rgba(15,23,42,0.25)`
          : '0 2px 6px rgba(15,23,42,0.2)';
        wrapper.style.zIndex = isSelected ? '38' : meta.active ? '18' : '4';
        el.textContent = meta.seqLabel || '';
      } else if (meta.kind === 'day-planb') {
        const size = isSelected ? 29 : 25;
        el.style.width = `${size}px`;
        el.style.minWidth = '';
        el.style.padding = '';
        el.style.height = `${size}px`;
        el.style.borderRadius = '9999px';
        el.style.backgroundColor = 'rgba(255, 255, 255, 0.92)';
        el.style.color = meta.dayColor || '#475569';
        el.style.fontWeight = '700';
        el.style.fontSize = '11px';
        el.style.border = `2px dashed ${meta.dayColor || '#64748B'}`;
        el.style.opacity = meta.active ? '0.78' : '0.22';
        el.style.boxShadow = '0 2px 6px rgba(15,23,42,0.16)';
        wrapper.style.zIndex = isSelected ? '35' : meta.active ? '14' : '4';
        el.textContent = 'B';
      } else {
        const catColor = CATEGORY_META[place.category].color;
        const size = isSelected ? 20 : 15;
        el.style.width = `${size}px`;
        el.style.minWidth = '';
        el.style.padding = '';
        el.style.height = `${size}px`;
        el.style.borderRadius = '9999px';
        el.style.backgroundColor = catColor;
        el.style.color = '#ffffff';
        el.style.border = '2.5px solid #ffffff';
        el.style.opacity = isSelected ? '1' : '0.88';
        el.style.boxShadow = isSelected
          ? `0 0 0 4px ${catColor}40, 0 2px 8px rgba(15,23,42,0.28)`
          : '0 1px 5px rgba(15,23,42,0.25)';
        wrapper.style.zIndex = isSelected ? '32' : '10';
        el.textContent = '';
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip, selectedDayId, selectedPlaceId]);

  // 6. FitBounds on filter / trip change / manual refocus
  useEffect(() => {
    if (!mapRef.current) return;
    runFitBounds(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitBoundsNonce]);

  // 7. FlyTo when user selects a card in the workspace list
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    map.flyTo({
      center: [flyToRequest.lng, flyToRequest.lat],
      zoom: Math.max(map.getZoom(), flyToRequest.zoom ?? 14.3),
      duration: 650,
    });
    if (selectedPlaceId) {
      const meta = markerMetaRef.current.get(selectedPlaceId);
      if (meta) openPopupForMeta(meta);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToRequest]);

  const handleConfirmMapPick = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMapPick || !pickName.trim()) return;
    addPlace(pickTarget, {
      name: pickName.trim(),
      localName: pickLocalName.trim(),
      lat: pendingMapPick.lat,
      lng: pendingMapPick.lng,
      category: pickCategory,
      stayMinutes: 60,
      openingHoursNote: '',
      bookingStatus: 'none',
      cost: 0,
      currency: trip.baseCurrency,
      notes: '',
      externalUrl: '',
      isPlanB: false,
    });
    setPendingMapPick(null);
    setIsPickingOnMap(false);
    setPickName('');
    setPickLocalName('');
  };

  return (
    <div className="relative w-full h-full bg-slate-100 select-none overflow-hidden">
      {/* Native MapLibre GL Container */}
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left: Day Filter Bar */}
      <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-10 flex items-center gap-1.5 max-w-[calc(100%-64px)] sm:max-w-[65%] pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-1 bg-white/92 backdrop-blur-md p-1 rounded-xl shadow-md border border-slate-200/80 overflow-x-auto no-scrollbar max-w-full">
          <button
            type="button"
            onClick={() => setSelectedDayId('all')}
            className={`px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium transition whitespace-nowrap cursor-pointer ${
              selectedDayId === 'all'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <span className="sm:hidden">全部</span>
            <span className="hidden sm:inline">全部天数</span>
          </button>

          {trip.days.map((day) => {
            const active = selectedDayId === day.id;
            const mainCount = day.items.filter((i) => !i.isPlanB).length;
            return (
              <button
                key={day.id}
                type="button"
                onClick={() => setSelectedDayId(day.id)}
                className={`px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
                  active
                    ? 'text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
                style={active ? { backgroundColor: day.color } : undefined}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? '#ffffff' : day.color }}
                />
                <span className="sm:hidden">D{day.dayIndex}</span>
                <span className="hidden sm:inline">Day {day.dayIndex}</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    active ? 'text-white/85' : 'text-slate-400'
                  }`}
                >
                  {mainCount}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => addDay()}
            title="新增一天"
            className="p-1 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Top-Right: Map Utility Controls (32px square icons on phone matching top-left pill height) */}
      <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
        <button
          type="button"
          onClick={() => setIsPickingOnMap(!isPickingOnMap)}
          className={`flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-medium shadow-md border transition backdrop-blur-md cursor-pointer ${
            isPickingOnMap
              ? 'bg-emerald-600 text-white border-emerald-700'
              : 'bg-white/92 text-slate-700 border-slate-200/80 hover:bg-white'
          }`}
          title="在地图上点击任意位置快速添加地点"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {isPickingOnMap ? '选点中…' : '地图选点'}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setMapStyle(mapStyle === 'liberty' ? 'positron' : 'liberty')
          }
          className="flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-medium bg-white/92 hover:bg-white text-slate-700 shadow-md border border-slate-200/80 transition backdrop-blur-md cursor-pointer"
          title="切换底图风格（Liberty 立体 / Positron 浅色极简）"
        >
          <Layers className="w-3.5 h-3.5 text-indigo-600" />
          <span className="hidden md:inline">{MAP_STYLES[mapStyle].label}</span>
        </button>

        <button
          type="button"
          onClick={() => triggerFitBounds()}
          className="flex items-center justify-center w-8 h-8 sm:w-auto sm:h-auto sm:p-1.5 rounded-xl bg-white/92 hover:bg-white text-slate-700 shadow-md border border-slate-200/80 transition backdrop-blur-md cursor-pointer"
          title="缩放聚焦当前视图所有地点"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() =>
            setLayoutMode(layoutMode === 'vertical' ? 'horizontal' : 'vertical')
          }
          className="hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/92 hover:bg-white text-slate-700 shadow-md border border-slate-200/80 transition backdrop-blur-md cursor-pointer"
          title={
            layoutMode === 'vertical' ? '切换为左右分栏' : '切换为上下分栏'
          }
        >
          {layoutMode === 'vertical' ? (
            <>
              <Columns2 className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden lg:inline">左右分栏</span>
            </>
          ) : (
            <>
              <Rows2 className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden lg:inline">上下分栏</span>
            </>
          )}
        </button>
      </div>

      {/* Picking mode helper banner */}
      {isPickingOnMap && !pendingMapPick && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-emerald-600 text-white px-3.5 py-1.5 rounded-full shadow-lg text-xs font-medium">
          <MapPin className="w-3.5 h-3.5 animate-bounce" />
          <span>点击地图任意位置落点添加地点（按 Esc 退出）</span>
          <button
            type="button"
            onClick={() => setIsPickingOnMap(false)}
            className="ml-1 p-0.5 rounded-full hover:bg-emerald-500 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick-add modal popover after clicking on map */}
      {pendingMapPick && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-[340px] max-w-[92%] bg-white rounded-2xl shadow-2xl border border-slate-200 p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              地图选点添加
              <span className="text-[11px] font-normal text-slate-400 tabular-nums">
                ({pendingMapPick.lat.toFixed(4)}, {pendingMapPick.lng.toFixed(4)})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPendingMapPick(null)}
              className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <form onSubmit={handleConfirmMapPick} className="space-y-2">
            <input
              type="text"
              autoFocus
              required
              value={pickName}
              onChange={(e) => setPickName(e.target.value)}
              placeholder="地点名称（必填，如：东京塔）"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
            <input
              type="text"
              value={pickLocalName}
              onChange={(e) => setPickLocalName(e.target.value)}
              placeholder="当地原名/地址（可选，方便打车）"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={pickCategory}
                onChange={(e) =>
                  setPickCategory(e.target.value as PlaceCategory)
                }
                className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-indigo-500"
              >
                {(Object.keys(CATEGORY_META) as PlaceCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    分类：{CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
              <select
                value={pickTarget}
                onChange={(e) => setPickTarget(e.target.value)}
                className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-indigo-500"
              >
                <option value="wishlist">加入：待选池</option>
                {trip.days.map((d) => (
                  <option key={d.id} value={d.id}>
                    加入：Day {d.dayIndex}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingMapPick(null)}
                className="px-3 py-1.5 text-xs rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                重选位置
              </button>
              <button
                type="submit"
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                确认落点
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Subtle Bottom-Left Legend */}
      <div className="absolute bottom-3 left-3 z-10 hidden sm:flex items-center gap-3 bg-white/85 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-slate-200/70 text-[11px] text-slate-600 shadow-sm pointer-events-none">
        <span className="flex items-center gap-1">
          <span className="w-3.5 h-3.5 rounded-full bg-indigo-600 text-white text-[9px] font-bold inline-flex items-center justify-center">
            1
          </span>
          主行程顺序
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3.5 h-3.5 rounded-full border border-dashed border-indigo-600 text-indigo-600 text-[9px] font-bold inline-flex items-center justify-center bg-white">
            B
          </span>
          备选 Plan B
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-orange-500 border border-white shadow-xs inline-block" />
          待选池
        </span>
      </div>
    </div>
  );
};
