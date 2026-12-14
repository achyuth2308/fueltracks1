import React, { useEffect, useState, useRef, useCallback } from 'react';
import { MapContainer, TileLayer, Polyline, CircleMarker, Popup, Marker, useMap } from 'react-leaflet';
import { useLocation } from 'react-router-dom';
import L from 'leaflet';
import { createTopDownVehicleIcon } from '../../utils/markerUtils';
import { getRoutePointFuelMeters } from '../../utils/tankUtils';
import { getFuelDisplayMode } from '../../utils/licenseUtils';
import { formatSpeed } from '../../utils/formatUtils';
import { snapRouteGaps } from '../../api/vehicleApi';
import { formatLocalTime } from '../../utils/dateUtils';
import LocationDisplay from '../ui/LocationDisplay';
import { useProfile } from '../../modules/profile/hooks/useProfile';
// removed GoogleMutantLayer

// Validate coordinate is within India's geographic bounding box
const isValidCoord = (lat, lng) => {
  const la = parseFloat(lat);
  const lo = parseFloat(lng);
  return !isNaN(la) && !isNaN(lo) &&
    la > 6.5 && la < 37.5 &&
    lo > 68.0 && lo < 98.0;
};

const getShiftedMapCenter = (map, lat, lng, zoomLevel, rightPanelWidth = 0, isStoppageOpen = false, leftPanelWidth = 0) => {
  const mapSize = map.getSize();
  const isDesktop = typeof window === 'undefined' || window.innerWidth >= 768;
  const activeLeft = isDesktop ? leftPanelWidth : 0;
  const effectiveRight = Math.min(rightPanelWidth, Math.max(0, mapSize.x - 260));
  const leftClear = activeLeft > 0
    ? Math.min(activeLeft, Math.max(0, mapSize.x - effectiveRight - 220))
    : (isStoppageOpen ? Math.min(215, Math.max(0, mapSize.x - effectiveRight - 220)) : 0);
  const shiftX = (effectiveRight - leftClear) / 2;
  const shiftY = isStoppageOpen && activeLeft > 0 ? -85 : -30;
  const projected = map.project([lat, lng], zoomLevel);
  return map.unproject(L.point(projected.x + shiftX, projected.y + shiftY), zoomLevel);
};

// Recenter Map initially or when paused / row-clicked (keeps map steady during playback so the vehicle moves)
const RecenterMap = ({ activePoint, points, isPlaying, rightPanelWidth = 0, leftPanelWidth = 0, isStoppageOpen = false }) => {
  const map = useMap();
  const prevRightRef = useRef(rightPanelWidth);
  const prevLeftRef = useRef(leftPanelWidth);
  const prevStopRef = useRef(isStoppageOpen);
  const hasCenteredInitialRef = useRef(false);

  useEffect(() => {
    const targetPoint = (activePoint && activePoint.lat && activePoint.lng && isValidCoord(activePoint.lat, activePoint.lng))
      ? activePoint
      : (points && points.length > 0 && isValidCoord(points[0].lat, points[0].lng) ? points[0] : null);

    if (!targetPoint) {
      prevRightRef.current = rightPanelWidth;
      prevLeftRef.current = leftPanelWidth;
      prevStopRef.current = isStoppageOpen;
      return;
    }

    const lat = parseFloat(targetPoint.lat);
    const lng = parseFloat(targetPoint.lng);
    const currentZoom = map.getZoom();
    const targetZoom = 16;
    const panelToggled = rightPanelWidth !== prevRightRef.current || leftPanelWidth !== prevLeftRef.current || isStoppageOpen !== prevStopRef.current;
    prevRightRef.current = rightPanelWidth;
    prevLeftRef.current = leftPanelWidth;
    prevStopRef.current = isStoppageOpen;

    // Once centered, keep the map completely steady while playing so the vehicle visibly drives across the map
    if (isPlaying && hasCenteredInitialRef.current && !panelToggled) {
      return;
    }

    // Do not drag map unnecessarily if vehicle is already comfortably inside the open viewport
    if (hasCenteredInitialRef.current && !panelToggled) {
      const pt = map.latLngToContainerPoint([lat, lng]);
      const sz = map.getSize();
      const isDesktop = typeof window === 'undefined' || window.innerWidth >= 768;
      const activeLeft = isDesktop ? leftPanelWidth : 0;
      const leftPad = (activeLeft > 0 ? activeLeft : (isStoppageOpen ? 215 : 10)) + 30;
      const rightPad = sz.x - Math.min(rightPanelWidth, Math.max(0, sz.x - 240)) - 30;
      if (pt.x >= leftPad && pt.x <= rightPad && pt.y >= 30 && pt.y <= sz.y - 110) {
        return;
      }
    }

    const nextZoom = hasCenteredInitialRef.current ? currentZoom : Math.min(Math.max(currentZoom, targetZoom), 17);
    hasCenteredInitialRef.current = true;
    map.setView(
      getShiftedMapCenter(map, lat, lng, nextZoom, rightPanelWidth, isStoppageOpen, leftPanelWidth),
      nextZoom,
      { animate: true, duration: 0.4 }
    );
  }, [activePoint, points, isPlaying, map, rightPanelWidth, leftPanelWidth, isStoppageOpen]);

  return null;
};

// Fix Leaflet resize bug when flex container changes size
const MapResizer = () => {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (map && map.getContainer()) {
        try {
          map.invalidateSize();
        } catch (e) {
          console.warn('Map resize adjustment failed:', e.message);
        }
      }
    });
    const container = map.getContainer();
    if (container) {
      observer.observe(container);
    }
    return () => {
      observer.disconnect();
    };
  }, [map]);
  return null;
};

// Map speed to a gradient color
const getSpeedColor = (speed) => {
  if (speed > 65) return '#ef4444'; // red-500
  if (speed > 30) return '#f59e0b'; // amber-500
  return '#22c55e'; // green-500
};

const formatDuration = (ms) => {
  if (ms < 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);

  return parts.join(' ');
};

const calcGeoBearing = (lat1, lng1, lat2, lng2) => {
  const rad = Math.PI / 180;
  const phi1 = lat1 * rad;
  const phi2 = lat2 * rad;
  const dLon = (lng2 - lng1) * rad;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
};

const calcGeoDistKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const splitTrailSegments = (pts) => {
  if (!pts || pts.length === 0) return [];
  const sorted = [...pts].sort((a, b) => new Date(a.device_time).getTime() - new Date(b.device_time).getTime());
  const segs = [];
  let cur = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (cur.length === 0) {
      cur.push(p);
      continue;
    }
    const prev = cur[cur.length - 1];
    const timeDiffMin = (new Date(p.device_time).getTime() - new Date(prev.device_time).getTime()) / 60000;
    const dist = calcGeoDistKm(parseFloat(prev.lat), parseFloat(prev.lng), parseFloat(p.lat), parseFloat(p.lng));
    if (timeDiffMin > 0 && timeDiffMin < 5 && (dist / (timeDiffMin / 60)) > 500) {
      continue;
    }
    if (timeDiffMin > 5 || timeDiffMin < 0) {
      if (cur.length > 0) segs.push(cur.map(pt => [parseFloat(pt.lat), parseFloat(pt.lng)]));
      cur = [p];
      continue;
    }
    cur.push(p);
  }
  if (cur.length > 0) segs.push(cur.map(pt => [parseFloat(pt.lat), parseFloat(pt.lng)]));
  return segs;
};

// Playback marker anchored directly on the trail with smooth 60fps rAF interpolation along trail vertices
// key for a gap between two real points (same format the snapping effect uses)
const snapKeyOf = (a, b) => `${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}`;
// Vehicles that report sparsely (e.g. one packet per minute) used to cover a whole minute of road in one fixed
// step, which looked very fast. Packets <= 15 s apart keep the original pace; longer gaps get proportionally
// longer steps (capped at 5x) so the vehicle moves at a more natural speed.
const sparseFactor = (tFrom, tTo) => {
  const gapSec = (new Date(tTo).getTime() - new Date(tFrom).getTime()) / 1000;
  if (!Number.isFinite(gapSec) || gapSec <= 15) return 1;
  return Math.min(5, gapSec / 15);
};

const speedMultiplier = (ps) => (ps === '4x' || ps === 'Fast') ? 4 : (ps === '2x') ? 2 : 1;
// Real-time pacing: time between two packets divided by the speed multiplier, clamped. HistoryPage uses the same rule.
const playbackStepMs = (tFrom, tTo, ps) => {
  const dt = new Date(tTo).getTime() - new Date(tFrom).getTime();
  if (!(dt > 0)) return 60;
  return Math.min(3000, Math.max(40, dt / speedMultiplier(ps)));
};

