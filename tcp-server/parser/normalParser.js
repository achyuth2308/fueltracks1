// ============================================================
// NORMAL PACKET PARSER ($10)
// Parses BSTPL-17 normal/location packets
// ============================================================
// Format:
// $10,{IMEI},{GPS_VALID},{DATE},{TIME},{LAT},{LAT_DIR},{LNG},{LNG_DIR},
// {SPEED},{ODO},{DIR},{SATS},{GSM},{BATT},{IGN},{DIN2},{DIN3},{ENG},
// {AIN},{FUEL},{VOLT},{L_OR_H}#
// ============================================================

const { ddmToDecimal } = require('../utils/gpsConverter');

/**
 * Parse a $10 normal packet string into a structured object
 * @param {string} raw - Raw packet string (without $ prefix and # suffix)
 * @returns {object} Parsed packet data
 */
function parseNormalPacket(raw) {
  // Split by comma
  const parts = raw.split(',');

  if (parts.length < 22) {
    throw new Error(`Normal packet has ${parts.length} fields, expected 22+`);
  }

  // Extract fields by position
  const imei = parts[1].trim();
  const gpsValid = parts[2].trim();       // A = valid, V = invalid
  const dateStr = parts[3].trim();         // DDMMYY
  const timeStr = parts[4].trim();         // HHMMSS
  const rawLat = parts[5].trim();          // DDM format e.g. 1720.7174
  const latDir = parts[6].trim();          // N or S
  const rawLng = parts[7].trim();          // DDM format e.g. 07831.4323
  const lngDir = parts[8].trim();          // E or W
  const speed = parts[9].trim();           // km/h
  const odometer = parts[10].trim();       // Total km
  const direction = parts[11].trim();      // Degrees 0-360
  const satellites = parts[12].trim();
  const gsmSignal = parts[13].trim();
  const battery = parts[14].trim();
  const ignition = parts[15].trim();       // 1 = ON, 0 = OFF
  const din2 = parts[16].trim();
  const din3 = parts[17].trim();
  const engineHours = parts[18].trim();
  const ain = parts[19].trim();
  const fuel = parts[20].trim();
  const voltage = parts[21].trim();
  // L_OR_H might have # at end
  const lOrH = (parts[22] || 'L').replace('#', '').trim();

  // Convert DDM to Decimal Degrees
  const lat = ddmToDecimal(rawLat, latDir);
  const lng = ddmToDecimal(rawLng, lngDir);

  // Parse device time: DDMMYY + HHMMSS → ISO timestamp (fall back to server time if zeroed/unparseable)
  const parsedTime = parseDeviceTime(dateStr, timeStr);
  const deviceTime = parsedTime || new Date().toISOString();

  let parsedBattery = parseFloat(battery) || 0;
  let parsedAin = parseFloat(ain) || 0;
  let parsedFuel = parseFloat(fuel) || 0;
  let parsedVoltage = parseFloat(voltage) || parsedAin || 0;
  const parsedSats = parseInt(satellites) || 0;

  // BSTPL $10 heuristic: some units send gpsValid='V' despite locked satellites (>=4)
  // and valid India coordinates (6-38N, 65-100E). Promote to 'A' so location/fuel telemetry isn't dropped.
  let finalGpsValid = gpsValid;
  if (
    finalGpsValid === 'V' &&
    parsedSats >= 4 &&
    lat != null && lng != null &&
    lat >= 6.0 && lat <= 38.0 &&
    lng >= 65.0 && lng <= 100.0
  ) {
    finalGpsValid = 'A';
  }

  // BSTPL Protocol support for Analog Fuel:
  // If digital serial fuel (field 20) is 0 and analog input (field 19 AIN) has a positive sensor voltage,
  // route AIN as the fallback raw fuel so analog calibration can evaluate it.
  const effectiveFuel = parsedFuel > 0 ? parsedFuel : (parsedAin > 0 ? parsedAin : 0);

  return {
    packetType: '$10',
    imei,
    gpsValid: finalGpsValid,
    lat,
    lng,
    speed: parseInt(speed) || 0,
    odometer: parseInt(odometer) || 0,
    direction: parseInt(direction) || 0,
    satellites: parsedSats,
    gsmSignal: parseInt(gsmSignal) || 0,
    battery: parsedBattery,
    ignition: ignition === '1',
    din2: din2 === '1',
    din3: din3 === '1',
    engineHours: parseFloat(engineHours) || 0,
    ain: parsedAin,
    fuel: effectiveFuel,
    voltage: parsedVoltage,
    isLive: parsedTime ? (lOrH === 'L') : true, // L = live, H = buffered history (zeroed-time packets are live)
    deviceTime,
    rawPacket: raw,
  };
}

/**
 * Parse BSTPL date+time to ISO timestamp
 * Date: DDMMYY, Time: HHMMSS
 */
function parseDeviceTime(dateStr, timeStr) {
  if (!dateStr || dateStr.length < 6 || !timeStr || timeStr.length < 6) {
    return null;
  }

  const day = dateStr.substring(0, 2);
  const month = dateStr.substring(2, 4);
  const year = '20' + dateStr.substring(4, 6);  // Assuming 2000s

  const hours = timeStr.substring(0, 2);
  const minutes = timeStr.substring(2, 4);
  const seconds = timeStr.substring(4, 6);

  // Create ISO string: YYYY-MM-DDTHH:MM:SS
  const isoString = `${year}-${month}-${day}T${hours}:${minutes}:${seconds}Z`;

  const date = new Date(isoString);
  if (isNaN(date.getTime())) return null;

  return date.toISOString();
}

module.exports = { parseNormalPacket };
