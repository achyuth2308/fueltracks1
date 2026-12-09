/**
 * Shared Fuel Vehicle Identification Utility
 * Identifies whether a vehicle has fuel hardware/sensor monitoring enabled.
 */
export function isFuelVehicle(vehicle) {
  if (!vehicle) return false;
  const meta = vehicle.metadata || {};
  const tankSize = parseFloat(meta.tankSize || meta.tank_size || vehicle.tank_capacity || 0);
  const fuelType = meta.fuelType || meta.fuel_type || '';
  const hasCalibration = Array.isArray(meta.calibrationPoints) && meta.calibrationPoints.length > 0;
  const hasFuelCalibration = meta.fuelCalibration && (
    (Array.isArray(meta.fuelCalibration.calibrationPoints) && meta.fuelCalibration.calibrationPoints.length > 0) ||
    Object.keys(meta.fuelCalibration).length > 0
  );
  const hasLiveFuel = vehicle.current_fuel != null && Number(vehicle.current_fuel) > 0;
  const hasFuelLevel = vehicle.fuel_level != null && Number(vehicle.fuel_level) > 0;
  const fuelTypeValid = fuelType && fuelType !== 'None' && fuelType !== '';
  const licenceOk = vehicle.licenceId && (vehicle.licenceId.startsWith('AD') || vehicle.licenceId.startsWith('EN'));

  return (tankSize > 0 && fuelTypeValid) || hasCalibration || hasFuelCalibration || hasLiveFuel || hasFuelLevel || licenceOk;
}
