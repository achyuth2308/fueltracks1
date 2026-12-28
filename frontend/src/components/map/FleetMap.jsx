import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import { MapContainer, TileLayer, Marker, Tooltip, Polyline, Popup, useMap, Circle, LayerGroup } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import L from 'leaflet';
import { Truck, User, Compass } from 'lucide-react';
import { formatSpeed, formatVoltage, formatDirection, formatOdometer, formatFuel, getBatteryStatus } from '../../utils/formatUtils';
import { formatLocalTime, getNoDataDuration, getVehicleExpiryStatus, formatVehicleExpiryAlertMessage } from '../../utils/dateUtils';
import LocationDisplay from '../ui/LocationDisplay';
import VehicleLiveGaugesOverlay from '../ui/VehicleLiveGaugesOverlay';
import { useProfile } from '../../modules/profile/hooks/useProfile';
import { getFuelDisplayMode } from '../../utils/licenseUtils';
import { getVehicleTanksInfo } from '../../utils/tankUtils';



import { getVehicleRoute, snapRouteGaps } from '../../api/vehicleApi';

const getExpiryWarning = (vehicle) => {
  if (!vehicle) return null;
  const expireDateStr = typeof vehicle === 'string' ? vehicle : vehicle.licence_expire_date;
  if (!expireDateStr) return null;

  const status = getVehicleExpiryStatus(
    expireDateStr,
    typeof vehicle === 'object' ? vehicle.licence_issued_date : null,
    typeof vehicle === 'object' ? vehicle.metadata : null
  );

  if (status.isExpired) {
    return { type: 'expired', text: formatVehicleExpiryAlertMessage(vehicle?.name, status) };
  } else if (status.isExpiring) {
    return { type: 'expiring', text: formatVehicleExpiryAlertMessage(vehicle?.name, status) };
  }
  return null;
};

