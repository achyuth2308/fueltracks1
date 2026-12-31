import L from 'leaflet';

export const getVehicleType = (vehicle = {}) => {
  const model = (vehicle.model || vehicle.vehicle_type || vehicle.type || vehicle.metadata?.vehicleType || '').toLowerCase().trim();
  const name = (vehicle.name || '').toLowerCase();

  // Two-wheelers / Bikes / Scooties
  if (model === 'scooty' || model === 'scooter' || model === 'moped') return 'bike';
  if (model === 'motorcycle' || model === 'bike' || model === 'two wheeler' || model === 'twowheeler' || model === '2 wheeler' || model === '2wheeler') return 'bike';
  if (model === 'bull') return 'bull';
  if (model === 'borewell') return 'borewell';
  if (model === 'crane') return 'crane';
  if (model === 'ambulance') return 'ambulance';
  if (model === 'car') return 'car';
  if (model === 'auto' || model === 'rickshaw' || model === 'autorickshaw' || model === 'auto rickshaw') return 'auto';
  if (model === 'bus') return 'bus';
  if (model === 'van' || model === 'pickup') return 'van';
  if (model === 'truck' || model === 'lorry' || model === 'tanker' ||
    model === 'tractor' || model === 'jcb') return 'lorry';

  if (model.includes('scooty') || model.includes('scooter') || model.includes('moped') ||
      name.includes('scooty') || name.includes('scooter') || name.includes('activa') ||
      name.includes('jupiter') || name.includes('access') || name.includes('dio') ||
      name.includes('pulsar') || name.includes('splendor') || name.includes('bullet') ||
      name.includes('apache') || name.includes('tvs') || name.includes('two wheeler') || name.includes('2 wheeler')) return 'bike';
  if (model.includes('bike') || model.includes('motorcycle') || name.includes('bike')) return 'bike';
  if (model.includes('bull')) return 'bull';
  if (model.includes('borewell')) return 'borewell';
  if (model.includes('crane')) return 'crane';
  if (model.includes('ambulance')) return 'ambulance';
  if (model.includes('car')) return 'car';
  if (model.includes('bus') || name.includes('bus')) return 'bus';
  if (model.includes('van') || name.includes('van')) return 'van';
  return 'lorry';
};

export const NO_DATA_OPTIONS = [
  { label: '30 min (Default)', value: 0.5 },
  { label: '1 hr', value: 1 },
  { label: '3 hrs', value: 3 },
  { label: '6 hrs', value: 6 },
  { label: '12 hrs', value: 12 },
  { label: '24 hrs', value: 24 },
];

export const getNoDataThresholdHours = () => {
  try {
    const saved = localStorage.getItem('ft_nodata_threshold_hours_v2');
    if (saved !== null) {
      const val = parseFloat(saved);
      if (!isNaN(val) && val > 0) return val;
    }
  } catch (_) {}
  return 0.5; // Default: 30 minutes (0.5 hour)
};

export const setNoDataThresholdHours = (hours) => {
  try {
    const val = Math.max(0.1, parseFloat(hours) || 0.5);
    localStorage.setItem('ft_nodata_threshold_hours_v2', val.toString());
    localStorage.setItem('ft_nodata_threshold_hours', val.toString());
    window.dispatchEvent(new CustomEvent('nodata-threshold-changed', { detail: val }));
  } catch (_) {}
};

