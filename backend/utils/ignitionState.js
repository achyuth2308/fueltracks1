'use strict';

const IGNITION_EVIDENCE_TTL_MS = 30 * 60 * 1000;
const IGNITION_OFF_HOLD_MS = 45000;

/**
 * Resolve raw and debounced ignition state for an incoming telemetry packet.
 * Buffered historical dumps (isLive === false / 0) must NEVER inherit live
 * prevState.ignition or the wall-clock OFF-hold debounce, because they can arrive
 * hours later while the engine is newly running live.
 */
function resolvePacketIgnition({ vehicle, data, prevState, nowMs = Date.now() }) {
  const { ignition, voltage, speed, isLive } = data || {};
  const isLivePacket = isLive === true || isLive === 1;

  const engineOnPref = vehicle?.metadata?.engineOnStatus || vehicle?.metadata?.engineOn || 'Ignition';
  const batteryThresh = parseFloat(vehicle?.metadata?.vehicleVoltage || vehicle?.metadata?.batteryVoltage) || 13.2;

  let rawIgnition = ignition;
  if (engineOnPref === 'Voltage+Ignition') {
    if (voltage != null && !isNaN(voltage)) {
      rawIgnition = ignition === true && voltage >= batteryThresh;
    } else {
      rawIgnition = ignition === true;
    }
  } else if (engineOnPref === 'Voltage') {
    if (voltage != null && !isNaN(voltage)) {
      rawIgnition = voltage >= batteryThresh;
    } else {
      rawIgnition = ignition === true;
    }
  } else if (engineOnPref === 'Digital Input 1') {
    rawIgnition = data?.din1 === true;
  } else {
    rawIgnition = ignition === true;
  }

  const lastIgnEvidenceMs = prevState && prevState.ignitionEvidenceAt
    ? new Date(prevState.ignitionEvidenceAt).getTime()
    : null;
  const hasFreshIgnEvidence = lastIgnEvidenceMs != null && !isNaN(lastIgnEvidenceMs)
    && (nowMs - lastIgnEvidenceMs) < IGNITION_EVIDENCE_TTL_MS;

  let ignitionEvidenceAt = prevState && prevState.ignitionEvidenceAt
    ? prevState.ignitionEvidenceAt
    : null;
  let ignitionSource = 'none';

  if (typeof ignition === 'boolean' && !data?.isHeartbeat && data?.ignitionInferred !== true) {
    if (isLivePacket) {
      ignitionEvidenceAt = new Date(nowMs).toISOString();
    }
    ignitionSource = engineOnPref === 'Voltage' ? 'voltage'
      : engineOnPref === 'Voltage+Ignition' ? 'acc+voltage'
      : engineOnPref === 'Digital Input 1' ? 'digital-input' : 'acc';
  } else if (data?.ignitionInferred === true) {
    ignitionSource = 'inferred-speed';
  }

  if (data?.isHeartbeat && data?.heartbeatIgnitionReported !== true && prevState && prevState.ignition === true) {
    if (hasFreshIgnEvidence) {
      rawIgnition = true;
      if (ignitionSource === 'none') ignitionSource = 'heartbeat-preserved';
    } else {
      rawIgnition = false;
      ignitionSource = 'stale-evidence-off';
    }
  }

  if (ignition == null && !data?.isHeartbeat) {
    if (isLivePacket && prevState && prevState.ignition !== undefined && hasFreshIgnEvidence) {
      rawIgnition = prevState.ignition;
      ignitionSource = 'preserved';
    } else {
      const inferredOn = (speed != null && parseFloat(speed) > 5)
        || (voltage != null && !isNaN(voltage) && voltage >= batteryThresh);
      rawIgnition = inferredOn;
      ignitionSource = inferredOn ? 'inferred-speed/voltage' : (isLivePacket ? 'stale-evidence-off' : 'buffered-inferred-off');
    }
  }

  let finalIgnition = rawIgnition;
  let ignitionOffPendingSince = null;

  // Anti-flap OFF hold applies ONLY to live packets against live prevState;
  // buffered historical dumps must use their own packet-level rawIgnition.
  if (isLivePacket && rawIgnition === false && prevState && prevState.ignition === true) {
    const pendingRaw = prevState.ignitionOffPendingSince;
    const pendingMs = pendingRaw ? new Date(pendingRaw).getTime() : null;
    const pendingValid = pendingMs != null && !isNaN(pendingMs);
    if (pendingValid && (nowMs - pendingMs) >= IGNITION_OFF_HOLD_MS) {
      finalIgnition = false;
    } else {
      finalIgnition = true;
      ignitionOffPendingSince = pendingValid ? pendingRaw : new Date(nowMs).toISOString();
    }
  }

  return {
    isLivePacket,
    rawIgnition,
    finalIgnition,
    ignitionOffPendingSince,
    ignitionEvidenceAt,
    ignitionSource
  };
}

module.exports = {
  IGNITION_EVIDENCE_TTL_MS,
  IGNITION_OFF_HOLD_MS,
  resolvePacketIgnition
};