const formatCardDateTime = (dateStr) => {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = monthNames[d.getMonth()];
  const year = String(d.getFullYear()).slice(-2);
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${day}-${month}-${year} ${hours}:${mins}`;
};

// ── Live Route Plotting & Following for Selected Vehicle ─────────────
const VehicleRouteAndFit = ({ selectedVehicle, selectedVehicles = [], vehicles = [], showRoute = false, followSelected = false, onRouteFetched, isMultiMode = false }) => {
  const map = useMap();
  const [routePoints, setRoutePoints] = useState([]);
  const [liveTrail, setLiveTrail] = useState([]);
  const routePointsRef = useRef([]);
  routePointsRef.current = routePoints;
  const hasFitInitially = useRef(false);
  const prevVehicleIdRef = useRef(selectedVehicle?.id);
  const userDraggedMapRef = useRef(false);

  // Detect user map dragging so manual panning is allowed without live updates overriding it
  useEffect(() => {
    if (!map) return;
    const handleDragStart = () => {
      userDraggedMapRef.current = true;
    };
    map.on('dragstart', handleDragStart);
    return () => {
      map.off('dragstart', handleDragStart);
    };
  }, [map]);

  // Haversine distance in km
  const getDistance = (lat1, lon1, lat2, lon2) => {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const splitIntoSegments = (positions, maxDistKm = 50) => {
    const segs = [];
    let cur = [];
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      if (cur.length > 0) {
        const prev = cur[cur.length - 1];
        if (getDistance(prev[0], prev[1], p[0], p[1]) > maxDistKm) {
          segs.push(cur);
          cur = [p];
          continue;
        }
      }
      cur.push(p);
    }
    if (cur.length > 0) segs.push(cur);
    return segs;
  };

  // 1. Fetch today's route line
  useEffect(() => {
    const targetVehicleId = selectedVehicle?.id || (selectedVehicles && selectedVehicles[0]?.id);

    if (!showRoute || !targetVehicleId || isMultiMode) {
      setRoutePoints([]);
      setLiveTrail([]);
      return;
    }

    let cancelled = false;
    const fetchRoute = async () => {
      setRoutePoints([]);
      try {
        const today = new Date();
        const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0).toISOString();
        const end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59).toISOString();
        // Under server load the full-day query can time out, which left the trail as one long straight
        // chord of live points. Retry, and fall back to a smaller (last 3 h) window so a trail always shows.
        let res = null;
        const windows = [
          [start, end], [start, end],
          [new Date(Math.max(new Date(start).getTime(), Date.now() - 3 * 3600e3)).toISOString(), end],
        ];
        for (let i = 0; i < windows.length; i++) {
          if (cancelled) return;
          try {
            const r = await getVehicleRoute(targetVehicleId, { startDate: windows[i][0], endDate: windows[i][1] });
            if (r && r.success) { res = r; break; }
          } catch (e) { /* retry */ }
          await new Promise(r => setTimeout(r, 2500 * (i + 1)));
        }
        if (cancelled) return;
        if (!res) throw new Error('route unavailable after retries');

        if (res.success && res.data.length > 0) {
          const validPoints = res.data.filter(p => {
            const la = parseFloat(p.lat);
            const lo = parseFloat(p.lng);
            const spd = parseFloat(p.speed) || 0;
            return !isNaN(la) && !isNaN(lo) && la > 6.5 && la < 37.5 && lo > 68.0 && lo < 98.0 && spd >= 7;
          });
          setRoutePoints(validPoints);
          if (onRouteFetched) onRouteFetched(validPoints);
        } else {
          setRoutePoints([]);
          if (onRouteFetched) onRouteFetched([]);
        }
      } catch (err) {
        console.error('Failed to fetch route:', err);
      }
    };

    fetchRoute();
    // Coming back to the tab: rebuild the trail from the database so anything drawn while the tab was
    // in the background (straight chords, missing points) is replaced by the true route.
    let lastVisRefetch = 0;
    const onVisible = () => {
      if (document.hidden) return;
      const nowT = Date.now();
      if (nowT - lastVisRefetch < 15000) return;
      lastVisRefetch = nowT;
      setLiveTrail([]);
      fetchRoute();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible); };
  }, [selectedVehicle?.id, selectedVehicles?.[0]?.id, showRoute]);

  // 1. Zoom to selected vehicle instantly without dragging across the screen
  useEffect(() => {
    if (isMultiMode) return; // Do not auto-zoom to selectedVehicles[0] in multi-mode
    const targetVehicle = selectedVehicle || (selectedVehicles && selectedVehicles[0]);
    if (!targetVehicle?.id) return;

    userDraggedMapRef.current = false;

    let lat = parseFloat(targetVehicle.lat);
    let lng = parseFloat(targetVehicle.lng);
    const hasValidCoords = !isNaN(lat) && !isNaN(lng) && lat > 6.5 && lat < 37.5 && lng > 68.0 && lng < 98.0;

    if (hasValidCoords) {
      map.setView([lat, lng], 17, { animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVehicle?.id, selectedVehicles?.[0]?.id]);


  // 2. Zoom out/Fit Bounds when no vehicle selected
  useEffect(() => {
    let t1 = null;
    let t2 = null;

    if (!isMultiMode) {
      const targetVehicle = selectedVehicle || (selectedVehicles && selectedVehicles[0]);
      if (targetVehicle) {
        hasFitInitially.current = false;
        return;
      }
    }

    if (!hasFitInitially.current || isMultiMode) {
      // Don't trigger fit bounds or fallback if vehicles haven't loaded yet
      if (!vehicles || vehicles.length === 0) {
        return;
      }

      const validCoords = vehicles
        .filter(v => v.lat && v.lng)
        .map(v => [parseFloat(v.lat), parseFloat(v.lng)])
        .filter(coord => !isNaN(coord[0]) && !isNaN(coord[1]) && coord[0] !== 0 && coord[1] !== 0);

      if (validCoords.length > 0) {
        const bounds = L.latLngBounds(validCoords);
        t1 = setTimeout(() => {
          if (map && map.getContainer()) {
            try {
              map.invalidateSize();
              map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15, animate: false });
            } catch (e) {
              console.warn('Map fitBounds failed:', e.message);
            }
          }
        }, 100);
        hasFitInitially.current = true;
      } else {
        // Fallback: Default to Hyderabad city area at zoom 13 if no vehicle coords
        t2 = setTimeout(() => {
          if (map && map.getContainer()) {
            try {
              map.setView([17.3850, 78.4867], 13, { animate: false });
            } catch (e) {
              console.warn('Map fallback setView failed:', e.message);
            }
          }
        }, 100);
        hasFitInitially.current = true;
      }
    }

    return () => {
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
    };
  }, [selectedVehicle?.id, selectedVehicles?.[0]?.id, vehicles?.length, map, followSelected, isMultiMode]);

  // 3. Pan to follow vehicle as it moves in real time (unless user manually dragged the map away)
  useEffect(() => {
    const targetId = selectedVehicle?.id || (selectedVehicles && selectedVehicles[0]?.id);
    if (!followSelected || !targetId) { map._ftFollow = null; return; }

    // ALways fetch the freshest coordinate from the vehicles array
    const latestTarget = vehicles?.find(v => v.id === targetId);
    if (!latestTarget) return;

    let lat = parseFloat(latestTarget.lat);
    let lng = parseFloat(latestTarget.lng);
    const hasValidCoords = !isNaN(lat) && !isNaN(lng) && lat > 6.5 && lat < 37.5 && lng > 68.0 && lng < 98.0;

    let timeoutId;

    if (hasValidCoords) {
      const isNewVehicle = prevVehicleIdRef.current !== targetId;
      prevVehicleIdRef.current = targetId;

      const liveStatus = getVehicleStatus(latestTarget);
      const liveSpeed = (liveStatus === 'offline' || liveStatus === 'unreachable' || !latestTarget.is_online)
        ? 0
        : (parseFloat(latestTarget.current_speed ?? latestTarget.speed ?? 0) || 0);
      const isMovingTrailSpeed = liveSpeed >= 7;

      // Only pan if it's an update to the SAME vehicle and the user hasn't manually moved the map
      // Following is now done frame-by-frame by the marker glide (see VehicleMarker), so the map
      // moves continuously with the vehicle instead of hopping on each packet.
      map._ftFollow = { on: true, id: targetId, dragged: userDraggedMapRef };

      // Delay drawing the permanent trail by the exact duration of the marker animation (800ms).
      // While it's delayed, the VehicleMarker draws a temporary animated "pouring" line.
      // Trail points are now committed only when the marker has actually REACHED them (like the
      // mobile app's confirmed trail): VehicleMarker calls map._ftReached(id, lat, lng) when its glide
      // arrives (or is cut short by the next packet), so the trail can never run ahead of the marker.
      map._ftReached = (id, rLat, rLng) => {
        if (id !== targetId || !(liveSpeed >= 7)) return;
        // The history route fetched from the DB can already contain packets the marker has not reached
        // yet. Appending the marker's (older) position after those made the trail run ahead and then jump
        // back (zig-zag / fan of lines). Skip any reached point that lies BEHIND the trail's current end.
        {
          const rp = routePointsRef.current;
          if (rp.length >= 2) {
            const L = rp[rp.length - 1]; const K = rp[rp.length - 2];
            const kx = (parseFloat(L.lng) - parseFloat(K.lng)) * Math.cos((parseFloat(L.lat) * Math.PI) / 180);
            const ky = parseFloat(L.lat) - parseFloat(K.lat);
            const wx = (rLng - parseFloat(L.lng)) * Math.cos((parseFloat(L.lat) * Math.PI) / 180);
            const wy = rLat - parseFloat(L.lat);
            const behind = (kx * wx + ky * wy) < 0;
            const wMeters = Math.sqrt(wx * wx + wy * wy) * 111320;
            if (behind && wMeters < 1500) return;
          }
        }
        setRoutePoints(prev => {
          const last = prev[prev.length - 1];
          if (!last || last.lat !== rLat || last.lng !== rLng) return [...prev, { lat: rLat, lng: rLng }];
          return prev;
        });
        setLiveTrail(prev => {
          const nextList = [...prev, [rLat, rLng]];
          if (nextList.length > 10) nextList.shift();
          return nextList;
        });
      };

      const delay = 0;

      timeoutId = setTimeout(() => {
        if (!isNewVehicle) return; // existing vehicle: marker glide commits the trail
        if (!isMovingTrailSpeed) {
          setLiveTrail([]);
          return;
        }

        // Append the live point to the route trail only when vehicle speed >= 7 km/h
        setRoutePoints(prev => {
          const base = isNewVehicle ? [] : prev;
          const last = base[base.length - 1];
          if (!last || last.lat !== lat || last.lng !== lng) {
            return [...base, { lat, lng }];
          }
          return base;
        });

        // Keep a trail of the last 10 points for the dashed line
        setLiveTrail(prev => {
          const base = isNewVehicle ? [] : prev;
          const nextList = [...base, [lat, lng]];
          if (nextList.length > 10) nextList.shift();
          return nextList;
        });
      }, delay);
    }

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [selectedVehicle?.id, selectedVehicles?.[0]?.id, vehicles, map, followSelected]);

  const positions = routePoints.length > 0 ? routePoints.map(p => [parseFloat(p.lat), parseFloat(p.lng)]) : [];

  // ── Road snapping for GPS gaps ───────────────────────────────────────────────────────────────
  // Where the device sent no packets for a stretch, the line between the two points is a straight chord.
  // Ask the server for the road path between them (cached server-side) and draw that, dashed.
  const [snapped, setSnapped] = useState({});            // key -> [[lat,lng],...] | null
  const snapTriedRef = useRef(new Set());
  const gapKey = (a, b) => `${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}`;
  useEffect(() => {
    if (!showRoute || isMultiMode || positions.length < 2) return;
    const t = setTimeout(async () => {
      const todo = [];
      for (let i = 1; i < positions.length; i++) {
        const a = positions[i - 1]; const b = positions[i];
        if (!(a && b) || isNaN(a[0]) || isNaN(b[0])) continue;
        const km = getDistance(a[0], a[1], b[0], b[1]);
        if (km < 0.15 || km > 8) continue;
        const k = gapKey(a, b);
        if (snapTriedRef.current.has(k)) continue;
        todo.push({ k, a, b });
      }
      const batch = todo.slice(-30); // newest gaps first priority
      if (!batch.length) return;
      batch.forEach(g => snapTriedRef.current.add(g.k));
      try {
        const res = await snapRouteGaps(batch.map(g => ({ a: g.a, b: g.b })));
        const add = {};
        batch.forEach((g, i) => { add[g.k] = (res[i] && res[i].path) || null; });
        setSnapped(prev => ({ ...prev, ...add }));
      } catch (_) { /* keep straight lines */ }
    }, 1500);
    return () => clearTimeout(t);
  }, [routePoints.length, showRoute, isMultiMode]);

  // Build drawable pieces: solid runs of real points, and dashed road paths for snapped gaps.
  const pieces = (() => {
    const out = [];
    let solid = [];
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      if (i > 0) {
        const a = positions[i - 1];
        const path = snapped[gapKey(a, p)];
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
    return out;
  })();
  const segments = pieces.flatMap(pc => (pc.dashed ? [pc.pts] : splitIntoSegments(pc.pts)).map(pts => ({ pts, dashed: pc.dashed })));
  const startPoint = positions[0] || null;

  const startFlagIcon = L.divIcon({
    html: `<div style="
      display:flex;align-items:center;gap:4px;
      background:#16a34a;color:#fff;
      font-size:10px;font-weight:800;
      padding:3px 7px 3px 5px;
      border-radius:6px;
      border:2px solid #fff;
      box-shadow:0 2px 8px rgba(0,0,0,0.35);
      white-space:nowrap;
      line-height:1.2;
      font-family:system-ui,sans-serif;
    ">
      <span style="font-size:13px;line-height:1;">🚩</span>
      <span>Start</span>
    </div>
    <div style="
      width:2px;height:8px;
      background:#16a34a;
      margin-left:10px;
      box-shadow:0 1px 3px rgba(0,0,0,0.2);
    "></div>`,
    className: '',
    iconSize: [60, 36],
    iconAnchor: [2, 36],
    popupAnchor: [30, -36],
  });

  if (isMultiMode || !showRoute) return null;

  return (
    <>
      {segments.map((seg, idx) => seg.pts.length > 1 && (
        <React.Fragment key={idx}>
          <Polyline positions={seg.pts} color="#0EA5E9" weight={4} opacity={0.7} dashArray={seg.dashed ? '8 8' : undefined} />
          <Polyline positions={seg.pts} color="#38BDF8" weight={2} opacity={1} dashArray={seg.dashed ? '8 8' : undefined} />
        </React.Fragment>
      ))}

      {/* Start Flag at first route point */}
      {startPoint && (
        <Marker position={startPoint} icon={startFlagIcon} zIndexOffset={5000}>
          <Tooltip permanent={false} direction="top" offset={[28, -36]}>
            <span style={{ fontSize: '11px', fontWeight: 700 }}>Trip Start</span>
          </Tooltip>
        </Marker>
      )}

      {/* Live Trail Polyline (like VehicleMap) */}
      {liveTrail.length > 1 && (
        <Polyline
          positions={liveTrail}
          color="#3b82f6"
          weight={4}
          opacity={0.8}
          dashArray="5, 10"
        />
      )}
    </>
  );
};


