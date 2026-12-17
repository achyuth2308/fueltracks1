const PORT_TO_MODEL = {
  '5000': 'BSTPL-17',
  '5001': 'AIS140 V1 / tNavIC',
  '5002': 'Concox V5 / VL149',
  '5003': 'AIS140 V2',
  '5004': 'VOLTY',
  '5005': 'FMB 920',
  '5006': 'PT06',
  '5007': 'EC08 (GT06)',
  '5008': 'PN02',
  '5009': 'V5 4G',
  '5010': 'BSTPL-17IS',
  '5011': 'NAV 140',
  '5013': 'B20',
  '5014': 'PET_TRACKER',
  '5015': 'EC401',
};

export function getDeviceModelFromServer(serverName) {
  if (!serverName) return null;
  const match = String(serverName).match(/:(\d{4})\b/);
  const port = match ? match[1] : String(serverName).trim();
  return PORT_TO_MODEL[port] || null;
}