const PlaybackVehicleMarker = ({
  activePoint,
  validPoints,
  validCurrentIndex,
  icon,
  isPlaying,
  playbackSpeed,
  snappedGaps = {},
  activeMarkerRef,
  rightPanelWidth = 0,
  leftPanelWidth = 0,
  isStoppageOpen = false,
}) => {
  const map = useMap();
  const [initialPosition] = useState(() => [parseFloat(activePoint.lat), parseFloat(activePoint.lng)]);
  const prevIndexRef = useRef(validCurrentIndex);
  const currentPosRef = useRef({ lat: parseFloat(activePoint.lat), lng: parseFloat(activePoint.lng) });
  const headingRef = useRef(
    activePoint.direction !== undefined ? Number(activePoint.direction) : Number(activePoint.course || 0)
  );
  const animFrameRef = useRef(null);
  const greenLayerRef = useRef(null);
  const tipLineRef = useRef(null);
  const activeBaseLineRef = useRef(null);
  const renderedIdxRef = useRef(-1);
  const lastValidPointsRef = useRef(null);
  const layoutRef = useRef({ rightPanelWidth, leftPanelWidth, isStoppageOpen });

  // Position the telemetry card beside the vehicle while avoiding drawers, stoppage card, gauges, and right panel
  const cardSlotRef = useRef(-1); // last chosen card slot (0 above,1 below,2 right,3 left) - stops the card flipping/shaking
  const syncVehicleCardPosition = useCallback((lat, lng) => {
    const cardEl = document.getElementById('history-vehicle-card');
    if (!map || !cardEl || isNaN(lat) || isNaN(lng)) return;
    const pt = map.latLngToContainerPoint([lat, lng]);
    const mapSize = map.getSize();
    const mapContainer = map.getContainer();
    const mapRect = mapContainer ? mapContainer.getBoundingClientRect() : null;
    const cardW = cardEl.offsetWidth || 265;
    const cardH = cardEl.offsetHeight || 115;

    const obstacles = [];
    const addElementObstacle = (elId, pad = 8) => {
      const el = document.getElementById(elId);
      if (!el || !mapRect) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      obstacles.push({
        left: r.left - mapRect.left - pad,
        top: r.top - mapRect.top - pad,
        right: r.right - mapRect.left + pad,
        bottom: r.bottom - mapRect.top + pad,
      });
    };

    addElementObstacle('history-fleet-drawer', 10);
    addElementObstacle('history-stoppage-card', 10);
    addElementObstacle('history-refill-card', 10);
    addElementObstacle('history-card-stack', 10);
    addElementObstacle('history-gauges-box', 10);

    // Top-left Back / Fleet toggle pill
    obstacles.push({ left: 0, top: 0, right: 200, bottom: 54 });

    // Right panel occupies top 80% on right side
    const rpW = layoutRef.current.rightPanelWidth || 0;
    if (rpW > 0) {
      obstacles.push({
        left: Math.max(0, mapSize.x - rpW - 10),
        top: 0,
        right: mapSize.x,
        bottom: Math.round(mapSize.y * 0.8) + 8,
      });
    }

    const maxX = Math.max(8, mapSize.x - cardW - 8);
    const maxY = Math.max(8, mapSize.y - cardH - 8);
    const clampX = (val) => Math.min(Math.max(val, 8), maxX);
    const clampY = (val) => Math.min(Math.max(val, 8), maxY);

    const idealX = clampX(pt.x - cardW / 2);
    const idealY = clampY(pt.y - cardH - 22);

    const candidates = [
      { x: idealX, y: idealY },
      { x: clampX(pt.x - cardW / 2), y: clampY(pt.y + 24) },
      { x: clampX(pt.x + 26), y: clampY(pt.y - cardH / 2) },
      { x: clampX(pt.x - cardW - 26), y: clampY(pt.y - cardH / 2) },
    ];

    obstacles.forEach((ob) => {
      if (ob.right + 2 < maxX) {
        candidates.push({ x: clampX(ob.right + 2), y: clampY(pt.y - cardH / 2) });
        candidates.push({ x: clampX(ob.right + 2), y: idealY });
        candidates.push({ x: clampX(ob.right + 2), y: clampY(pt.y + 24) });
      }
      if (ob.bottom + 2 < maxY) {
        candidates.push({ x: idealX, y: clampY(ob.bottom + 2) });
        candidates.push({ x: clampX(pt.x + 26), y: clampY(ob.bottom + 2) });
      }
      if (ob.left - cardW - 2 > 8) {
        candidates.push({ x: clampX(ob.left - cardW - 2), y: clampY(pt.y - cardH / 2) });
      }
      if (ob.top - cardH - 2 > 8) {
        candidates.push({ x: idealX, y: clampY(ob.top - cardH - 2) });
      }
    });

    const getOverlapArea = (x, y, grow = 0) => {
      let area = 0;
      const r1 = { left: x - grow, top: y - grow, right: x + cardW + grow, bottom: y + cardH + grow };
      for (let i = 0; i < obstacles.length; i++) {
        const o = obstacles[i];
        const ox = Math.max(0, Math.min(r1.right, o.right) - Math.max(r1.left, o.left));
        const oy = Math.max(0, Math.min(r1.bottom, o.bottom) - Math.max(r1.top, o.top));
        area += ox * oy;
      }
      return area;
    };

    // Keep the card in the same slot while it is free; only move when that slot gets blocked.
    // The card belongs ABOVE the vehicle (slot 0). It only moves aside while above is blocked, and returns above as
    // soon as there is clear room (14 px margin to come back, so it does not flicker at an obstacle's edge).
    let best = null;
    const slot = cardSlotRef.current;
    const c0 = candidates[0];
    if (slot === 0 ? getOverlapArea(c0.x, c0.y, 0) <= 1 : getOverlapArea(c0.x, c0.y, 14) <= 1) {
      best = c0; cardSlotRef.current = 0;
    }
    if (!best && slot > 0 && getOverlapArea(candidates[slot].x, candidates[slot].y) <= 1) best = candidates[slot];
    if (!best) {
      for (let i = 1; i < 4; i++) {
        if (getOverlapArea(candidates[i].x, candidates[i].y) <= 1) { best = candidates[i]; cardSlotRef.current = i; break; }
      }
    }
    if (!best) {
      cardSlotRef.current = -1;
      best = candidates[0];
      let bestOverlap = Infinity;
      let bestDist = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const ov = getOverlapArea(c.x, c.y);
        const dist = Math.hypot(c.x - idealX, c.y - idealY);
        if (ov < bestOverlap - 1 || (Math.abs(ov - bestOverlap) <= 1 && dist < bestDist)) {
          best = c;
          bestOverlap = ov;
          bestDist = dist;
        }
      }
    }

    // Plain left/top on whole DEVICE pixels (no transform / GPU layer) so the text is drawn crisp, not resampled
    const dpr = window.devicePixelRatio || 1;
    cardEl.style.transform = 'none';
    cardEl.style.left = `${Math.round(best.x * dpr) / dpr}px`;
    cardEl.style.top = `${Math.round(best.y * dpr) / dpr}px`;
    cardEl.style.opacity = '1';
  }, [map]);

  useEffect(() => {
    layoutRef.current = { rightPanelWidth, leftPanelWidth, isStoppageOpen };
    syncVehicleCardPosition(currentPosRef.current.lat, currentPosRef.current.lng);
  }, [rightPanelWidth, leftPanelWidth, isStoppageOpen, syncVehicleCardPosition]);

  useEffect(() => {
    if (!map) return;
    const handleViewportChange = () => {
      syncVehicleCardPosition(currentPosRef.current.lat, currentPosRef.current.lng);
    };
    map.on('move zoom resize', handleViewportChange);
    return () => {
      map.off('move zoom resize', handleViewportChange);
    };
  }, [map, syncVehicleCardPosition]);

  useEffect(() => {
    if (!map) return;
    const group = L.layerGroup().addTo(map);
    const tip = L.polyline([], {
      color: '#10B981',
      weight: 4,
      opacity: 1,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(group);
    greenLayerRef.current = group;
    tipLineRef.current = tip;
    return () => {
      group.remove();
      greenLayerRef.current = null;
      tipLineRef.current = null;
      activeBaseLineRef.current = null;
      renderedIdxRef.current = -1;
    };
  }, [map]);

  const applyHeadingToDom = useCallback((deg) => {
    const marker = activeMarkerRef.current;
    const el = marker?.getElement?.();
    const rotator = el?.querySelector?.('.topdown-vehicle-rotator');
    if (rotator) {
      rotator.style.transform = `rotate(${deg}deg)`;
    }
  }, [activeMarkerRef]);

  // Re-apply latest heading if React-Leaflet swaps the icon DOM (e.g. status color change)
  useEffect(() => {
    applyHeadingToDom(headingRef.current);
  }, [icon, applyHeadingToDom]);

  useEffect(() => {
    const marker = activeMarkerRef.current;
    if (!marker || !activePoint) return;

    const toLat = parseFloat(activePoint.lat);
    const toLng = parseFloat(activePoint.lng);
    if (isNaN(toLat) || isNaN(toLng)) return;

    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    const prevIdx = prevIndexRef.current;
    prevIndexRef.current = validCurrentIndex;

    // Incrementally update completed green trail (O(1) on forward playback, full rebuild only on reset/scrub)
    const syncBaseGreenTrail = (endIdx) => {
      const layer = greenLayerRef.current;
      if (!layer) return;
      const clampedEnd = Math.min(Math.max(endIdx, -1), validPoints.length - 1);

      const canExtend =
        lastValidPointsRef.current === validPoints &&
        renderedIdxRef.current >= 0 &&
        clampedEnd >= renderedIdxRef.current &&
        clampedEnd - renderedIdxRef.current <= 50;

      if (canExtend) {
        for (let i = renderedIdxRef.current + 1; i <= clampedEnd; i++) {
          const prev = validPoints[i - 1];
          const curr = validPoints[i];
          const cLat = parseFloat(curr.lat);
          const cLng = parseFloat(curr.lng);
          const tDiffMin = prev
            ? (new Date(curr.device_time).getTime() - new Date(prev.device_time).getTime()) / 60000
            : 0;
          if (prev && tDiffMin <= 5 && tDiffMin >= 0 && activeBaseLineRef.current) {
            const sp = snappedGaps[snapKeyOf([parseFloat(prev.lat), parseFloat(prev.lng)], [cLat, cLng])];
            if (sp && sp.length > 1) sp.forEach(q => activeBaseLineRef.current.addLatLng(q));
          }
          if (!prev || tDiffMin > 5 || tDiffMin < 0 || !activeBaseLineRef.current) {
            activeBaseLineRef.current = L.polyline([[cLat, cLng]], {
              color: '#10B981',
              weight: 4,
              opacity: 1,
              lineCap: 'round',
              lineJoin: 'round',
            }).addTo(layer);
          } else {
            activeBaseLineRef.current.addLatLng([cLat, cLng]);
          }
        }
        renderedIdxRef.current = clampedEnd;
        return;
      }

      // Full rebuild on first render, route change, or timeline scrub
      lastValidPointsRef.current = validPoints;
      layer.clearLayers();
      activeBaseLineRef.current = null;

      if (clampedEnd >= 0 && validPoints.length > 0) {
        const segs = splitTrailSegments(validPoints.slice(0, clampedEnd + 1)).map(seg => {
          const out = [];
          for (let k = 0; k < seg.length; k++) {
            if (k > 0) {
              const a = Array.isArray(seg[k - 1]) ? seg[k - 1] : [parseFloat(seg[k - 1].lat), parseFloat(seg[k - 1].lng)];
              const b = Array.isArray(seg[k]) ? seg[k] : [parseFloat(seg[k].lat), parseFloat(seg[k].lng)];
              const sp = snappedGaps[snapKeyOf(a, b)];
              if (sp && sp.length > 1) sp.forEach(q => out.push(q));
            }
            out.push(seg[k]);
          }
          return out;
        });
        segs.forEach(seg => {
          if (seg.length > 0) {
            activeBaseLineRef.current = L.polyline(seg, {
              color: '#10B981',
              weight: 4,
              opacity: 1,
              lineCap: 'round',
              lineJoin: 'round',
            }).addTo(layer);
          }
        });
      }
      if (tipLineRef.current) {
        tipLineRef.current.setLatLngs([]);
        tipLineRef.current.addTo(layer);
      }
      renderedIdxRef.current = clampedEnd;
    };

    const resolveFallbackHeading = () => {
      if (activePoint.direction !== undefined && activePoint.direction !== null) {
        return Number(activePoint.direction) || 0;
      }
      if (activePoint.course !== undefined && activePoint.course !== null && Number(activePoint.course) !== 0) {
        return Number(activePoint.course) || 0;
      }
      if (validCurrentIndex > 0 && validPoints[validCurrentIndex - 1]) {
        const pPrev = validPoints[validCurrentIndex - 1];
        const pLat = parseFloat(pPrev.lat);
        const pLng = parseFloat(pPrev.lng);
        if (!isNaN(pLat) && !isNaN(pLng) && calcGeoDistKm(pLat, pLng, toLat, toLng) > 0.002) {
          return calcGeoBearing(pLat, pLng, toLat, toLng);
        }
      }
      return headingRef.current || 0;
    };

    const snapToTarget = () => {
      currentPosRef.current = { lat: toLat, lng: toLng };
      marker.setLatLng([toLat, toLng]);
      syncVehicleCardPosition(toLat, toLng);
      syncBaseGreenTrail(validCurrentIndex);
      if (tipLineRef.current) {
        tipLineRef.current.setLatLngs([]);
      }
      const h = resolveFallbackHeading();
      headingRef.current = h;
      applyHeadingToDom(h);
    };

    // Snap immediately when paused, scrubbing backward, jumping >25 vertices, or stationary
    if (
      !isPlaying ||
      prevIdx == null ||
      prevIdx < 0 ||
      validCurrentIndex <= prevIdx ||
      validCurrentIndex - prevIdx > 25
    ) {
      snapToTarget();
      return;
    }

    // Build exact on-trail vertex chain from current position through intermediate trail points to target
    const rawChain = [
      { lat: currentPosRef.current.lat, lng: currentPosRef.current.lng, device_time: validPoints[prevIdx]?.device_time },
    ];
    for (let ci = prevIdx + 1; ci <= validCurrentIndex; ci++) {
      const pPrev = validPoints[ci - 1];
      const pt = validPoints[ci];
      if (!pt) continue;
      const cl = parseFloat(pt.lat); const cg = parseFloat(pt.lng);
      if (pPrev) {
        const sp = snappedGaps[snapKeyOf([parseFloat(pPrev.lat), parseFloat(pPrev.lng)], [cl, cg])];
        if (sp && sp.length > 1) sp.forEach(q => rawChain.push({ lat: q[0], lng: q[1], device_time: pPrev.device_time }));
      }
      rawChain.push({ lat: cl, lng: cg, device_time: pt.device_time });
    }

    const lastInChain = rawChain[rawChain.length - 1];
    if (!lastInChain || calcGeoDistKm(lastInChain.lat, lastInChain.lng, toLat, toLng) > 0.0005) {
      rawChain.push({ lat: toLat, lng: toLng, device_time: activePoint.device_time });
    }

    const segments = [];
    let totalKm = 0;
    let hasGap = false;
    for (let i = 1; i < rawChain.length; i++) {
      const a = rawChain[i - 1];
      const b = rawChain[i];
      const dKm = calcGeoDistKm(a.lat, a.lng, b.lat, b.lng);
      const tDiffMin = (a.device_time && b.device_time)
        ? (new Date(b.device_time).getTime() - new Date(a.device_time).getTime()) / 60000
        : 0;
      if (dKm > 1.5 || tDiffMin > 5) {
        hasGap = true;
        break;
      }
      if (dKm > 0) {
        segments.push({ a, b, dKm, chainIdx: i - 1, cumStart: totalKm, cumEnd: totalKm + dKm });
        totalKm += dKm;
      }
    }

    if (hasGap || totalKm <= 0.0005 || segments.length === 0) {
      snapToTarget();
      return;
    }

    // Extend completed green trail ONLY up to prevIdx, then grow tip smoothly right under the car
    syncBaseGreenTrail(prevIdx);
    const tipLine = tipLineRef.current;
    if (tipLine) {
      tipLine.setLatLngs([[rawChain[0].lat, rawChain[0].lng]]);
    }

    // Slightly overlap HistoryPage's 800/350/70ms tick interval so car never pauses between segments
    // Slightly overlap HistoryPage's 800/350/70ms tick interval so car never pauses between segments
    const baseStepMs = (playbackSpeed === '1x' || playbackSpeed === 'Slow') ? 810 : (playbackSpeed === '4x' || playbackSpeed === 'Fast') ? 75 : 360;
    const stepMs = Math.round(baseStepMs * sparseFactor(validPoints[prevIdx]?.device_time, validPoints[validCurrentIndex]?.device_time));


    const startTime = performance.now();

    const animate = (now) => {
      const t = Math.min((now - startTime) / stepMs, 1);
      const targetKm = t * totalKm;
      const seg = segments.find(s => targetKm <= s.cumEnd) || segments[segments.length - 1];
      const localT = seg.dKm > 0 ? Math.min(Math.max((targetKm - seg.cumStart) / seg.dKm, 0), 1) : 1;

      const lat = seg.a.lat + (seg.b.lat - seg.a.lat) * localT;
      const lng = seg.a.lng + (seg.b.lng - seg.a.lng) * localT;
      currentPosRef.current = { lat, lng };
      marker.setLatLng([lat, lng]);

      // Keep the vehicle at a fixed place on screen by moving the map every frame (no animated pans that
      // restart each packet) - this is what made the card shake.
      if (map) {
        const tc = getShiftedMapCenter(map, lat, lng, map.getZoom(), layoutRef.current.rightPanelWidth, layoutRef.current.isStoppageOpen, layoutRef.current.leftPanelWidth);
        const sz = map.getSize();
        const tp = map.latLngToContainerPoint(tc);
        const dx = tp.x - sz.x / 2; const dy = tp.y - sz.y / 2;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) map.panBy([dx, dy], { animate: false });
      }
      syncVehicleCardPosition(lat, lng);

      if (tipLine) {
        const prefix = rawChain.slice(0, seg.chainIdx + 1).map(p => [p.lat, p.lng]);
        tipLine.setLatLngs([...prefix, [lat, lng]]);
      }

      if (seg.dKm > 0.001) {
        const segHeading = calcGeoBearing(seg.a.lat, seg.a.lng, seg.b.lat, seg.b.lng);
        headingRef.current = segHeading;
        applyHeadingToDom(segHeading);
      }

      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(animate);
      } else {
        animFrameRef.current = null;
        currentPosRef.current = { lat: toLat, lng: toLng };
        marker.setLatLng([toLat, toLng]);
        syncVehicleCardPosition(toLat, toLng);
        if (tipLine) {
          tipLine.setLatLngs(rawChain.map(p => [p.lat, p.lng]));
        }
      }
    };

    animFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [activePoint, validCurrentIndex, validPoints, isPlaying, playbackSpeed, snappedGaps, activeMarkerRef, applyHeadingToDom, map, syncVehicleCardPosition]);

  return (
    <Marker
      position={initialPosition}
      icon={icon}
      zIndexOffset={1000}
      ref={activeMarkerRef}
      eventHandlers={{
        click: (e) => {
          const lat = parseFloat(activePoint.lat);
          const lng = parseFloat(activePoint.lng);
          e.target._map?.panTo([lat, lng], { animate: true, duration: 0.4 });
        }
      }}
    />
  );
};