import { getVehicleType, getVehicleStatus, STATUS_CONFIG, createPinIcon, createTeardropIcon } from '../../utils/markerUtils';

const VehicleMarker = ({ vehicle, isSelected, onMarkerClick, zIndexOffset = 0, liveRouteMetrics = {}, isMultiMode = false, suppressPopup = false }) => {
  const markerRef = useRef(null);
  const navigate = useNavigate();
  const map = useMap();

  // ── Smooth position animation (Rapido-style) ─────────────────────────
  const animFrameRef = useRef(null);
  const prevLatLngRef = useRef(null);
  const isMountedRef = useRef(false);
  const lastPacketAtRef = useRef(0);
  const packetGapRef = useRef(0);

  const status = getVehicleStatus(vehicle);
  const cfg = STATUS_CONFIG[status];
  const noGps = !!vehicle._noGps;
  const newLat = parseFloat(vehicle.lat);
  const newLng = parseFloat(vehicle.lng);
  const warning = getExpiryWarning(vehicle);
  // Paywall: hide expired vehicle marker completely from live map
  if (warning && warning.type === 'expired') {
    return null;
  }
  const clusterRank = vehicle._clusterRank || 0;
  const pxOffset = vehicle._pxOffset || 0;
  const speed = (status === 'offline' || status === 'unreachable' || !vehicle.is_online) ? 0 : Math.round(vehicle.current_speed || 0);
  const course = vehicle.current_direction || vehicle.direction || vehicle.course || vehicle.heading || 0;

  // ── KEY FIX: freeze the position prop at MOUNT TIME ──────────────────
  // react-leaflet watches position prop and calls marker.setLatLng() immediately
  // when it changes, which TELEPORTS the marker and breaks smooth animation.
  // By freezing this ref, only our rAF interpolation moves the marker.
  const initialPositionRef = useRef([newLat, newLng]);

  // Animate marker from old position to new position using rAF interpolation
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;

    const targetLat = newLat;
    const targetLng = newLng;

    // First mount — place instantly, no animation
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      prevLatLngRef.current = { lat: targetLat, lng: targetLng };
      marker.setLatLng([targetLat, targetLng]);
      return;
    }

    const prev = prevLatLngRef.current;
    if (!prev) {
      prevLatLngRef.current = { lat: targetLat, lng: targetLng };
      return;
    }

    // No change — skip animation
    if (prev.lat === targetLat && prev.lng === targetLng) return;

    // Cancel any running animation
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    // Browser tab in the background: requestAnimationFrame is paused, so a glide would never run and the
    // trail would miss every packet that arrived meanwhile (then fast-forward + straight lines on return).
    // Place the marker straight on the new packet and commit it to the trail right away instead.
    if (typeof document !== 'undefined' && document.hidden) {
      marker.setLatLng([targetLat, targetLng]);
      prevLatLngRef.current = { lat: targetLat, lng: targetLng };
      lastPacketAtRef.current = performance.now();
      if (map && map._ftReached) map._ftReached(vehicle.id, targetLat, targetLng);
      return;
    }

    const currentLatLng = marker.getLatLng();
    const fromLat = currentLatLng ? currentLatLng.lat : prev.lat;
    const fromLng = currentLatLng ? currentLatLng.lng : prev.lng;

    // Glide to the new packet over (about) the time the packets are actually arriving, so the
    // marker keeps moving at the vehicle's real pace and reaches the packet just as the next one
    // is due. It never runs ahead of the last known position, so it cannot snap back.
    const nowMs = performance.now();
    if (lastPacketAtRef.current) {
      const gap = nowMs - lastPacketAtRef.current;
      if (gap > 300 && gap < 300000) {
        packetGapRef.current = packetGapRef.current ? packetGapRef.current * 0.6 + gap * 0.4 : gap;
      }
    }
    lastPacketAtRef.current = nowMs;
    // Mobile-app parity: glide time = distance / speed (kinematic), clamped 2-10 s, but never longer
    // than ~1.3x the real packet gap so the marker cannot fall further and further behind.
    const dLatM = (targetLat - fromLat) * 111320;
    const dLngM = (targetLng - fromLng) * 111320 * Math.cos((targetLat * Math.PI) / 180);
    const strideMeters = Math.sqrt(dLatM * dLatM + dLngM * dLngM);
    let DURATION;
    if (speed >= 1.5) {
      const kinematicMs = (strideMeters / (Math.max(1.5, speed / 3.6))) * 1000;
      const gapCap = packetGapRef.current ? packetGapRef.current * 1.3 : 65000;
      // Up to 5 min so slow reporters (e.g. 1 packet/min) keep moving the whole gap, not 10 s then stop.
      DURATION = Math.min(300000, Math.max(2000, Math.min(kinematicMs, Math.max(2000, gapCap))));
    } else {
      DURATION = 600;
    }
    const startTime = performance.now();

    let pouringLine = null;

    const animate = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / DURATION, 1);
      // Linear or slight ease-out is better for continuous GPS updates so it doesn't stop/start abruptly
      const ease = t;

      const lat = fromLat + (targetLat - fromLat) * ease;
      const lng = fromLng + (targetLng - fromLng) * ease;

      if (marker && marker.setLatLng) {
        marker.setLatLng([lat, lng]);
      }

      // Keep the map centred on the followed vehicle every frame (unless the user dragged the map)
      const follow = map && map._ftFollow;
      if (follow && follow.on && follow.id === vehicle.id && !(follow.dragged && follow.dragged.current)) {
        // panBy (not setView) shifts the map pane without resetting every tile layer each frame
        const size = map.getSize();
        const pt = map.latLngToContainerPoint([lat, lng]);
        const dx = pt.x - size.x / 2;
        const dy = pt.y - size.y / 2;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) map.panBy([dx, dy], { animate: false });
      }

      // Draw the "pouring" trail behind the vehicle while it animates (only when speed >= 7 km/h)
      if (map && !isMultiMode && speed >= 7) {
        if (!pouringLine) {
          // Inner bright line
          pouringLine = L.polyline([[fromLat, fromLng], [lat, lng]], { color: "#38BDF8", weight: 3, opacity: 1 }).addTo(map);
        } else {
          pouringLine.setLatLngs([[fromLat, fromLng], [lat, lng]]);
        }
      }

      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(animate);
      } else {
        animFrameRef.current = null;
        prevLatLngRef.current = { lat: targetLat, lng: targetLng };
        if (map && map._ftReached) map._ftReached(vehicle.id, targetLat, targetLng);
        // Clean up the temporary pouring line (the permanent route line takes over now)
        if (pouringLine) {
          pouringLine.remove();
          pouringLine = null;
        }
      }
    };

    animFrameRef.current = requestAnimationFrame(animate);
    prevLatLngRef.current = { lat: targetLat, lng: targetLng };

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
        // Glide was cut short by the next packet: commit the point the marker actually reached
        const cur = marker && marker.getLatLng && marker.getLatLng();
        if (cur && map && map._ftReached) map._ftReached(vehicle.id, cur.lat, cur.lng);
      }
      if (pouringLine) {
        pouringLine.remove();
        pouringLine = null;
      }
    };
  }, [newLat, newLng]);

  // Open/close popup on selection
  useEffect(() => {
    if (isSelected && markerRef.current) {
      try {
        map.closePopup();
        markerRef.current.openPopup();
      } catch (e) {
        console.error("Popup open error:", e);
      }
    } else if (!isSelected && markerRef.current) {
      markerRef.current.closePopup();
    }
  }, [isSelected, map]);

  // Memoize the initial icon so react-leaflet never destroys the DOM node during position updates
  const initialIcon = useMemo(() => {
    return createPinIcon(vehicle, noGps, clusterRank, { speed, course, status, showPlateLabel: true, pxOffset });
  }, [isMultiMode, isSelected]); // Only run once on mount

  // Manually update the icon HTML when properties change.
  // Only touch the DOM when the generated HTML really changed: this effect re-runs on every parent render
  // (the vehicle object is rebuilt each time), and rewriting identical innerHTML restarts the pin's CSS
  // animations and repaints the label, which showed up as flickering markers.
  const lastIconHtmlRef = useRef(initialIcon && initialIcon.options ? initialIcon.options.html : null);
  useEffect(() => {
    if (markerRef.current && markerRef.current._icon) {
      const newIcon = createPinIcon(vehicle, noGps, clusterRank, { speed, course, status, showPlateLabel: true, pxOffset });
      const html = newIcon.options.html;
      if (html === lastIconHtmlRef.current) return;
      lastIconHtmlRef.current = html;
      markerRef.current._icon.innerHTML = html;
    }
  }, [speed, course, status, noGps, clusterRank, pxOffset, vehicle, isMultiMode, isSelected]);

  return (
    <Marker
      position={initialPositionRef.current}  // ← frozen at mount; rAF handles all movement
      icon={initialIcon}
      ref={markerRef}
      zIndexOffset={zIndexOffset}
      eventHandlers={{
        click: () => {
          if (onMarkerClick) onMarkerClick(vehicle);
          if (markerRef.current && !suppressPopup) markerRef.current.openPopup();
        }
      }}
    >
      {!suppressPopup && (
      <Popup
        className="legacy-style-popup"
        closeButton={true}
        minWidth={380}
        maxWidth={440}
        offset={[0, -5]}
        autoPan={true}
        autoPanPaddingTopLeft={[20, 20]}
        autoPanPaddingBottomRight={[20, 130]}
      >
        <div style={{ minWidth: '340px', fontFamily: "'Inter', system-ui, -apple-system, sans-serif", fontSize: '10px', padding: '2px 0' }}>
          {/* Modern Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '6px', marginBottom: '6px', borderBottom: '1px solid #E2E8F0' }}>
            <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', letterSpacing: '0.01em' }}>{vehicle.name}</span>
          </div>
          {/* No GPS notice */}
          {noGps && (
            <div style={{ marginBottom: '6px', padding: '4px 8px', borderRadius: '6px', background: '#F3F4F6', border: '1px solid #D1D5DB', color: '#6B7280', fontSize: '11px', fontWeight: 600 }}>
              📍 No GPS location yet — placeholder position
            </div>
          )}

          {/* Expiry Warning */}
          {warning && (
            <div style={{ marginBottom: '6px', padding: '4px 8px', borderRadius: '6px', background: warning.type === 'expired' ? '#FEF2F2' : '#FFFBEB', border: `1px solid ${warning.type === 'expired' ? '#FECACA' : '#FDE68A'}`, color: warning.type === 'expired' ? '#EF4444' : '#F59E0B', fontSize: '11px', fontWeight: 700 }}>
              ⚠️ {warning.text}
            </div>
          )}

          {/* Table Grid matching Screenshot */}
          <table className="vd-two" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', lineHeight: '1.5' }}>
            <tbody>
              <tr>
                <td style={{ color: '#64748b', fontWeight: 600, padding: '2.5px 0', width: '105px' }}>Today Distance</td>
                <td style={{ color: '#0f172a', fontWeight: 700, padding: '2.5px 0' }}>
                  {liveRouteMetrics[vehicle.id]?.cDist !== undefined ? Number(liveRouteMetrics[vehicle.id].cDist).toFixed(2) : (Number(vehicle.today_distance) || 0).toFixed(2)} kms
                </td>
              </tr>
              {getFuelDisplayMode(vehicle) !== 'none' && vehicle.current_fuel !== undefined && vehicle.current_fuel !== null && Number(vehicle.current_fuel) >= 0 && (() => {
                const isManual = getFuelDisplayMode(vehicle) === 'ns';

                const tanksInfo = getVehicleTanksInfo(vehicle);

                if (!isManual) {
                  if (tanksInfo.hasTwoTanks) {
                    return (
                      <>
                        <tr>
                          <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Fuel (Total)</td>
                          <td style={{ color: '#0284c7', fontWeight: 700, padding: '2px 0' }}>
                            {Number(tanksInfo.totalFuel || 0).toFixed(2)} L {tanksInfo.totalCapacity ? `(${tanksInfo.totalPercentage}%)` : ''}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>{tanksInfo.tank1.name} Fuel</td>
                          <td style={{ color: '#0284c7', fontWeight: 700, padding: '2px 0' }}>
                            {Number(tanksInfo.tank1.litres || 0).toFixed(2)} L {tanksInfo.tank1.capacity ? `(${tanksInfo.tank1.percentage}%)` : ''}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>{tanksInfo.tank2.name} Fuel</td>
                          <td style={{ color: '#0284c7', fontWeight: 700, padding: '2px 0' }}>
                            {Number(tanksInfo.tank2.litres || 0).toFixed(2)} L {tanksInfo.tank2.capacity ? `(${tanksInfo.tank2.percentage}%)` : ''}
                          </td>
                        </tr>
                      </>
                    );
                  }

                  // Physical hardware sensor: show how much is in the tank
                  return (
                    <tr>
                      <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Fuel</td>
                      <td style={{ color: '#0284c7', fontWeight: 700, padding: '2px 0' }}>
                        {Number(vehicle.current_fuel || 0).toFixed(2)} L {vehicle.tank_capacity ? `(${Math.min(100, Math.round((Number(vehicle.current_fuel) / Number(vehicle.tank_capacity)) * 100))}%)` : ''}
                      </td>
                    </tr>
                  );
                }

                // Manual fuel: show Estimated Fuel, Fuel Used (consumption), and Estimated Range (km vehicle can run with current fuel)
                const mileage = parseFloat(vehicle.manual_mileage || vehicle.metadata?.expectedMileage || vehicle.expected_mileage || 8.0);
                const fuelUsed = vehicle.manual_fuel_consumed !== undefined && vehicle.manual_fuel_consumed !== null && Number(vehicle.manual_fuel_consumed) > 0
                  ? Number(vehicle.manual_fuel_consumed)
                  : (Number(vehicle.today_distance || 0) > 0 && mileage > 0 ? (Number(vehicle.today_distance) / mileage) : 0);
                const estRange = vehicle.manual_estimated_range !== undefined && vehicle.manual_estimated_range !== null && Number(vehicle.manual_estimated_range) > 0
                  ? Number(vehicle.manual_estimated_range)
                  : (Number(vehicle.current_fuel || 0) > 0 && mileage > 0 ? (Number(vehicle.current_fuel) * mileage) : 0);

                return (
                  <>
                    <tr>
                      <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Non-Sensor Fuel</td>
                      <td style={{ color: '#0284c7', fontWeight: 700, padding: '2px 0' }}>
                        {Number(vehicle.current_fuel || 0).toFixed(2)} L {vehicle.tank_capacity ? `(${Math.min(100, Math.round((Number(vehicle.current_fuel) / Number(vehicle.tank_capacity)) * 100))}%)` : ''}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Fuel Used</td>
                      <td style={{ color: '#ea580c', fontWeight: 700, padding: '2px 0' }}>
                        {fuelUsed.toFixed(1)} L
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Range</td>
                      <td style={{ color: '#16a34a', fontWeight: 700, padding: '2px 0' }}>
                        {Math.round(estRange)} kms
                      </td>
                    </tr>
                  </>
                );
              })()}
              {getNoDataDuration(vehicle.last_seen) && (status === 'offline' || status === 'nodata') ? (
                <>
                  <tr>
                    <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>No Data</td>
                    <td style={{ color: '#ef4444', fontWeight: 700, padding: '2px 0' }}>{getNoDataDuration(vehicle.last_seen)}</td>
                  </tr>
                  <tr>
                    <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Reason</td>
                    {(() => {
                      let label = vehicle.status_reason?.label || null;
                      let action = vehicle.status_reason?.action || '';
                      if (!label) {
                        const rawV = vehicle.voltage ?? vehicle.last_voltage ?? vehicle.ext_voltage;
                        const rawB = vehicle.battery ?? vehicle.last_battery;
                        const rawG = vehicle.gsm_signal ?? vehicle.last_gsm_signal;
                        const rawS = vehicle.satellites ?? vehicle.last_satellites;
                        const rawIgn = vehicle.current_ignition !== undefined ? vehicle.current_ignition : (vehicle.ignition ?? vehicle.last_ignition);
                        const volt = rawV !== null && rawV !== undefined && rawV !== '' ? Number(rawV) : null;
                        const batt = rawB !== null && rawB !== undefined && rawB !== '' ? Number(rawB) : null;
                        const gsm = rawG !== null && rawG !== undefined && rawG !== '' ? Number(rawG) : null;
                        const sats = rawS !== null && rawS !== undefined && rawS !== '' ? Number(rawS) : null;
                        if (volt !== null && !isNaN(volt) && volt <= 0.5) {
                          label = 'Power Disconnected';
                          action = 'Send technician (check main power / fuse / wiring)';
                        } else if (batt !== null && !isNaN(batt) && batt > 0 && batt < 20) {
                          label = 'Low Battery';
                          action = 'Check charging / send technician';
                        } else if (gsm !== null && !isNaN(gsm) && gsm >= 0 && gsm <= 5) {
                          label = 'Poor Network';
                          action = 'Try command later / check GSM signal & antenna';
                        } else if (sats !== null && !isNaN(sats) && sats === 0) {
                          label = 'No GPS Fix';
                          action = 'Try restart command / check sky visibility';
                        } else if (rawIgn === false) {
                          label = 'Ignition Off / Sleep';
                          action = 'Normal sleep or try wake-up command';
                        } else {
                          label = 'Server / SIM Disconnect';
                          action = 'Try IP/APN command; check SIM plan/data';
                        }
                      }
                      const color = (label === 'Power Disconnected' || label === 'Low Battery')
                        ? '#b91c1c'
                        : (label === 'Poor Network' || label === 'No GPS Fix')
                          ? '#b45309'
                          : '#ef4444';
                      return (
                        <td title={action} style={{ color, fontWeight: 700, padding: '2px 0' }}>
                          {label}
                        </td>
                      );
                    })()}
                  </tr>
                </>
              ) : (!vehicle.last_seen || status === 'unreachable' || status === 'unavailable') ? (
                <>
                  <tr>
                    <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Status</td>
                    <td style={{ color: '#94a3b8', fontWeight: 700, padding: '2px 0' }}>Unreachable</td>
                  </tr>
                  <tr>
                    <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Reason</td>
                    <td style={{ color: '#94a3b8', fontWeight: 700, padding: '2px 0' }}>Never Communicated</td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Moving</td>
                  <td style={{ color: status === 'running' ? '#10b981' : status === 'idle' ? '#f59e0b' : '#64748b', fontWeight: 700, padding: '2px 0' }}>
                    {status === 'running' ? 'Running' : status === 'idle' ? 'Idle' : 'Parked'}
                  </td>
                </tr>
              )}
              <tr>
                <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>ACC Status</td>
                <td style={{ color: vehicle.current_ignition ? '#16a34a' : '#ef4444', fontWeight: 700, padding: '2px 0' }}>
                  {vehicle.current_ignition ? 'ON' : 'OFF'}
                </td>
              </tr>
              <tr>
                <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Speed</td>
                <td style={{ color: '#111827', fontWeight: 700, padding: '2px 0' }}>{speed} km/h</td>
              </tr>
              <tr>
                <td style={{ color: '#4b5563', fontWeight: 600, padding: '2px 0' }}>Comm Time</td>
                <td style={{ color: '#111827', fontWeight: 700, padding: '2px 0' }}>{formatCardDateTime(vehicle.last_seen)}</td>
              </tr>
            </tbody>
          </table>

          {/* Action Links */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', borderTop: '1px solid #E2E8F0', paddingTop: '8px', marginTop: '8px', fontSize: '10.5px', fontWeight: 700 }}>
            <a
              href={`/tracking?vehicle=${vehicle.id}`}
              onClick={(e) => { e.preventDefault(); navigate(`/tracking?vehicle=${vehicle.id}`); }}
              style={{ color: '#0284c7', background: '#F0F9FF', padding: '4px 8px', borderRadius: '6px', textDecoration: 'none', cursor: 'pointer', flex: '1 1 0', minWidth: '52px', textAlign: 'center' }}
            >
              Track
            </a>
            <a
              href={`/vehicles/${vehicle.id}/history`}
              onClick={(e) => { e.preventDefault(); navigate(`/vehicles/${vehicle.id}/history`); }}
              style={{ color: '#0284c7', background: '#F0F9FF', padding: '4px 8px', borderRadius: '6px', textDecoration: 'none', cursor: 'pointer', flex: '1 1 0', minWidth: '52px', textAlign: 'center' }}
            >
              History
            </a>
            <a
              href="/admin/reports/distance"
              onClick={(e) => { e.preventDefault(); navigate('/admin/reports/distance'); }}
              style={{ color: '#0284c7', background: '#F0F9FF', padding: '4px 8px', borderRadius: '6px', textDecoration: 'none', cursor: 'pointer', flex: '1 1 0', minWidth: '52px', textAlign: 'center' }}
            >
              Reports
            </a>
            <a
              href={`/vehicles/${vehicle.id}`}
              onClick={(e) => { e.preventDefault(); navigate(`/vehicles/${vehicle.id}`); }}
              style={{ color: '#0284c7', background: '#F0F9FF', padding: '4px 8px', borderRadius: '6px', textDecoration: 'none', cursor: 'pointer', flex: '1 1 0', minWidth: '52px', textAlign: 'center' }}
            >
              Details
            </a>
          </div>
        </div>
      </Popup>
      )}
    </Marker>
  );
};

