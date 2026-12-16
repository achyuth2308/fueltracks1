// Picks fuel inputs from a Teltonika IO map. 2-byte IOs are decoded signed, so
// "no sensor" arrives as -1 (0xFFFF) or 32767 (0x7FFF); neither may mask another input.
const valid = (v) => (v === undefined || v === null || v === -1 || v === 65535 || v === 32767 ? null : v);
const volts = (mv) => (mv === undefined ? null : mv / 1000);

function resolveTeltonikaFuel(io) {
  const hasBle = io[25] !== undefined || io[270] !== undefined;
  const bleDown = io[25] === 32767;
  const ble = bleDown ? null : (valid(io[270]) || null);
  let fuel = valid(io[84]) ?? ble ?? volts(io[9]) ?? valid(io[83]);
  // Open analog input on a BLE unit reads ~0: that is "no reading", not an empty tank
  if (hasBle && fuel !== null && fuel < 0.1) fuel = null;

  let fuel2 = valid(io[85]) ?? valid(io[273]) ?? valid(io[271]) ?? volts(io[10]);
  if ((io[271] !== undefined || io[273] !== undefined) && fuel2 !== null && fuel2 < 0.1) fuel2 = null;
  return { fuel, fuel2 };
}

module.exports = { resolveTeltonikaFuel };