export const getVehicleStatus = (vehicle = {}, overrideThresholdHours) => {
  if (
    vehicle.is_licence_expired === true ||
    vehicle.licence_status === 'expired' ||
    vehicle.status === 'expired' ||
    vehicle.statusKey === 'expired'
  ) {
    return 'expired';
  }

  const speed = parseFloat(vehicle.current_speed !== undefined ? vehicle.current_speed : (vehicle.speed || 0));
  const ignition = !!(vehicle.current_ignition !== undefined ? vehicle.current_ignition : vehicle.ignition);

  // If the vehicle has NEVER communicated with our server:
  if (!vehicle.last_seen) return 'unreachable';

  const lastSeenMs = new Date(vehicle.last_seen).getTime();
  if (isNaN(lastSeenMs) || lastSeenMs <= 0) return 'unreachable';

  const diffMs = Date.now() - lastSeenMs;
  const thresholdHours = (overrideThresholdHours !== undefined && overrideThresholdHours > 0)
    ? overrideThresholdHours
    : getNoDataThresholdHours();
  const thresholdMs = thresholdHours * 60 * 60 * 1000;

  // ── NO DATA RULE ──────────────────────────────────────────────
  // When telemetry is NOT coming from the device, keep the vehicle
  // in its exact SAME STATE (Running, Idle, Parked) until the elapsed
  // time exceeds the user's selected threshold (default: 1 hr, or 3h/6h/12h/24h).
  //
  // Even if within that window new data arrives, it immediately updates
  // and continues with the new packet.
  //
  // Only after the threshold duration has fully elapsed without any
  // packets arriving from the device, transition to 'offline' (No Data).
  if (diffMs < thresholdMs) {
    // Ignition is the MASTER GATE. Speed only matters when ignition is ON.
    if (!ignition) return 'parked';
    if (speed > 5.0) return 'running';
    return 'idle';
  }

  // Threshold exceeded with no data -> display No Data
  return 'offline';
};

export const STATUS_CONFIG = {
  running: { color: '#10b981', label: 'Running', pulse: true },
  idle: { color: '#f59e0b', label: 'Idle', pulse: false },
  parked: { color: '#64748B', label: 'Parked', pulse: false },
  offline: { color: '#ef4444', label: 'No Data', pulse: false },
  nodata: { color: '#ef4444', label: 'No Data', pulse: false },
  unreachable: { color: '#94a3b8', label: 'Unreachable', pulse: false },
  unavailable: { color: '#94a3b8', label: 'Unreachable', pulse: false },
  expired: { color: '#dc2626', label: 'Expired', pulse: false },
};

