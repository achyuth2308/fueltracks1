const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalizes a ReportGroupVehicleSidebar selection into a scope object.
 * @param {string} id - Selected vehicle id or '' for multi-vehicle selections
 * @param {object} [meta] - Selection metadata from ReportGroupVehicleSidebar
 * @returns {{ vehicleId: string, groupName: string, groupObj: object|null }}
 */
export function parseSidebarVehicleSelection(id, meta) {
  if (meta?.isAll) {
    return { vehicleId: 'ALL', groupName: 'All', groupObj: null };
  }
  if (meta?.isAllInGroup) {
    return {
      vehicleId: 'ALL',
      groupName: meta.groupName || 'All',
      groupObj: meta.group || null
    };
  }
  return { vehicleId: id, groupName: 'All', groupObj: null };
}

/**
 * Appends vehicleId / groupId / vehicleIds / orgId query parameters for report API calls.
 */
export function appendReportScopeParams(params, { vehicleId, groupName, groupObj, vehicles = [] }) {
  const isAll = !vehicleId || vehicleId === 'ALL' || vehicleId === 'All';
  if (!isAll) {
    params.append('vehicleId', vehicleId);
    return;
  }

  if (groupName && groupName !== 'All') {
    const gId = groupObj?.id;
    if (gId && UUID_REGEX.test(String(gId))) {
      params.append('groupId', gId);
    } else if (Array.isArray(groupObj?.vehicles) && groupObj.vehicles.length > 0) {
      params.append('vehicleIds', groupObj.vehicles.map(v => v.id).join(','));
    }
    return;
  }

  const orgIds = Array.from(new Set(vehicles.map(v => v.org_id).filter(Boolean)));
  if (orgIds.length === 1) {
    params.append('orgId', orgIds[0]);
  }
}

/**
 * Computes consistent summary header labels for single-vehicle, group-all, and fleet-all views.
 */
export function getReportScopeSummary({ vehicleId, groupName, groupObj, selectedVehicle, vehicles = [] }) {
  const isAll = vehicleId === 'ALL' || vehicleId === 'All';
  if (!isAll) {
    return {
      isMulti: false,
      groupLabel: selectedVehicle?.group_name || selectedVehicle?.group?.name || selectedVehicle?.org_name || 'Default Group',
      nameLabel: selectedVehicle?.name || selectedVehicle?.plate || '-',
      idLabel: selectedVehicle?.plate || selectedVehicle?.imei || selectedVehicle?.id || '-'
    };
  }
  const isGroup = Boolean(groupName && groupName !== 'All');
  const count = isGroup ? (groupObj?.vehicles?.length ?? 0) : vehicles.length;
  return {
    isMulti: true,
    groupLabel: isGroup ? groupName : 'All Groups',
    nameLabel: isGroup ? `All Vehicles in ${groupName} (${count})` : `All Vehicles (${count})`,
    idLabel: `${count} Vehicle${count === 1 ? '' : 's'}`
  };
}