// A refill/theft belongs to a stop when it happened during that stop (small margin, fuel readings lag) at the same place
const isSameVisit = (stop, ev) => {
  if (!stop || !ev) return false;
  const evT = new Date(ev.startTime).getTime();
  const from = new Date(stop.startTime).getTime() - 3 * 60 * 1000;
  const to = new Date(stop.endTime || stop.startTime).getTime() + 5 * 60 * 1000;
  if (!(evT >= from && evT <= to)) return false;
  const dLat = (Number(stop.lat) - Number(ev.lat)) * 111000;
  const dLng = (Number(stop.lng) - Number(ev.lng)) * 111000 * Math.cos((Number(stop.lat) * Math.PI) / 180);
  return Math.hypot(dLat, dLng) <= 500;
};

const RouteMap = ({ points = [], activePoint = null, vehicle = null, vehicleName = 'Vehicle', vehicleLastKnownPosition = null, playbackSpeed = 1, isPlaying = false, onSetGeofence = null, selectedStoppage = null, stopMarkers = null, refillEvents = [], theftEvents = [], rightPanelWidth = 0, leftPanelWidth = 0 }) => {
  const location = useLocation();

  const [mapType, setMapType] = useState(() => {
    try {
      return localStorage.getItem('ft_selected_map_type') || 'google';
    } catch {
      return 'google';
    }
  });

  useEffect(() => {
    const syncMapType = () => {
      try {
        setMapType(localStorage.getItem('ft_selected_map_type') || 'google');
      } catch {
        setMapType('google');
      }
    };
    const onCustomChange = (e) => setMapType(e?.detail || 'google');
    window.addEventListener('storage', syncMapType);
    window.addEventListener('ft-maptype-changed', onCustomChange);
    return () => {
      window.removeEventListener('storage', syncMapType);
      window.removeEventListener('ft-maptype-changed', onCustomChange);
    };
  }, []);

  // 5-second Stoppage Card overlay state & timer
  const [displayedStoppage, setDisplayedStoppage] = useState(null);
  const stoppageTimerRef = useRef(null);

  // Stops and fuel events currently on the map, so the two cards can be paired
  const visitRef = useRef({ stops: [], events: [] });

  const triggerStoppageCard = useCallback((stop) => {
    if (!stop) return;
    setDisplayedStoppage(stop);
    // Show the refill card with it only if fuel changed during this stop; otherwise close any refill card
    const ev = visitRef.current.events.find(e => isSameVisit(stop, e)) || null;
    setDisplayedRefill(ev);
    if (refillTimerRef.current) clearTimeout(refillTimerRef.current);
    if (ev) refillTimerRef.current = setTimeout(() => setDisplayedRefill(null), 7000);
    if (stoppageTimerRef.current) clearTimeout(stoppageTimerRef.current);
    stoppageTimerRef.current = setTimeout(() => {
      setDisplayedStoppage(null);
    }, 5000);
  }, []);

  const handleStoppageMouseEnter = () => {
    if (stoppageTimerRef.current) {
      clearTimeout(stoppageTimerRef.current);
      stoppageTimerRef.current = null;
    }
  };

  const handleStoppageMouseLeave = () => {
    if (stoppageTimerRef.current) clearTimeout(stoppageTimerRef.current);
    stoppageTimerRef.current = setTimeout(() => {
      setDisplayedStoppage(null);
    }, 5000);
  };

  // Trigger when a stoppage row is clicked from HistoryPage
  useEffect(() => {
    if (selectedStoppage) {
      triggerStoppageCard(selectedStoppage);
    }
  }, [selectedStoppage, triggerStoppageCard]);

  // Cleanup stoppage timer on unmount
  useEffect(() => {
    return () => {
      if (stoppageTimerRef.current) clearTimeout(stoppageTimerRef.current);
    };
  }, []);

  // Refill card: shown for ~7 s when playback reaches a confirmed refill (like the stoppage card), or when its marker is clicked
  const [displayedRefill, setDisplayedRefill] = useState(null);
  const refillTimerRef = useRef(null);
  const triggerRefillCard = useCallback((ev) => {
    if (!ev) return;
    setDisplayedRefill(ev);
    if (refillTimerRef.current) clearTimeout(refillTimerRef.current);
    refillTimerRef.current = setTimeout(() => setDisplayedRefill(null), 7000);
    // Show the stoppage card with it only if the vehicle was stopped for this refill
    const stop = visitRef.current.stops.find(st => isSameVisit(st, ev)) || null;
    setDisplayedStoppage(stop);
    if (stoppageTimerRef.current) clearTimeout(stoppageTimerRef.current);
    if (stop) stoppageTimerRef.current = setTimeout(() => setDisplayedStoppage(null), 7000);
  }, []);
  useEffect(() => () => { if (refillTimerRef.current) clearTimeout(refillTimerRef.current); }, []);

  // Refills and thefts share the same marker + card + playback trigger (kind decides colour and wording)
  const fuelEvents = React.useMemo(() => {
    const r = (Array.isArray(refillEvents) ? refillEvents : []).map(e => ({ ...e, _kind: 'refill' }));
    const t = (Array.isArray(theftEvents) ? theftEvents : []).map(e => ({ ...e, _kind: 'theft' }));
    return [...r, ...t].sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  }, [refillEvents, theftEvents]);

  const activeRefill = React.useMemo(() => {
    if (!activePoint || fuelEvents.length === 0) return null;
    const t = new Date(activePoint.device_time).getTime();
    return fuelEvents.find(ev => {
      const a = new Date(ev.startTime).getTime();
      const b = new Date(ev.endTime || ev.startTime).getTime();
      return t >= a && t <= b + 2 * 60 * 1000;
    }) || null;
  }, [activePoint, fuelEvents]);
  const prevActiveRefillKeyRef = useRef(null);
  useEffect(() => {
    if (activeRefill) {
      const key = `${activeRefill.id}_${activeRefill.startTime}`;
      if (prevActiveRefillKeyRef.current !== key) {
        prevActiveRefillKeyRef.current = key;
        triggerRefillCard(activeRefill);
      }
    } else {
      prevActiveRefillKeyRef.current = null;
    }
  }, [activeRefill, triggerRefillCard]);

  // Playback skips stationary stretches (a refill happens while stopped), so also fire the card the moment playback
  // passes the refill start, not only when a point lands inside the refill window.
  const lastRefillTRef = useRef(null);
  useEffect(() => {
    if (!activePoint) return;
    const t = new Date(activePoint.device_time).getTime();
    const last = lastRefillTRef.current;
    lastRefillTRef.current = t;
    if (!isPlaying || last == null || !(t > last) || fuelEvents.length === 0) return;
    const crossed = fuelEvents.find(ev => {
      const a = new Date(ev.startTime).getTime();
      return last < a && t >= a;
    });
    if (crossed) {
      prevActiveRefillKeyRef.current = `${crossed.id}_${crossed.startTime}`;
      triggerRefillCard(crossed);
    }
  }, [activePoint, isPlaying, fuelEvents, triggerRefillCard]);

  const { profile } = useProfile();
  const safeRightPadding = typeof window !== 'undefined' && window.innerWidth <= 960
    ? 30
    : Math.min(rightPanelWidth, Math.max(0, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 420)) + 30;
  const apiKey = profile?.api_key || '';

  const activeMarkerRef = useRef(null);
  const defaultCenter = [17.3411, 78.5317];
  const center = defaultCenter;

  // Haversine distance in km
  const getDistance = (lat1, lon1, lat2, lon2) => {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  /**
   * TEMPORAL GPS PUZZLE ALGORITHM
   * ─────────────────────────────────────────────────────────────────────────
   * Step 1: Sort all received points by device_time (ASC). This places every
   *         buffered/delayed packet in its correct chronological "slot",
   *         just like inserting a puzzle piece into the right position.
   *         The DB already stores by device_time, but buffered dumps from the
   *         device may arrive out-of-order in the API response.
   *
   * Step 2: Walk the sorted points and look for genuine signal gaps:
   *         A "gap" = the vehicle was parked/stopped AND no signal was
   *         received for > GPS_GAP_THRESHOLD_MIN minutes.
   *         At a genuine gap, break the polyline. This prevents the
   *         map from drawing a straight line through buildings across
   *         the gap.
   *
   * Step 3: Reject points that represent physically impossible teleports:
   *         implied speed > MAX_POSSIBLE_KMH (500 km/h). This catches
   *         corrupt GPS coordinates, NOT legitimate highway driving.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const GPS_GAP_THRESHOLD_MIN = 5;    // Break line and trigger Red Data Gap if signal lost > 5 mins
  const MAX_POSSIBLE_KMH = 500;       // Only reject physically impossible teleports (NOT highway speed)

  const splitIntoSegmentsAndGaps = (pts) => {
    if (!pts || pts.length === 0) return { routeSegments: [], gapSegments: [] };

    // Step 1: Sort chronologically by device_time (puzzle-piece placement)
    const sorted = [...pts].sort((a, b) =>
      new Date(a.device_time).getTime() - new Date(b.device_time).getTime()
    );

    // Step 1b: Clamp stationary GPS starburst/drift on the map trail only (leaves table & P pins untouched)
    const DRIFT_RADIUS_KM = 0.025; // 25 meters
    const SPIKE_BOUNCE_KM = 0.05;  // 50 meters single-packet shed bounce
    const trailPoints = [];
    let stationaryAnchor = null;

    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      const spd = Number(p.speed) || 0;
      const isMovingConfirmed = spd > 2 && p.ignition !== false;

      if (isMovingConfirmed) {
        stationaryAnchor = null;
        trailPoints.push(p);
        continue;
      }

      if (!stationaryAnchor) {
        stationaryAnchor = trailPoints.length > 0
          ? trailPoints[trailPoints.length - 1]
          : p;
        trailPoints.push(p);
        continue;
      }

      const distFromAnchorKm = getDistance(
        parseFloat(stationaryAnchor.lat),
        parseFloat(stationaryAnchor.lng),
        parseFloat(p.lat),
        parseFloat(p.lng)
      );

      if (distFromAnchorKm < DRIFT_RADIUS_KM) {
        continue;
      }

      if (distFromAnchorKm < SPIKE_BOUNCE_KM && i + 1 < sorted.length) {
        const nextPt = sorted[i + 1];
        const nextDistFromAnchorKm = getDistance(
          parseFloat(stationaryAnchor.lat),
          parseFloat(stationaryAnchor.lng),
          parseFloat(nextPt.lat),
          parseFloat(nextPt.lng)
        );
        if (nextDistFromAnchorKm < DRIFT_RADIUS_KM) {
          continue;
        }
      }

      stationaryAnchor = p;
      trailPoints.push(p);
    }

    const segs = [];
    const gaps = [];
    let cur = [];

    for (let i = 0; i < trailPoints.length; i++) {
      const p = trailPoints[i];

      if (cur.length === 0) {
        cur.push(p);
        continue;
      }

      const prev = cur[cur.length - 1];
      const prevTimeMs = new Date(prev.device_time).getTime();
      const currTimeMs = new Date(p.device_time).getTime();
      const timeDiffMin = (currTimeMs - prevTimeMs) / 60000;
      const dist = getDistance(prev.lat, prev.lng, p.lat, p.lng);

      // Step 3: Detect physically impossible GPS teleports (corrupt data)
      if (timeDiffMin > 0 && timeDiffMin < 5) {
        const impliedSpeedKmph = (dist / (timeDiffMin / 60));
        if (impliedSpeedKmph > MAX_POSSIBLE_KMH) {
          continue;
        }
      }

      // Step 2: Detect genuine GPS signal gap (> 5 mins signal loss or jump)
      const vehicleWasStoppedBefore = (prev.speed || 0) <= 5;
      const isGenuineSignalGap = timeDiffMin > GPS_GAP_THRESHOLD_MIN;

      if (isGenuineSignalGap || timeDiffMin < 0) {
        if (cur.length > 0) segs.push(cur.map(pt => [parseFloat(pt.lat), parseFloat(pt.lng)]));

        if (timeDiffMin > 0) {
          gaps.push({
            startPoint: prev,
            endPoint: p,
            startTime: prev.device_time,
            endTime: p.device_time,
            durationMs: currTimeMs - prevTimeMs,
            distanceKm: dist,
            positions: [
              [parseFloat(prev.lat), parseFloat(prev.lng)],
              [parseFloat(p.lat), parseFloat(p.lng)]
            ],
            midpoint: [
              (parseFloat(prev.lat) + parseFloat(p.lat)) / 2,
              (parseFloat(prev.lng) + parseFloat(p.lng)) / 2
            ]
          });
        }

        cur = [p];
        continue;
      }

      cur.push(p);
    }

    if (cur.length > 0) {
      segs.push(cur.map(pt => [parseFloat(pt.lat), parseFloat(pt.lng)]));
    }

    return { routeSegments: segs, gapSegments: gaps };
  };

  // Valid points (only valid India coordinates, sorted chronologically, minimal safe filtering)
  const validPoints = React.useMemo(() => {
    const raw = points
      .filter(p => p.lat != null && p.lng != null && isValidCoord(p.lat, p.lng))
      .sort((a, b) => new Date(a.device_time).getTime() - new Date(b.device_time).getTime());

    if (raw.length === 0) return [];

    const filtered = [raw[0]];
    let consecutiveRejects = 0;

    for (let i = 1; i < raw.length; i++) {
      const p = raw[i];
      const prev = filtered[filtered.length - 1];

      const dist = getDistance(prev.lat, prev.lng, p.lat, p.lng);
      const timeDiffMin = (new Date(p.device_time).getTime() - new Date(prev.device_time).getTime()) / 60000;
      const impliedSpeedKmph = timeDiffMin > 0 ? (dist / (timeDiffMin / 60)) : (dist > 0.05 ? Infinity : 0);

      const isImpossible = (impliedSpeedKmph > 150 && dist > 0.2) || (impliedSpeedKmph > 80 && (p.speed || 0) < 20 && dist > 0.5);

      if (isImpossible) {
        if (filtered.length >= 2) {
          const prevPrev = filtered[filtered.length - 2];
          const distPrevPrev = getDistance(prevPrev.lat, prevPrev.lng, p.lat, p.lng);
          const timeDiffPrevPrev = (new Date(p.device_time).getTime() - new Date(prevPrev.device_time).getTime()) / 60000;
          const speedPrevPrev = timeDiffPrevPrev > 0 ? (distPrevPrev / (timeDiffPrevPrev / 60)) : (distPrevPrev > 0.05 ? Infinity : 0);

          if (speedPrevPrev < 150) {
            filtered.pop();
            filtered.push(p);
            consecutiveRejects = 0;
            continue;
          }
        }

        consecutiveRejects++;
        if (consecutiveRejects > 3) {
          filtered.push(p);
          consecutiveRejects = 0;
        }
        continue;
      }

      consecutiveRejects = 0;
      filtered.push(p);
    }

    return filtered;
  }, [points]);

  const { routeSegments, gapSegments } = React.useMemo(() => splitIntoSegmentsAndGaps(validPoints), [validPoints]);

  // ── Road snapping for short GPS gaps inside a trip ───────────────────────────────────────────
  // Between two consecutive packets that are 150 m - 8 km apart (but < 5 min, i.e. not a "No Data" gap) the line
  // is a straight chord. Ask the server for the road path (cached) and draw it dashed. No path -> keep the chord.
  const [snappedGaps, setSnappedGaps] = useState({});
  const snapTriedRef = useRef(new Set());
  const snapKey = (a, b) => `${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}`;
  useEffect(() => {
    let cancelled = false;
    const todo = [];
    for (const seg of routeSegments) {
      for (let i = 1; i < seg.length; i++) {
        const a = seg[i - 1]; const b = seg[i];
        if (!a || !b || isNaN(a[0]) || isNaN(b[0])) continue;
        const km = getDistance(a[0], a[1], b[0], b[1]);
        if (km < 0.15 || km > 8) continue;
        const k = snapKey(a, b);
        if (snapTriedRef.current.has(k)) continue;
        todo.push({ k, a, b, km });
      }
    }
    if (!todo.length) return;
    todo.sort((x, y) => y.km - x.km);             // biggest (most visible) chords first
    const work = todo.slice(0, 120);
    const timer = setTimeout(async () => {
      for (let i = 0; i < work.length && !cancelled; i += 30) {
        const batch = work.slice(i, i + 30);
        batch.forEach(g => snapTriedRef.current.add(g.k));
        try {
          const res = await snapRouteGaps(batch.map(g => ({ a: g.a, b: g.b })));
          if (cancelled) return;
          const add = {};
          batch.forEach((g, j) => { add[g.k] = (res[j] && res[j].path) || null; });
          setSnappedGaps(prev => ({ ...prev, ...add }));
        } catch (_) { /* keep straight lines */ }
      }
    }, 800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [routeSegments]);

  // Drawable pieces: solid runs of real points + dashed road paths for snapped gaps
  const drawSegments = React.useMemo(() => {
    const out = [];
    for (const seg of routeSegments) {
      let solid = [];
      for (let i = 0; i < seg.length; i++) {
        const p = seg[i];
        if (i > 0) {
          const a = seg[i - 1];
          const path = snappedGaps[snapKey(a, p)];
          if (path && path.length > 1) {
            if (solid.length) out.push({ pts: solid, dashed: false });
            out.push({ pts: [a, ...path, p], dashed: true });
            solid = [p];
            continue;
          }
        }
        solid.push(p);
      }
      if (solid.length) out.push({ pts: solid, dashed: false });
    }
    return out;
  }, [routeSegments, snappedGaps]);

  const stoppages = React.useMemo(() => {
    if (!points || points.length === 0) return [];
    const stops = [];
    let stopStart = null;
    let stopEnd = null;
    let overspeedCount = 0;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p.lat || !p.lng || !isValidCoord(p.lat, p.lng)) continue;

      if (p.speed <= 5) {
        if (!stopStart) stopStart = p;
        stopEnd = p;
        overspeedCount = 0; // reset spike counter
      } else {
        if (stopStart && stopEnd) {
          overspeedCount++;
          // Only break the stop if we have 2 consecutive points > 5km/h (filters out 1-point GPS spikes)
          if (overspeedCount >= 2) {
            const startMs = new Date(stopStart.device_time).getTime();
            const endMs = new Date(stopEnd.device_time).getTime();
            const diffMin = (endMs - startMs) / (1000 * 60);
            if (diffMin >= 5) {
              stops.push({
                lat: parseFloat(stopStart.lat),
                lng: parseFloat(stopStart.lng),
                startTime: stopStart.device_time,
                endTime: stopEnd.device_time,
                durationMs: endMs - startMs
              });
            }
            stopStart = null;
            stopEnd = null;
            overspeedCount = 0;
          }
        }
      }
    }
    if (stopStart && stopEnd) {
      const startMs = new Date(stopStart.device_time).getTime();
      const endMs = new Date(stopEnd.device_time).getTime();
      const diffMin = (endMs - startMs) / (1000 * 60);
      if (diffMin >= 5) {
        stops.push({
          lat: parseFloat(stopStart.lat),
          lng: parseFloat(stopStart.lng),
          startTime: stopStart.device_time,
          endTime: stopEnd.device_time,
          durationMs: endMs - startMs
        });
      }
    }
    return stops;
  }, [points]);

  // The card must cover the same stops as the numbered markers (both count stops of 5 minutes or more)
  const cardStops = Array.isArray(stopMarkers) && stopMarkers.length > 0 ? stopMarkers : stoppages;
  visitRef.current = { stops: cardStops, events: fuelEvents };

  const activeStoppage = React.useMemo(() => {
    if (!activePoint || cardStops.length === 0) return null;
    const activeMs = new Date(activePoint.device_time).getTime();
    return cardStops.find(stop => {
      const startMs = new Date(stop.startTime).getTime();
      const endMs = new Date(stop.endTime).getTime();
      return activeMs >= startMs && activeMs <= endMs;
    });
  }, [activePoint, cardStops]);

  // When activePoint enters a stoppage during playback, display stoppage card for 5 seconds
  const prevActiveStopKeyRef = useRef(null);
  useEffect(() => {
    if (activeStoppage) {
      const stopKey = `${activeStoppage.startTime}_${activeStoppage.lat}_${activeStoppage.lng}`;
      if (prevActiveStopKeyRef.current !== stopKey) {
        prevActiveStopKeyRef.current = stopKey;
        triggerStoppageCard(activeStoppage);
      }
    } else {
      prevActiveStopKeyRef.current = null;
    }
  }, [activeStoppage, triggerStoppageCard]);

  // Playback jumps over stationary points, so it may never land inside a stop: also show the card
  // the moment playback passes the time the vehicle stopped
  const lastStopTRef = useRef(null);
  useEffect(() => {
    if (!activePoint) return;
    const t = new Date(activePoint.device_time).getTime();
    const last = lastStopTRef.current;
    lastStopTRef.current = t;
    if (!isPlaying || last == null || !(t > last)) return;
    const crossed = [...cardStops].reverse().find(stop => {
      const a = new Date(stop.startTime).getTime();
      return last < a && t >= a;
    });
    if (crossed) {
      prevActiveStopKeyRef.current = `${crossed.startTime}_${crossed.lat}_${crossed.lng}`;
      triggerStoppageCard(crossed);
    }
  }, [activePoint, isPlaying, cardStops, triggerStoppageCard]);

  // While playback shows the vehicle moving, no stoppage card may stay on screen
  useEffect(() => {
    if (!isPlaying || !displayedStoppage || !activePoint) return;
    if (Number(activePoint.speed || 0) > 5) {
      if (stoppageTimerRef.current) clearTimeout(stoppageTimerRef.current);
      setDisplayedStoppage(null);
    }
  }, [activePoint, isPlaying, displayedStoppage]);

  // Sliced positions up to current playback index
  const validCurrentIndex = React.useMemo(() => {
    if (!activePoint || validPoints.length === 0) return -1;
    const idx = validPoints.findIndex(p => p.device_time === activePoint.device_time);
    if (idx !== -1) return idx;

    // Fallback: match closest prior point by timestamp
    const activeMs = new Date(activePoint.device_time).getTime();
    for (let i = validPoints.length - 1; i >= 0; i--) {
      if (new Date(validPoints[i].device_time).getTime() <= activeMs) {
        return i;
      }
    }
    return 0;
  }, [activePoint, validPoints]);

  // Memoize the icon so react-leaflet doesn't destroy and recreate the DOM node on every frame
  const currentStatus = React.useMemo(() => {
    if (!activePoint) return 'offline';
    if (activePoint.ignition && activePoint.speed > 3) return 'running';
    if (activePoint.ignition) return 'idle';
    return 'parked';
  }, [activePoint]);

  const activeVehicleIcon = React.useMemo(() => {
    return createTopDownVehicleIcon(
      vehicle || {},
      {
        status: currentStatus,
        type: 'car',
        className: 'history-playback-marker',
        popupAnchor: [0, -24]
      }
    );
  }, [vehicle, currentStatus]);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      {/* Vehicle-Tracking Telemetry Card moving with the car and clamped strictly inside the visible map area */}
      {activePoint && activePoint.lat && activePoint.lng && isValidCoord(activePoint.lat, activePoint.lng) && (() => {
        const fuelMeters = getRoutePointFuelMeters(vehicle, activePoint, validPoints);
        const odoText = (() => {
          const srv = activePoint.odometer != null ? Number(activePoint.odometer) : null;
          if (srv != null && !isNaN(srv)) return (srv >= 100 ? srv.toFixed(1) : srv.toFixed(2)) + ' km';
          const base = parseFloat(vehicle?.metadata?.odometerReading) || (validPoints[0]?.odometer ? Number(validPoints[0].odometer) : 0);
          const val = base + (activePoint.cDist || 0);
          return (val >= 100 ? val.toFixed(1) : val.toFixed(2)) + ' km';
        })();

        return (
          <div
            id="history-vehicle-card"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              zIndex: 995,
              opacity: 0,
              background: '#FFFFFF',
              borderRadius: '9px',
              padding: '8px 11px',
              boxShadow: '0 6px 20px rgba(15, 23, 42, 0.18)',
              border: '1px solid #CBD5E1',
              width: '265px',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              fontSize: '11px',
              lineHeight: '1.3',
              pointerEvents: 'auto',
              WebkitFontSmoothing: 'antialiased',
              textRendering: 'optimizeLegibility'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', borderBottom: '1px solid #E2E8F0', paddingBottom: '4px', marginBottom: '6px' }}>
              <span style={{ fontWeight: 800, color: '#0F172A', fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {vehicle?.name || vehicleName || 'Vehicle'}
              </span>
              <span style={{ fontWeight: 700, color: '#2563EB', fontSize: '10.5px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                {formatLocalTime(activePoint.device_time)}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px', color: '#334155', fontSize: '11px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                <span style={{ fontWeight: 600, color: '#64748B' }}>Spd</span>
                <span style={{ fontWeight: 700, color: '#2563EB' }}>{Math.round(activePoint.speed || 0)} km/h</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                <span style={{ fontWeight: 600, color: '#64748B' }}>Dist</span>
                <span style={{ fontWeight: 700, color: '#2563EB' }}>{activePoint.cDist !== undefined && activePoint.cDist !== null ? Number(activePoint.cDist).toFixed(2) : '0.00'} km</span>
              </div>

              {getFuelDisplayMode(vehicle) === 'none' ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                  <span style={{ fontWeight: 600, color: '#64748B' }}>Volt</span>
                  <span style={{ fontWeight: 700, color: '#2563EB' }}>{activePoint.voltage !== undefined && activePoint.voltage !== null ? Number(activePoint.voltage).toFixed(1) : '-'} V</span>
                </div>
              ) : fuelMeters.length > 1 ? (
                <>
                  {fuelMeters.map((m) => (
                    <div key={m.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                      <span style={{ fontWeight: 600, color: '#64748B' }}>{m.label}</span>
                      <span style={{ fontWeight: 700, color: '#059669' }}>{Number(m.value || 0).toFixed(1)} L</span>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ fontWeight: 600, color: '#64748B' }}>Volt</span>
                    <span style={{ fontWeight: 700, color: '#2563EB' }}>{activePoint.voltage !== undefined && activePoint.voltage !== null ? Number(activePoint.voltage).toFixed(1) : '-'} V</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ fontWeight: 600, color: '#64748B' }}>Odo</span>
                    <span style={{ fontWeight: 700, color: '#2563EB' }}>{odoText}</span>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ fontWeight: 600, color: '#64748B' }}>Fuel</span>
                    <span style={{ fontWeight: 700, color: '#059669' }}>{activePoint.fuel !== undefined && activePoint.fuel !== null ? Number(activePoint.fuel).toFixed(2) : '0.00'} L</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ fontWeight: 600, color: '#64748B' }}>Volt</span>
                    <span style={{ fontWeight: 700, color: '#2563EB' }}>{activePoint.voltage !== undefined && activePoint.voltage !== null ? Number(activePoint.voltage).toFixed(1) : '-'} V</span>
                  </div>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ fontWeight: 600, color: '#64748B' }}>Odo</span>
                    <span style={{ fontWeight: 700, color: '#2563EB' }}>{odoText}</span>
                  </div>
                </>
              )}
            </div>

            <LocationDisplay lat={activePoint.lat} lng={activePoint.lng} compact />
          </div>
        );
      })()}

      {/* One stack for the floating history cards: they can never overlap each other (stoppage on top, refill below) */}
      <div
        id="history-card-stack"
        style={{
          position: 'absolute',
          top: (typeof window !== 'undefined' && window.innerWidth >= 768 && leftPanelWidth > 0) ? '14px' : '56px',
          left: (typeof window !== 'undefined' && window.innerWidth >= 768 && leftPanelWidth > 0) ? `${leftPanelWidth + 10}px` : '10px',
          zIndex: 990,
          display: 'flex',
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          width: 'max-content',
          maxWidth: '520px',
          gap: '8px',
          maxHeight: 'calc(100% - 210px)',
          overflowY: 'auto',
          pointerEvents: 'none'
        }}
      >
      {/* Refill floating card */}
      {displayedRefill && (() => {
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
        const ev = displayedRefill;
        const isTheft = ev._kind === 'theft';
        const accent = isTheft ? '#dc2626' : '#16a34a';
        const tint = isTheft ? '#fef2f2' : '#f0fdf4';
        const ring = isTheft ? 'rgba(220,38,38,0.28)' : 'rgba(22,163,74,0.28)';
        const row = { paddingBottom: '4px', fontWeight: 600 };
        const val = { paddingBottom: '4px', textAlign: 'right', fontWeight: 700 };
        return (
          <div
            id="history-refill-card"
            onMouseEnter={() => { if (refillTimerRef.current) { clearTimeout(refillTimerRef.current); refillTimerRef.current = null; } }}
            onMouseLeave={() => { if (refillTimerRef.current) clearTimeout(refillTimerRef.current); refillTimerRef.current = setTimeout(() => setDisplayedRefill(null), 4000); }}
            style={{ position: 'relative', pointerEvents: 'auto', flex: '0 0 auto', background: '#ffffff', borderRadius: '10px', padding: '10px 12px', boxShadow: `0 0 0 4px ${ring}, 0 8px 22px rgba(15,23,42,0.25)`, border: `2px solid ${accent}`, width: '215px', maxWidth: 'calc(100% - 20px)', fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '11.5px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 800, color: accent, background: tint, margin: '-10px -12px 8px', padding: '8px 12px', borderRadius: '8px 8px 0 0', borderBottom: `1px solid ${accent}`, fontSize: '12.5px' }}>
              <span>{isTheft ? `Fuel Theft -${Number(ev.liters).toFixed(1)} L` : `Fuel Refill +${Number(ev.liters).toFixed(1)} L`}</span>
              <button type="button" onClick={() => setDisplayedRefill(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: '14px', lineHeight: 1 }}>×</button>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', color: '#334155', marginBottom: '8px' }}>
              <tbody>
                <tr><td style={row}>Date &amp; Time</td><td style={val}>{formatLocalTime(ev.startTime)}</td></tr>
                <tr><td style={row}>Fuel Before</td><td style={val}>{Number(ev.startFuel).toFixed(1)} L</td></tr>
                <tr><td style={row}>Fuel After</td><td style={val}>{Number(ev.endFuel).toFixed(1)} L</td></tr>
                <tr><td style={row}>{isTheft ? 'Fuel Stolen' : 'Fuel Added'}</td><td style={{ ...val, color: accent }}>{isTheft ? '-' : '+'}{Number(ev.liters).toFixed(1)} L</td></tr>
              </tbody>
            </table>
            <div style={{ textAlign: 'center', color: '#64748B', fontSize: '10.5px', background: '#f8fafc', padding: '6px', borderRadius: '4px' }}>
              <LocationDisplay lat={Number(ev.lat)} lng={Number(ev.lng)} />
            </div>
          </div>
        );
      })()}

      {/* 5-Second Stoppage Floating Card (Positioned cleanly beside Fleet drawer when open, or top-left when collapsed) */}
      {displayedStoppage && (() => {
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768;
        const stopLeft = isDesktop && leftPanelWidth > 0 ? `${leftPanelWidth + 10}px` : '10px';
        const stopTop = isDesktop && leftPanelWidth > 0 ? '14px' : '56px';
        return (
        <div
          id="history-stoppage-card"
          onMouseEnter={handleStoppageMouseEnter}
          onMouseLeave={handleStoppageMouseLeave}
          style={{
            position: 'relative',
            pointerEvents: 'auto',
            flex: '0 0 auto',
            background: '#ffffff',
            borderRadius: '10px',
            padding: '10px 12px',
            boxShadow: '0 8px 22px rgba(15,23,42,0.2)',
            border: '1px solid #cbd5e1',
            width: '215px',
            maxWidth: 'calc(100% - 20px)',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            animation: 'fadeIn 0.2s ease-out'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '6px', marginBottom: '8px' }}>
            <div style={{ fontWeight: 800, color: '#ef4444', fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              Vehicle Stopped
            </div>
            <button
              type="button"
              onClick={() => setDisplayedStoppage(null)}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: '2px 5px',
                borderRadius: '4px',
                fontSize: '13px',
                fontWeight: 700,
                lineHeight: 1
              }}
              title="Close stoppage card"
            >
              ✕
            </button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', color: '#334155', marginBottom: '8px', fontSize: '11px' }}>
            <tbody>
              <tr>
                <td style={{ paddingBottom: '4px', fontWeight: 600, color: '#475569' }}>Stopped</td>
                <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700 }}>{formatLocalTime(displayedStoppage.startTime)}</td>
              </tr>
              <tr>
                <td style={{ paddingBottom: '4px', fontWeight: 600, color: '#475569' }}>Started</td>
                <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700 }}>{formatLocalTime(displayedStoppage.endTime)}</td>
              </tr>
              <tr>
                <td style={{ paddingBottom: '2px', fontWeight: 600, color: '#475569' }}>Duration</td>
                <td style={{ paddingBottom: '2px', textAlign: 'right', fontWeight: 800, color: '#ef4444' }}>{formatDuration(displayedStoppage.durationMs)}</td>
              </tr>
            </tbody>
          </table>
          <div style={{ textAlign: 'center', color: '#64748B', fontSize: '10.5px', background: '#f8fafc', padding: '5px 6px', borderRadius: '6px', marginBottom: '8px', lineHeight: '1.3' }}>
            <LocationDisplay lat={displayedStoppage.lat} lng={displayedStoppage.lng} />
          </div>
          <a
            href={`https://maps.google.com/?q=${displayedStoppage.lat},${displayedStoppage.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'block', textAlign: 'center', background: '#2563EB', color: '#FFFFFF', padding: '6px 0', borderRadius: '6px', textDecoration: 'none', fontWeight: 700, fontSize: '11px', transition: 'background 0.2s', marginBottom: '6px' }}
          >
            View in Google Maps
          </a>
          {onSetGeofence && (
            <button
              type="button"
              onClick={() => {
                onSetGeofence(displayedStoppage);
                setDisplayedStoppage(null);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
                width: '100%',
                background: '#059669',
                color: '#FFFFFF',
                padding: '6px 0',
                borderRadius: '6px',
                border: 'none',
                fontWeight: 700,
                fontSize: '11px',
                cursor: 'pointer',
                boxShadow: '0 2px 4px rgba(16,185,129,0.25)'
              }}
            >
              🛡️ Set Geofence Here
            </button>
          )}
        </div>
        );
      })()}
      </div>

      <style>
        {`
          .leaflet-top.leaflet-left {
            margin-top: 55px !important;
            margin-left: 6px !important;
          }
        `}
      </style>
      <MapContainer
        key={location.pathname}
        center={
          activePoint && activePoint.lat && activePoint.lng && isValidCoord(activePoint.lat, activePoint.lng)
            ? [parseFloat(activePoint.lat), parseFloat(activePoint.lng)]
            : (points && points.length > 0 && isValidCoord(points[0].lat, points[0].lng)
              ? [parseFloat(points[0].lat), parseFloat(points[0].lng)]
              : center)
        }
        zoom={16}
        maxZoom={22}
        className="w-full h-full"
        zoomControl={false}
      >
        {/* Inherit map type (Google / Satellite) directly from Live Map without layer switcher */}
        {mapType === 'satellite' ? (
          <TileLayer
            attribution='&copy; Google'
            url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
            maxNativeZoom={20}
            maxZoom={22}
          />
        ) : (
          <TileLayer
            attribution='&copy; Google'
            url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
            maxNativeZoom={20}
            maxZoom={22}
          />
        )}

        {points.length > 0 && (
          <RecenterMap
            activePoint={activePoint}
            points={points}
            isPlaying={isPlaying}
            rightPanelWidth={rightPanelWidth}
            leftPanelWidth={leftPanelWidth}
            isStoppageOpen={Boolean(displayedStoppage)}
          />
        )}
        <MapResizer />


        {/* Premium Modern Route Path (Base Line) */}
        {drawSegments.map((seg, idx) => seg.pts.length > 1 && (
          <React.Fragment key={`route-group-${idx}`}>
            {/* Soft shadow effect underneath the line */}
            <Polyline
              positions={seg.pts}
              color="#0f172a"
              weight={6}
              opacity={0.15}
              lineCap="round"
              lineJoin="round"
              dashArray={seg.dashed ? '8, 8' : undefined}
            />
            {/* Crisp modern primary line (dashed = estimated road path across a gap in data) */}
            <Polyline
              positions={seg.pts}
              color="#3B82F6"
              weight={4}
              opacity={0.8}
              lineCap="round"
              lineJoin="round"
              dashArray={seg.dashed ? '8, 8' : undefined}
            />
          </React.Fragment>
        ))}

        {/* Data Gap Lines (Red Dashed Polylines & Alert Markers where data was not received) */}
        {gapSegments.map((gap, idx) => (
          <React.Fragment key={`gap-group-${idx}`}>
            {/* Red shadow glow */}
            <Polyline
              positions={gap.positions}
              color="#7f1d1d"
              weight={6}
              opacity={0.2}
              lineCap="round"
              lineJoin="round"
            />
            {/* Primary Red Dashed Line connecting the points across the gap */}
            <Polyline
              positions={gap.positions}
              color="#ef4444"
              weight={4}
              dashArray="6, 8"
              opacity={0.95}
              lineCap="round"
              lineJoin="round"
            >
              <Popup
                className="premium-popup modern-hover-card"
                autoPan={true}
                autoPanPaddingTopLeft={[110, 75]}
                autoPanPaddingBottomRight={[safeRightPadding, 30]}
              >
                <div style={{ fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '11.5px', padding: '6px', minWidth: '220px', background: '#FFFFFF' }}>
                  <div style={{ fontWeight: 700, color: '#ef4444', borderBottom: '1px solid #fee2e2', paddingBottom: '6px', marginBottom: '8px', fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                    No Data Received
                  </div>
                  <div style={{ color: '#1e293b', fontWeight: 600, fontSize: '11.5px', marginBottom: '8px', lineHeight: '1.4' }}>
                    No data from <span style={{ color: '#ef4444', fontWeight: 700 }}>{formatLocalTime(gap.startTime)}</span> to <span style={{ color: '#ef4444', fontWeight: 700 }}>{formatLocalTime(gap.endTime)}</span>
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', color: '#334155', marginBottom: '8px' }}>
                    <tbody>
                      <tr>
                        <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Gap Duration</td>
                        <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#ef4444' }}>{formatDuration(gap.durationMs)}</td>
                      </tr>
                      {gap.distanceKm > 0.05 && (
                        <tr>
                          <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Distance Jump</td>
                          <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#64748b' }}>{gap.distanceKm.toFixed(2)} km</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  <div style={{ textAlign: 'center', color: '#64748B', fontSize: '10.5px', background: '#fef2f2', padding: '6px', borderRadius: '4px', border: '1px solid #fecaca' }}>
                    Signal lost / Device offline during this period
                  </div>
                </div>
              </Popup>
            </Polyline>

            {/* No-data circles removed: only the red dashed line marks a data gap (its popup still explains it) */}
          </React.Fragment>
        ))}

        {/* Premium Directional Markers (Distance-based dynamic spacing) */}
        {(() => {
          if (points.length < 2) return null;
          const arrowMarkers = [];

          // Get total distance to calculate optimal spacing
          const totalDistance = points[points.length - 1].cDist || 0;
          // Target around 12-15 markers across the whole trip so it's never cluttered. 
          // Enforce a minimum physical spacing of 1km so they never pile up when parked.
          const distanceInterval = Math.max(totalDistance / 15, 1.0);

          let lastMarkerDist = null;

          points.forEach((p, idx) => {
            if (!p.lat || !p.lng || idx === 0 || idx === points.length - 1) return;

            const currentDist = p.cDist || 0;

            // Only draw a marker if the vehicle has physically moved the required distance
            if (lastMarkerDist === null || currentDist - lastMarkerDist >= distanceInterval) {
              lastMarkerDist = currentDist;

              let heading = p.direction !== undefined ? p.direction : (p.course || 0);
              if (p.direction === undefined && !p.course && idx > 0) {
                const prev = points[idx - 1];
                const lat1 = prev.lat * Math.PI / 180;
                const lat2 = p.lat * Math.PI / 180;
                const dLon = (p.lng - prev.lng) * Math.PI / 180;
                const y = Math.sin(dLon) * Math.cos(lat2);
                const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
                heading = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
              }

              // Premium, elegant modern directional pin (Blue circle with white arrow)
              const arrowHtml = `<div style="background: #3B82F6; border: 2px solid #FFFFFF; border-radius: 50%; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" style="transform: rotate(${heading}deg);">
                  <path d="M5 15l7-7 7 7"/>
                </svg>
              </div>`;

              arrowMarkers.push(
                <Marker
                  key={`arrow-${idx}`}
                  position={[parseFloat(p.lat), parseFloat(p.lng)]}
                  icon={L.divIcon({ html: arrowHtml, className: '', iconSize: [16, 16], iconAnchor: [8, 8] })}
                  interactive={true}
                >
                  <Popup
                    className="premium-popup modern-hover-card"
                    autoPan={true}
                    autoPanPaddingTopLeft={[110, 75]}
                    autoPanPaddingBottomRight={[safeRightPadding, 30]}
                  >
                    <div style={{ fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '11.5px', padding: '6px', minWidth: '190px', background: '#FFFFFF' }}>
                      <div style={{ fontWeight: 700, color: '#1e293b', borderBottom: '1px solid #e2e8f0', paddingBottom: '6px', marginBottom: '8px', fontSize: '12.5px' }}>Route Point Details</div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', color: '#334155', marginBottom: '8px' }}>
                        <tbody>
                          <tr>
                            <td style={{ paddingBottom: '4px', fontWeight: 600 }}>LocTime</td>
                            <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#3B82F6' }}>{formatLocalTime(p.device_time)}</td>
                          </tr>
                          <tr>
                            <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Speed</td>
                            <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#3B82F6' }}>{Math.round(p.speed || 0)} km/h</td>
                          </tr>
                          <tr>
                            <td style={{ paddingBottom: '4px', fontWeight: 600 }}>DistCov</td>
                            <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#3B82F6' }}>{p.cDist !== undefined && p.cDist !== null ? Number(p.cDist).toFixed(2) : '0.00'} km</td>
                          </tr>
                          {getFuelDisplayMode(vehicle) !== 'none' && (
                          <tr>
                            <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Fuel</td>
                            <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#3B82F6' }}>{(() => { const fv = p.filtered_fuel ?? p.fuel ?? p.obd_data?.fuel ?? p.obd_data?.fuel_level; return fv !== undefined && fv !== null ? Number(fv).toFixed(2) : '0.00'; })()} L</td>
                          </tr>
                          )}
                          <tr>
                            <td style={{ paddingBottom: '0px', fontWeight: 600 }}>Odometer</td>
                            <td style={{ paddingBottom: '0px', textAlign: 'right', fontWeight: 700, color: '#3B82F6' }}>{(() => { const srv = p.odometer != null ? Number(p.odometer) : null; if (srv != null && !isNaN(srv)) return (srv >= 100 ? srv.toFixed(1) : srv.toFixed(2)) + ' km'; const base = parseFloat(vehicle?.metadata?.odometerReading) || (points[0]?.odometer ? Number(points[0].odometer) : 0); const val = base + (p.cDist || 0); return (val >= 100 ? val.toFixed(1) : val.toFixed(2)) + ' km'; })()}</td>
                          </tr>
                        </tbody>
                      </table>
                      <div style={{ textAlign: 'center', color: '#64748B', fontSize: '10.5px', background: '#f8fafc', padding: '4px', borderRadius: '4px' }}>
                        <LocationDisplay lat={p.lat} lng={p.lng} />
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            }
          });
          return arrowMarkers;
        })()}

        {/* Start Point Marker */}
        {points.length > 0 && (() => {
          const startPoint = points[0];
          const pos = [parseFloat(startPoint.lat), parseFloat(startPoint.lng)];
          return (
            <CircleMarker
              center={pos}
              radius={8}
              fillColor="#22c55e"
              color="#ffffff"
              weight={2.5}
              fillOpacity={1}
            >
              <Popup className="premium-popup">
                <div style={{ minWidth: '180px', fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '12px', padding: '2px' }}>
                  <div style={{ fontWeight: 800, color: '#22c55e', fontSize: '13px', borderBottom: '1px solid #E2E8F0', paddingBottom: '4px', marginBottom: '6px' }}>Start Location</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: '#475569' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748B', fontWeight: 600 }}>Time</span>
                      <span>{formatLocalTime(startPoint.device_time)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748B', fontWeight: 600 }}>Odometer</span>
                      <span>{startPoint.odometer ? `${Math.round(startPoint.odometer)} km` : '-'}</span>
                    </div>
                    <LocationDisplay lat={startPoint.lat} lng={startPoint.lng} />
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })()}

        {/* End Point Marker */}
        {points.length > 1 && (() => {
          const endPoint = points[points.length - 1];
          const pos = [parseFloat(endPoint.lat), parseFloat(endPoint.lng)];
          return (
            <CircleMarker
              center={pos}
              radius={8}
              fillColor="#ef4444"
              color="#ffffff"
              weight={2.5}
              fillOpacity={1}
            >
              <Popup className="premium-popup">
                <div style={{ minWidth: '180px', fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '12px', padding: '2px' }}>
                  <div style={{ fontWeight: 800, color: '#ef4444', fontSize: '13px', borderBottom: '1px solid #E2E8F0', paddingBottom: '4px', marginBottom: '6px' }}>End / Latest Location</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: '#475569' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748B', fontWeight: 600 }}>Time</span>
                      <span>{formatLocalTime(endPoint.device_time)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748B', fontWeight: 600 }}>Speed</span>
                      <span>{formatSpeed(endPoint.speed)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748B', fontWeight: 600 }}>Odometer</span>
                      <span>{endPoint.odometer ? `${Math.round(endPoint.odometer)} km` : '-'}</span>
                    </div>
                    <LocationDisplay lat={endPoint.lat} lng={endPoint.lng} />
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })()}

        {/* Fuel markers: confirmed refills (green) and thefts (red): date/time, fuel before -> after, location */}
        {fuelEvents.map((ev, idx) => (
          <Marker
            key={`fuel-${ev._kind}-${ev.id || idx}`}
            position={[Number(ev.lat), Number(ev.lng)]}
            zIndexOffset={1200}
            eventHandlers={{ click: () => triggerRefillCard(ev) }}
            icon={L.divIcon({
              html: ev._kind === 'theft'
                ? `<div style="background:#dc2626;border:3px solid #FFFFFF;border-radius:50%;width:40px;height:40px;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 4px rgba(220,38,38,0.32),0 3px 10px rgba(0,0,0,0.45);">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
              </div>`
                : `<div style="background:#16a34a;border:3px solid #FFFFFF;border-radius:50%;width:40px;height:40px;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 4px rgba(22,163,74,0.30),0 3px 10px rgba(0,0,0,0.45);">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v17"/><path d="M15 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-3-3"/><path d="M3 22h12"/><path d="M6 9h6"/></svg>
              </div>`,
              className: '',
              iconSize: [40, 40],
              iconAnchor: [20, 20]
            })}
          >
          </Marker>
        ))}

        {/* Stoppage Markers */}
        {/* Numbered 1..N in time order; when the History page passes its stop list the numbers match the Stoppage tab */}
        {(Array.isArray(stopMarkers) && stopMarkers.length > 0
          ? stopMarkers
          : stoppages.map((s, i) => ({ ...s, index: i + 1 }))
        ).map((stop, idx) => {
          // A stop with a refill sits under the large fuel icon: move its number to that icon's corner, on top
          const underFuelIcon = fuelEvents.some(ev => isSameVisit(stop, ev));
          return (
          <Marker
            key={`stop-${idx}`}
            position={[stop.lat, stop.lng]}
            zIndexOffset={underFuelIcon ? 1300 : 0}
            eventHandlers={{
              click: () => {
                triggerStoppageCard(stop);
              }
            }}
            icon={L.divIcon({
              html: `<div style="background: #ef4444; border: 2px solid #FFFFFF; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">
                <span style="color: white; font-size: ${String(stop.index ?? idx + 1).length > 2 ? 9 : 11}px; font-weight: 800; line-height: 1;">${stop.index ?? idx + 1}</span>
              </div>`,
              className: '',
              iconSize: [24, 24],
              iconAnchor: underFuelIcon ? [-6, 30] : [12, 12]
            })}
          >
            <Popup
              className="premium-popup modern-hover-card"
              autoPan={true}
              autoPanPaddingTopLeft={[110, 75]}
              autoPanPaddingBottomRight={[safeRightPadding, 30]}
            >
              <div style={{ fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '11.5px', padding: '6px', minWidth: '220px', background: '#FFFFFF' }}>
                <div style={{ fontWeight: 700, color: '#ef4444', borderBottom: '1px solid #e2e8f0', paddingBottom: '6px', marginBottom: '8px', fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                  Stop {stop.index ?? idx + 1} ({formatDuration(stop.durationMs)})
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', color: '#334155', marginBottom: '8px' }}>
                  <tbody>
                    <tr>
                      <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Stopped At</td>
                      <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700 }}>{formatLocalTime(stop.startTime)}</td>
                    </tr>
                    <tr>
                      <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Started At</td>
                      <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700 }}>{formatLocalTime(stop.endTime)}</td>
                    </tr>
                    <tr>
                      <td style={{ paddingBottom: '4px', fontWeight: 600 }}>Duration</td>
                      <td style={{ paddingBottom: '4px', textAlign: 'right', fontWeight: 700, color: '#ef4444' }}>{formatDuration(stop.durationMs)}</td>
                    </tr>
                  </tbody>
                </table>
                <div style={{ textAlign: 'center', color: '#64748B', fontSize: '10.5px', background: '#f8fafc', padding: '6px', borderRadius: '4px', marginBottom: '6px' }}>
                  <LocationDisplay lat={stop.lat} lng={stop.lng} />
                </div>
                <a
                  href={`https://maps.google.com/?q=${stop.lat},${stop.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ display: 'block', textAlign: 'center', background: '#3B82F6', color: '#FFFFFF', padding: '6px 0', borderRadius: '4px', textDecoration: 'none', fontWeight: 600, fontSize: '11px' }}
                >
                  View in Google Maps
                </a>
                {onSetGeofence && (
                  <button
                    type="button"
                    onClick={() => onSetGeofence(stop)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      width: '100%',
                      background: '#10B981',
                      color: '#FFFFFF',
                      padding: '6px 0',
                      borderRadius: '4px',
                      border: 'none',
                      fontWeight: 700,
                      fontSize: '11px',
                      cursor: 'pointer',
                      marginTop: '6px',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                    }}
                  >
                    🛡️ Set Geofence Here
                  </button>
                )}
              </div>
            </Popup>
          </Marker>
          );
        })}

        {/* Active Animated Playback Marker (real rotating top-down vehicle locked onto the trail) */}
        {activePoint && activePoint.lat && activePoint.lng && isValidCoord(activePoint.lat, activePoint.lng) && (
          <PlaybackVehicleMarker
            activePoint={activePoint}
            validPoints={validPoints}
            validCurrentIndex={validCurrentIndex}
            icon={activeVehicleIcon}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            snappedGaps={snappedGaps}
            activeMarkerRef={activeMarkerRef}
            rightPanelWidth={rightPanelWidth}
            leftPanelWidth={leftPanelWidth}
            isStoppageOpen={Boolean(displayedStoppage)}
          />
        )}


      </MapContainer>
    </div>
  );
};

export default RouteMap;