// Ultra-bright high-contrast white vehicle SVGs
export const getVehicleSvgContent = (type, color) => {
  switch (type) {
    case 'bike':
      return '<path d="M3 11.5L6.5 5H11.5L13.5 8H17" stroke="#ffffff" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
        '<path d="M6.5 5H11" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>' +
        '<circle cx="3.5" cy="11.5" r="2.5" stroke="#ffffff" stroke-width="2" fill="none"/>' +
        '<circle cx="14.5" cy="11.5" r="2.5" stroke="#ffffff" stroke-width="2" fill="none"/>' +
        '<circle cx="3.5" cy="11.5" r="1" fill="#ffffff"/>' +
        '<circle cx="14.5" cy="11.5" r="1" fill="#ffffff"/>';
    case 'bus':
      return '<rect x="1.5" y="5" width="17" height="8.5" rx="2" fill="#ffffff"/>' +
        '<rect x="3.2" y="6.5" width="2.8" height="2.2" rx="0.5" fill="' + color + '"/>' +
        '<rect x="7" y="6.5" width="2.8" height="2.2" rx="0.5" fill="' + color + '"/>' +
        '<rect x="10.8" y="6.5" width="2.8" height="2.2" rx="0.5" fill="' + color + '"/>' +
        '<rect x="14.6" y="6.5" width="2.4" height="2.2" rx="0.5" fill="' + color + '"/>' +
        '<circle cx="4.8" cy="14" r="1.8" fill="#ffffff"/>' +
        '<circle cx="4.8" cy="14" r="0.7" fill="' + color + '"/>' +
        '<circle cx="15.2" cy="14" r="1.8" fill="#ffffff"/>' +
        '<circle cx="15.2" cy="14" r="0.7" fill="' + color + '"/>';
    case 'auto':
      return '<path d="M3 13V9C3 6 6 4 10 4H13C16 4 18 7 18 10V13H3Z" fill="#ffffff"/>' +
        '<path d="M5 9C5.5 7 7.5 5.8 9.5 5.8V9H5Z" fill="' + color + '"/>' +
        '<rect x="11" y="5.8" width="3.5" height="6" rx="0.8" fill="' + color + '"/>' +
        '<circle cx="5" cy="14" r="1.8" fill="#ffffff"/>' +
        '<circle cx="5" cy="14" r="0.7" fill="' + color + '"/>' +
        '<circle cx="15" cy="14" r="1.8" fill="#ffffff"/>' +
        '<circle cx="15" cy="14" r="0.7" fill="' + color + '"/>';
    case 'van':
      return '<path d="M1.5 6C1.5 5 2.5 4.2 3.5 4.2H12.5L16.5 7.8V12.5H1.5V6Z" fill="#ffffff"/>' +
        '<path d="M10.8 5.5H12.8L15 7.8H10.8V5.5Z" fill="' + color + '"/>' +
        '<circle cx="4.8" cy="13" r="1.8" fill="#ffffff"/>' +
        '<circle cx="4.8" cy="13" r="0.7" fill="' + color + '"/>' +
        '<circle cx="14" cy="13" r="1.8" fill="#ffffff"/>' +
        '<circle cx="14" cy="13" r="0.7" fill="' + color + '"/>';
    case 'lorry':
      return '<path d="M1.5 10.2C1.5 8.2 3.2 6.5 5.5 6.5H11.5V13.8H1.5V10.2Z" fill="#ffffff"/>' +
        '<path d="M12 7.2H15.2L18.2 10.2V13.8H12V7.2Z" fill="#ffffff"/>' +
        '<path d="M13.2 8.2H15.2L16.5 10.2H13.2V8.2Z" fill="' + color + '"/>' +
        '<circle cx="4.8" cy="14.2" r="1.8" fill="#ffffff"/>' +
        '<circle cx="4.8" cy="14.2" r="0.7" fill="' + color + '"/>' +
        '<circle cx="9" cy="14.2" r="1.8" fill="#ffffff"/>' +
        '<circle cx="9" cy="14.2" r="0.7" fill="' + color + '"/>' +
        '<circle cx="15.2" cy="14.2" r="1.8" fill="#ffffff"/>' +
        '<circle cx="15.2" cy="14.2" r="0.7" fill="' + color + '"/>';
    case 'car':
    default:
      return '<path d="M1.5 10.2C1.5 9 2.5 8 3.8 8H6L8.5 5.2C8.8 4.8 9.3 4.5 9.8 4.5H13C13.7 4.5 14.3 4.9 14.6 5.5L16.2 8H17.5C18.8 8 19.8 9 19.8 10.2V12.8H1.5V10.2Z" fill="#ffffff"/>' +
        '<path d="M6.8 8H9.2L7.8 6.2H6L6.8 8Z" fill="' + color + '"/>' +
        '<path d="M10.5 6.2H13.5L14.7 8H10.5V6.2Z" fill="' + color + '"/>' +
        '<circle cx="4.8" cy="13.2" r="1.8" fill="#ffffff"/>' +
        '<circle cx="4.8" cy="13.2" r="0.7" fill="' + color + '"/>' +
        '<circle cx="15.5" cy="13.2" r="1.8" fill="#ffffff"/>' +
        '<circle cx="15.5" cy="13.2" r="0.7" fill="' + color + '"/>';
  }
};