// ── Several vehicles at one spot ───────────────────────────────────────
const VehicleGroupMarker = ({ items, onPick }) => {
  const lat = items.reduce((sum, r) => sum + r.finalLat, 0) / items.length;
  const lng = items.reduce((sum, r) => sum + r.finalLng, 0) / items.length;
  const icon = L.divIcon({
    html: '<div style="width:38px;height:38px;border-radius:50%;background:#0F172A;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.4);color:#fff;font:800 14px system-ui,sans-serif;display:flex;align-items:center;justify-content:center;cursor:pointer;">' + items.length + '</div>',
    className: 'vehicle-group-marker',
    iconSize: [38, 38],
    iconAnchor: [19, 19],
    popupAnchor: [0, -20],
  });
  return (
    <Marker position={[lat, lng]} icon={icon} zIndexOffset={500}>
      <Popup minWidth={240} maxWidth={300}>
        <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>{items.length} vehicles here</div>
        <div style={{ maxHeight: '220px', overflowY: 'auto' }}>
          {items.map(({ vehicle }) => {
            const cfg = STATUS_CONFIG[getVehicleStatus(vehicle)] || STATUS_CONFIG.offline;
            return (
              <button
                key={vehicle.id}
                type="button"
                onClick={() => onPick(vehicle)}
                style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '6px 4px', background: 'none', border: 'none', borderTop: '1px solid #E2E8F0', cursor: 'pointer', textAlign: 'left' }}
              >
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: cfg.color, flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontSize: '11.5px', fontWeight: 700, color: '#0F172A' }}>{vehicle.plate || vehicle.name}</span>
                <span style={{ fontSize: '10.5px', fontWeight: 600, color: cfg.color }}>{cfg.label}</span>
              </button>
            );
          })}
        </div>
      </Popup>
    </Marker>
  );
};