export const createPinIcon = (vehicle, noGps = false, clusterRank = 0, overrideOptions = {}) => {
  const status = overrideOptions.status || getVehicleStatus(vehicle);
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.offline;
  const color = overrideOptions.color || cfg.color;
  const speed = overrideOptions.speed !== undefined ? overrideOptions.speed : Math.round(vehicle.current_speed || 0);
  const type = overrideOptions.type || getVehicleType(vehicle);

  const stemHeight = clusterRank * 14;
  const iconHeight = 32;
  const totalHeight = iconHeight + stemHeight;

  const vehicleSvgContent = getVehicleSvgContent(type, color);

  // Teardrop Pin with crisp white stroke & bright drop shadow on inner vehicle icon (or custom image for Bull/Borewell/Crane/Ambulance)
  const customImageTypes = ['bull', 'borewell', 'crane', 'ambulance'];
  const pinSvg = customImageTypes.includes(type)
    ? '<div style="width:28px;height:28px;border-radius:50%;background:#ffffff;border:2.5px solid ' + color + ';box-shadow:0 2px 6px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;overflow:hidden;"><img src="/' + type + '.png" alt="' + type + '" style="width:24px;height:24px;object-fit:contain;" /></div>'
    : '<svg width="26" height="32" viewBox="0 0 26 32" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 2px 5px rgba(0,0,0,0.4)); overflow: visible;">' +
      '<path d="M13 0C5.82 0 0 5.82 0 13C0 21.5 13 32 13 32C13 32 26 21.5 26 13C26 5.82 20.18 0 13 0Z" fill="' + color + '" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<g transform="translate(6, 6) scale(0.72)" style="filter: drop-shadow(0px 1px 1.5px rgba(0,0,0,0.3));">' +
      vehicleSvgContent +
      '</g>' +
      '</svg>';

  const pulseCircle = (status === 'running' && cfg.pulse)
    ? '<div style="position:absolute; top:13px; left:13px; transform:translate(-50%, -50%); width:32px; height:32px; border-radius:50%; background-color:' + color + '; opacity:0.3; pointer-events:none; z-index:-1; animation: pulse-ring 2s infinite;"></div>'
    : '';

  const speedBadge = (status === 'running' && speed > 0 && !overrideOptions.hideSpeed)
    ? '<div style="position:absolute;top:-10px;left:50%;transform:translateX(-50%);background:' + color + ';color:white;font-size:9px;font-weight:800;padding:1px 5px;border-radius:8px;border:1px solid white;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.3);z-index:2;">' + speed + ' km/h</div>'
    : '';

  const stemLine = (clusterRank > 0)
    ? '<div style="width:2px;height:' + stemHeight + 'px;background-color:' + color + ';margin-top:-2px;z-index:0;box-shadow: 1px 0 2px rgba(0,0,0,0.2);"></div>'
    : '';

  // Vehicle plate label — hidden by default to prevent clumsy/cluttered map markers
  const showPlateLabel = !!overrideOptions.showPlateLabel;
  const plateLabel = showPlateLabel ? (vehicle.plate || vehicle.name || '') : '';
  const plateLabelHtml = plateLabel
    ? '<div style="' +
    'position:absolute;' +
    'top:' + (totalHeight + 2) + 'px;' +
    'left:50%;' +
    'transform:translateX(-50%);' +
    'background:#ffffff;' +
    'color:#1e293b;' +
    'font-size:8.5px;' +
    'font-weight:800;' +
    'padding:1px 5px;' +
    'border-radius:5px;' +
    'border:1.5px solid ' + color + ';' +
    'white-space:nowrap;' +
    'box-shadow:0 1px 4px rgba(0,0,0,0.18);' +
    'letter-spacing:0.3px;' +
    'pointer-events:none;' +
    'z-index:3;' +
    'font-family:system-ui,sans-serif;' +
    '">' + plateLabel + '</div>'
    : '';

  // Side-by-side shift (px) for pins that would sit exactly on top of each other at this zoom
  const pxShift = Number(overrideOptions.pxOffset) || 0;
  const svgHtml = '<div style="position:relative;' + (pxShift ? 'left:' + pxShift + 'px;' : '') + 'width:26px;height:' + totalHeight + 'px;display:flex;flex-direction:column;align-items:center;">' +
    '<div class="pin-interactive" style="width:26px;height:32px;position:relative;z-index:1;">' +
    pulseCircle +
    pinSvg +
    speedBadge +
    '</div>' +
    stemLine +
    plateLabelHtml +
    '</div>';

  return L.divIcon({
    html: svgHtml,
    className: `custom-marker-icon animated-marker ${overrideOptions.className || ''}`,
    iconSize: [26, totalHeight],
    iconAnchor: [13, clusterRank > 0 ? totalHeight : 32],
    popupAnchor: overrideOptions.popupAnchor || [0, clusterRank > 0 ? -totalHeight : -32],
  });
};

export const createTeardropIcon = createPinIcon;

// Realistic top-down rotating vehicle SVG icons (0 deg = facing North/Up)
const getTopDownVehicleSvg = (type, accentColor) => {
  switch (type) {
    case 'bike':
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 4px rgba(15,23,42,0.42));">' +
        '<rect x="20" y="5" width="4" height="8" rx="2" fill="#1e293b"/>' +
        '<rect x="19.5" y="30" width="5" height="9" rx="2.5" fill="#1e293b"/>' +
        '<path d="M12 13L18 11H26L32 13" stroke="#334155" stroke-width="2.4" stroke-linecap="round" fill="none"/>' +
        '<circle cx="11.5" cy="13" r="1.6" fill="#0f172a"/>' +
        '<circle cx="32.5" cy="13" r="1.6" fill="#0f172a"/>' +
        '<ellipse cx="22" cy="9" rx="2.5" ry="1.8" fill="#fef08a"/>' +
        '<path d="M18 12C18 10 19.5 9 22 9C24.5 9 26 10 26 12L25 22C25 23 24 31 22 31C20 31 19 23 19 22L18 12Z" fill="' + accentColor + '" stroke="#ffffff" stroke-width="1.3"/>' +
        '<rect x="19.5" y="19" width="5" height="9" rx="2" fill="#0f172a"/>' +
        '<rect x="20.5" y="31" width="3" height="1.8" rx="0.8" fill="#ef4444"/>' +
        '</svg>'
      );
    case 'bus':
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 5px rgba(15,23,42,0.42));">' +
        '<rect x="11.5" y="8" width="2.2" height="6" rx="1" fill="#0f172a"/>' +
        '<rect x="30.3" y="8" width="2.2" height="6" rx="1" fill="#0f172a"/>' +
        '<rect x="11.5" y="30" width="2.2" height="6" rx="1" fill="#0f172a"/>' +
        '<rect x="30.3" y="30" width="2.2" height="6" rx="1" fill="#0f172a"/>' +
        '<rect x="13" y="4" width="18" height="36" rx="4.5" fill="#f8fafc" stroke="' + accentColor + '" stroke-width="2"/>' +
        '<path d="M14.5 7.5C14.5 5.8 16 5 22 5C28 5 29.5 5.8 29.5 7.5L28.8 11.5H15.2L14.5 7.5Z" fill="#0f172a"/>' +
        '<rect x="15.5" y="5.5" width="3.2" height="1.3" rx="0.6" fill="#fef08a"/>' +
        '<rect x="25.3" y="5.5" width="3.2" height="1.3" rx="0.6" fill="#fef08a"/>' +
        '<rect x="15.5" y="13.5" width="13" height="22" rx="2" fill="' + accentColor + '" opacity="0.9"/>' +
        '<rect x="18" y="16" width="8" height="4.5" rx="1" fill="#ffffff" opacity="0.9"/>' +
        '<rect x="18" y="24" width="8" height="4.5" rx="1" fill="#ffffff" opacity="0.9"/>' +
        '<rect x="15" y="38.2" width="4" height="1.5" rx="0.7" fill="#ef4444"/>' +
        '<rect x="25" y="38.2" width="4" height="1.5" rx="0.7" fill="#ef4444"/>' +
        '</svg>'
      );
    case 'auto':
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 5px rgba(15,23,42,0.42));">' +
        '<rect x="20.4" y="6" width="3.2" height="6" rx="1.4" fill="#0f172a"/>' +
        '<rect x="11" y="28" width="3" height="7" rx="1.4" fill="#0f172a"/>' +
        '<rect x="30" y="28" width="3" height="7" rx="1.4" fill="#0f172a"/>' +
        '<path d="M17 10C18 8.5 26 8.5 27 10L31 20V35C31 37 29.5 38 28 38H16C14.5 38 13 37 13 35V20L17 10Z" fill="' + accentColor + '" stroke="#ffffff" stroke-width="1.7"/>' +
        '<path d="M17.5 13C19 12 25 12 26.5 13L28.5 18H15.5L17.5 13Z" fill="#0f172a"/>' +
        '<rect x="15" y="21" width="14" height="14" rx="3" fill="#1e293b"/>' +
        '<rect x="16" y="36" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '<rect x="24.5" y="36" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '</svg>'
      );
    case 'van':
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 5px rgba(15,23,42,0.42));">' +
        '<rect x="12" y="10" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="29.8" y="10" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="12" y="29" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="29.8" y="29" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="13.5" y="5.5" width="17" height="33" rx="4" fill="#ffffff" stroke="' + accentColor + '" stroke-width="2"/>' +
        '<path d="M15 9.5C15 8 16.5 7 22 7C27.5 7 29 8 29 9.5L28 14.5H16L15 9.5Z" fill="#0f172a"/>' +
        '<rect x="15.8" y="6.2" width="3" height="1.3" rx="0.6" fill="#fef08a"/>' +
        '<rect x="25.2" y="6.2" width="3" height="1.3" rx="0.6" fill="#fef08a"/>' +
        '<rect x="15.5" y="16.5" width="13" height="19" rx="1.8" fill="' + accentColor + '" opacity="0.88"/>' +
        '<line x1="17" y1="21" x2="27" y2="21" stroke="#ffffff" stroke-width="1.2" opacity="0.7"/>' +
        '<line x1="17" y1="26" x2="27" y2="26" stroke="#ffffff" stroke-width="1.2" opacity="0.7"/>' +
        '<line x1="17" y1="31" x2="27" y2="31" stroke="#ffffff" stroke-width="1.2" opacity="0.7"/>' +
        '<rect x="15" y="36.8" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '<rect x="25.5" y="36.8" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '</svg>'
      );
    case 'car':
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 5px rgba(15,23,42,0.42));">' +
        '<rect x="12.5" y="10.5" width="2" height="5" rx="1" fill="#0f172a"/>' +
        '<rect x="29.5" y="10.5" width="2" height="5" rx="1" fill="#0f172a"/>' +
        '<rect x="12.5" y="28.5" width="2" height="5" rx="1" fill="#0f172a"/>' +
        '<rect x="29.5" y="28.5" width="2" height="5" rx="1" fill="#0f172a"/>' +
        '<path d="M10.5 16L13.5 15V17L10.5 16Z" fill="#0f172a"/>' +
        '<path d="M33.5 16L30.5 15V17L33.5 16Z" fill="#0f172a"/>' +
        '<rect x="14" y="6" width="16" height="32" rx="6" fill="' + accentColor + '" stroke="#ffffff" stroke-width="1.8"/>' +
        '<rect x="15.5" y="7" width="3" height="1.5" rx="0.7" fill="#fef08a"/>' +
        '<rect x="25.5" y="7" width="3" height="1.5" rx="0.7" fill="#fef08a"/>' +
        '<path d="M16 14C16 12.5 18 11.5 22 11.5C26 11.5 28 12.5 28 14L27 20H17L16 14Z" fill="#0f172a"/>' +
        '<rect x="17" y="19.5" width="10" height="8" rx="2" fill="' + accentColor + '" stroke="#e2e8f0" stroke-width="0.9"/>' +
        '<path d="M17 27.5H27L26.2 31.5C26 32.3 24.5 33 22 33C19.5 33 18 32.3 17.8 31.5L17 27.5Z" fill="#0f172a"/>' +
        '<rect x="16" y="36.2" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '<rect x="24.5" y="36.2" width="3.5" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '</svg>'
      );
    case 'lorry':
    default:
      return (
        '<svg width="44" height="44" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0px 3px 5px rgba(15,23,42,0.45));">' +
        // Side mirrors & 6 tires
        '<rect x="10.5" y="8" width="2.2" height="5" rx="1" fill="#0f172a"/>' +
        '<rect x="31.3" y="8" width="2.2" height="5" rx="1" fill="#0f172a"/>' +
        '<rect x="10.8" y="22" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="31" y="22" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="10.8" y="32" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="31" y="32" width="2.2" height="5.5" rx="1" fill="#0f172a"/>' +
        '<rect x="9.5" y="7" width="3" height="1.6" rx="0.7" fill="#334155"/>' +
        '<rect x="31.5" y="7" width="3" height="1.6" rx="0.7" fill="#334155"/>' +
        // Front tractor/truck cab
        '<rect x="13" y="3.5" width="18" height="12.5" rx="3.5" fill="' + accentColor + '" stroke="#ffffff" stroke-width="1.7"/>' +
        '<path d="M14.8 7.8C14.8 6.4 16.5 5.6 22 5.6C27.5 5.6 29.2 6.4 29.2 7.8L28.5 11.2H15.5L14.8 7.8Z" fill="#0f172a"/>' +
        '<rect x="14.8" y="4.1" width="3.4" height="1.4" rx="0.7" fill="#fef08a"/>' +
        '<rect x="25.8" y="4.1" width="3.4" height="1.4" rx="0.7" fill="#fef08a"/>' +
        // Rear body / tanker trailer
        '<rect x="12.5" y="17" width="19" height="23.5" rx="3" fill="#f8fafc" stroke="' + accentColor + '" stroke-width="1.8"/>' +
        '<rect x="15" y="19.5" width="14" height="18.5" rx="2" fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.9"/>' +
        '<line x1="15.5" y1="24.5" x2="28.5" y2="24.5" stroke="#94a3b8" stroke-width="1"/>' +
        '<line x1="15.5" y1="29.5" x2="28.5" y2="29.5" stroke="#94a3b8" stroke-width="1"/>' +
        '<line x1="15.5" y1="34.5" x2="28.5" y2="34.5" stroke="#94a3b8" stroke-width="1"/>' +
        '<rect x="14.5" y="38.5" width="3.8" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '<rect x="25.7" y="38.5" width="3.8" height="1.4" rx="0.7" fill="#ef4444"/>' +
        '</svg>'
      );
  }
};