// ── Dynamic Vehicle Markers Layer ──────────────────────────────────────

const VehicleMarkersLayer = ({ vehicles, allSelected, onMarkerClick, liveRouteMetrics = {}, isMultiMode = false, suppressPopup = false }) => {
  const map = useMap();

  // Vehicles that would sit on top of each other at the current zoom are shown as one bubble with a
  // count; clicking it lists them. Real positions and routes are unchanged.
  const [, setZoomTick] = useState(0);
  const [openedId, setOpenedId] = useState(null);
  useEffect(() => {
    const bump = () => setZoomTick(t => t + 1);
    const forget = () => setOpenedId(null);
    map.on('zoomend', bump);
    map.on('click zoomstart', forget);
    return () => { map.off('zoomend', bump); map.off('click zoomstart', forget); };
  }, [map]);

  // Step 1: resolve / validate every vehicle's coordinates
  const resolved = vehicles.filter(v => {
    const w = getExpiryWarning(v);
    return !(w && w.type === 'expired');
  }).map((vehicle, idx) => {
    let finalLat = parseFloat(vehicle.lat);
    let finalLng = parseFloat(vehicle.lng);
    const hasValidCoords = !isNaN(finalLat) && !isNaN(finalLng)
      && finalLat !== 0 && finalLng !== 0
      && finalLat > 6 && finalLat < 38
      && finalLng > 68 && finalLng < 98;

    return { vehicle, finalLat, finalLng, hasValidCoords };
  }).filter(v => v.hasValidCoords);

  // The one vehicle being looked at always keeps its own pin
  const focusedId = openedId || (allSelected.length === 1 ? allSelected[0]?.id : null);
  const groups = [];
  const singles = [];
  resolved.forEach(r => {
    let p = null;
    try { p = map.project([r.finalLat, r.finalLng], map.getZoom()); } catch (e) { p = null; }
    if (!p || r.vehicle.id === focusedId) { singles.push(r); return; }
    const near = groups.find(g => Math.abs(g.p.x - p.x) < 30 && Math.abs(g.p.y - p.y) < 36);
    if (near) near.items.push(r);
    else groups.push({ p, items: [r] });
  });
  const bubbles = [];
  groups.forEach(g => (g.items.length > 1 ? bubbles.push(g.items) : singles.push(g.items[0])));

  // Step 2: Render individual markers directly without clustering (using LayerGroup for stable context)
  return (
    <LayerGroup>
      {bubbles.map(items => (
        <VehicleGroupMarker
          key={'group-' + items[0].vehicle.id}
          items={items}
          onPick={(v) => { map.closePopup(); setOpenedId(v.id); if (onMarkerClick) onMarkerClick(v); }}
        />
      ))}
      {singles.map(({ vehicle, finalLat, finalLng, hasValidCoords }) => {
        const safeVehicle = {
          ...vehicle,
          lat: finalLat,
          lng: finalLng,
          _noGps: !hasValidCoords
        };
        const isSelected = allSelected.some(sv => sv.id === safeVehicle.id) || safeVehicle.id === openedId;
        const zOffset = isSelected ? 10000 : 0;

        return (
          <VehicleMarker
            key={safeVehicle.id}
            vehicle={safeVehicle}
            isSelected={isSelected}
            onMarkerClick={onMarkerClick}
            suppressPopup={suppressPopup}
            zIndexOffset={zOffset}
            liveRouteMetrics={liveRouteMetrics}
            isMultiMode={isMultiMode}
          />
        );
      })}
    </LayerGroup>
  );
};