export const createTopDownVehicleIcon = (vehicle = {}, overrideOptions = {}) => {
  const status = overrideOptions.status || getVehicleStatus(vehicle);
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.offline;
  const color = overrideOptions.color || cfg.color;
  const type = overrideOptions.type || getVehicleType(vehicle);
  const heading = Number.isFinite(Number(overrideOptions.heading)) ? Number(overrideOptions.heading) : 0;

  // 3D look: ground shadow under the vehicle + the SVG tilted in perspective (heading still rotates on top)
  const html =
    '<div style="width:44px;height:44px;position:relative;display:flex;align-items:center;justify-content:center;pointer-events:auto;">' +
    '<div style="position:absolute;left:10px;top:31px;width:24px;height:7px;border-radius:50%;background:radial-gradient(rgba(15,23,42,0.5),rgba(15,23,42,0));filter:blur(1px);"></div>' +
    '<div class="topdown-vehicle-rotator" style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;transform:rotate(' + heading + 'deg);transform-origin:center center;will-change:transform;">' +
    '<div style="transform:perspective(120px) rotateX(22deg);transform-origin:center 70%;">' +
    getTopDownVehicleSvg(type, color) +
    '</div>' +
    '</div>' +
    '</div>';

  return L.divIcon({
    html,
    className: `custom-topdown-vehicle-icon ${overrideOptions.className || ''}`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: overrideOptions.popupAnchor || [0, -24],
  });
};