// Auto-resize map when container dimensions change
const ResizeMap = () => {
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

// Smoothly pan to centered vehicle in multi mode without deselecting other vehicles
const CenterMapController = ({ centerVehicleId, vehicles }) => {
  const map = useMap();
  const lastCenteredRef = useRef(null);

  useEffect(() => {
    if (!centerVehicleId || !vehicles || !map) return;
    if (lastCenteredRef.current === centerVehicleId) return;
    const v = vehicles.find(item => String(item.id) === String(centerVehicleId));
    if (v && v.lat && v.lng) {
      const lat = parseFloat(v.lat);
      const lng = parseFloat(v.lng);
      if (!isNaN(lat) && !isNaN(lng) && lat > 6 && lat < 38 && lng > 68 && lng < 98) {
        lastCenteredRef.current = centerVehicleId;
        try {
          map.flyTo([lat, lng], 17, { duration: 0.8 });
        } catch (e) {
          map.setView([lat, lng], 17);
        }
      }
    }
  }, [centerVehicleId, vehicles, map]);

  return null;
};

// Fit All Vehicles button overlay for Multi Mode
const FitAllBoundsButton = ({ vehicles }) => {
  const map = useMap();

  const handleFit = () => {
    if (!vehicles || vehicles.length === 0 || !map) return;
    const validCoords = vehicles
      .filter(v => v.lat && v.lng)
      .map(v => [parseFloat(v.lat), parseFloat(v.lng)])
      .filter(coord => !isNaN(coord[0]) && !isNaN(coord[1]) && coord[0] > 6 && coord[0] < 38 && coord[1] > 68 && coord[1] < 98);

    if (validCoords.length > 0) {
      try {
        const bounds = L.latLngBounds(validCoords);
        map.invalidateSize();
        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 15, animate: true });
      } catch (e) {
        console.warn('fitBounds error:', e);
      }
    }
  };

  return (
    <div style={{ position: 'absolute', bottom: '44px', right: '12px', zIndex: 1000 }}>
      <button
        onClick={handleFit}
        type="button"
        title="Fit all vehicles in view"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '7px 14px',
          background: '#0F172A',
          color: '#38BDF8',
          border: '1.5px solid #0284C7',
          borderRadius: '8px',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          transition: 'all 0.2s ease',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = '#1E293B'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = '#0F172A'; }}
      >
        <Compass size={15} color="#38BDF8" />
        <span>Fit All Vehicles ({vehicles.length})</span>
      </button>
    </div>
  );
};

const FleetMap = ({
  vehicles = [],
  selectedVehicle = null,
  selectedVehicles = null,
  centerVehicleId = null,
  onMarkerClick,
  suppressPopup = false,
  isMultiMode = false,
  showRoute = false,
  followSelected = false,
  nearbyRadius = null,
  isNearbyActive = false,
  liveRouteMetrics = {},
  onRouteFetched,
  gaugesStyle = {},
  mapSelectorStyle = {}
}) => {
  const location = useLocation();
  // Support both singular (CustomerDashboard) and plural (TrackingPage) prop patterns
  // selectedVehicles (array) takes priority; fall back to singular selectedVehicle
  const effectiveSelected = selectedVehicles != null
    ? (Array.isArray(selectedVehicles) ? selectedVehicles[0] || null : selectedVehicles)
    : selectedVehicle;

  const [gaugesDismissedVehicleId, setGaugesDismissedVehicleId] = useState(null);

  // Determine if a single vehicle is specifically selected (not multi-track mode, not bulk selected)
  const singleSelectedVehicle = useMemo(() => {
    if (isMultiMode) return null;
    let target = null;
    if (selectedVehicle) {
      target = selectedVehicle;
    } else if (Array.isArray(selectedVehicles) && selectedVehicles.length === 1) {
      target = selectedVehicles[0];
    }
    if (!target) return null;
    const targetId = typeof target === 'object' ? target.id : target;
    return vehicles.find(v => v.id === targetId) || (typeof target === 'object' ? target : null);
  }, [isMultiMode, selectedVehicle, selectedVehicles, vehicles]);

  // Reset dismissal if user switches to a different vehicle
  useEffect(() => {
    if (singleSelectedVehicle?.id && gaugesDismissedVehicleId && gaugesDismissedVehicleId !== singleSelectedVehicle.id) {
      setGaugesDismissedVehicleId(null);
    }
  }, [singleSelectedVehicle?.id]);

  const allSelected = selectedVehicles != null
    ? (Array.isArray(selectedVehicles) ? selectedVehicles : [selectedVehicles])
    : (selectedVehicle ? [selectedVehicle] : []);

  const { profile } = useProfile();
  const apiKey = profile?.api_key || '';

  const [mapType, setMapType] = useState(() => {
    try {
      return localStorage.getItem('ft_selected_map_type') || 'google';
    } catch {
      return 'google';
    }
  }); // 'google' or 'satellite'

  const handleMapTypeChange = (nextType) => {
    setMapType(nextType);
    try {
      localStorage.setItem('ft_selected_map_type', nextType);
      window.dispatchEvent(new CustomEvent('ft-maptype-changed', { detail: nextType }));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  };



  // Default map center for Hyderabad city (Miyapur / Kukatpally)
  const defaultCenter = [17.3850, 78.4867];
  const mapCenter = effectiveSelected && effectiveSelected.lat && effectiveSelected.lng
    ? [parseFloat(effectiveSelected.lat), parseFloat(effectiveSelected.lng)]
    : vehicles.length > 0 && vehicles[0].lat && vehicles[0].lng
      ? [parseFloat(vehicles[0].lat), parseFloat(vehicles[0].lng)]
      : defaultCenter;

  return (
    <div className="w-full h-full relative border border-slate-200 rounded-xl overflow-hidden shadow-sm" style={{ zIndex: 1 }}>
      {/* Map type selector overlay */}
      <div style={{
        position: 'absolute',
        top: '12px',
        right: '12px',
        zIndex: 1100,
        background: '#ffffff',
        border: '1.5px solid #cbd5e1',
        borderRadius: '8px',
        padding: '6px 10px',
        boxShadow: '0 4px 14px rgba(15, 23, 42, 0.16)',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        ...mapSelectorStyle
      }}>
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>Map:</span>
        <select
          value={mapType}
          onChange={(e) => handleMapTypeChange(e.target.value)}
          style={{
            fontSize: '12px',
            fontWeight: 700,
            color: '#ea580c',
            border: 'none',
            outline: 'none',
            background: 'transparent',
            cursor: 'pointer'
          }}
        >
          <option value="google">Google</option>
          <option value="satellite">Satellite</option>
        </select>
      </div>

      <MapContainer
        key={location.pathname}
        center={mapCenter}
        zoom={13}
        className="w-full h-full"
        zoomControl={false}
        zoomAnimation={false}
        fadeAnimation={false}
        markerZoomAnimation={false}
      >
        <ResizeMap />

        {/* Dynamic Tile Layer based on mapType */}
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

        {/* Center Controller when vehicle clicked in multi-mode */}
        <CenterMapController centerVehicleId={centerVehicleId} vehicles={vehicles} />

        {/* Fit All button overlay for multi mode */}
        {isMultiMode && <FitAllBoundsButton vehicles={vehicles} />}

        {/* Radius Circle for Nearby Mode */}
        {isNearbyActive && effectiveSelected && effectiveSelected.lat && effectiveSelected.lng && (
          <Circle
            center={[effectiveSelected.lat, effectiveSelected.lng]}
            radius={nearbyRadius * 1000} // Radius is expected in meters for Circle
            pathOptions={{
              color: '#3b82f6',
              fillColor: '#3b82f6',
              fillOpacity: 0.1,
              weight: 2,
              dashArray: '5, 5'
            }}
          />
        )}

        {/* Handle map zooming and vehicle route plotting */}
        <VehicleRouteAndFit
          selectedVehicle={effectiveSelected}
          vehicles={vehicles}
          showRoute={!isMultiMode && (showRoute || !!effectiveSelected)}
          followSelected={!isMultiMode && followSelected}
          onRouteFetched={onRouteFetched}
          isMultiMode={isMultiMode}
        />

        {/* Vehicle Markers — Dynamic screen-space clustering */}
        <VehicleMarkersLayer
          vehicles={vehicles}
          allSelected={allSelected}
          onMarkerClick={onMarkerClick}
          suppressPopup={suppressPopup}
          liveRouteMetrics={liveRouteMetrics}
          isMultiMode={isMultiMode}
        />
      </MapContainer>
      {/* Real-time Speed & Fuel Live Gauges Overlay (Legacy Parity) */}
      {singleSelectedVehicle && gaugesDismissedVehicleId !== singleSelectedVehicle.id && (
        <VehicleLiveGaugesOverlay
          vehicle={singleSelectedVehicle}
          onClose={() => setGaugesDismissedVehicleId(singleSelectedVehicle.id)}
          style={gaugesStyle}
        />
      )}


      <style dangerouslySetInnerHTML={{
        __html: `
          .vd-two tbody { display: grid !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 14px; align-items: start; }
          .vd-two tbody > tr { display: flex !important; align-items: baseline; gap: 6px; min-width: 0; border-bottom: 1px dashed #E2E8F0; }
          .vd-two td { width: auto !important; padding: 2px 0 !important; white-space: normal; line-height: 1.35; }
          .vd-two td:first-child { flex: 0 0 auto; }
          .vd-two td:last-child { flex: 1 1 auto; min-width: 0; text-align: right; word-break: break-word; }
          .legacy-style-popup .leaflet-popup-content-wrapper {
            background: #ffffff !important;
            border: 1px solid #e2e8f0 !important;
            border-top: none !important;
            border-radius: 12px !important;
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1) !important;
            padding: 0 !important;
          }
          .legacy-style-popup .leaflet-popup-content {
            margin: 12px 14px !important;
          }
          .legacy-style-popup .leaflet-popup-close-button {
            top: 6px !important;
            right: 8px !important;
            color: #64748b !important;
            font-size: 16px !important;
          }
          .legacy-style-popup .leaflet-popup-tip-container {
            display: block !important;
          }
          
          /* Prevent Leaflet's rectangular bounding box from blocking hover events for overlapping markers */
          .custom-marker-icon {
            pointer-events: none !important;
            background: transparent !important;
            border: none !important;
          }
          .custom-marker-icon .pin-interactive {
            pointer-events: auto !important;
            cursor: pointer;
          }
          @keyframes pulse-ring {
            0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.5; }
            80%, 100% { transform: translate(-50%, -50%) scale(1.4); opacity: 0; }
          }
        `
      }} />
    </div>
  );
};

export default FleetMap;
