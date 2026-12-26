import { useState, useEffect, useCallback } from 'react';
import * as vehicleApi from '../api/vehicleApi';
import * as adminApi from '../api/adminApi';
import { useSocket } from './useSocket';
import { useAuth } from './useAuth';

export const useVehicles = (initialParams = {}) => {
  const { user } = useAuth();
  const [vehicles, setVehicles] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [params, setParams] = useState(initialParams);
  const [pagination, setPagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });

  const { socket, connected, joinVehicleRoom, leaveVehicleRoom } = useSocket();

  const fetchVehicles = useCallback(async (currentParams = params, { silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
    }
    try {
      const response = await vehicleApi.getVehicles(currentParams);
      const rawData = response?.data || (Array.isArray(response) ? response : []);
      if (response?.success || Array.isArray(rawData)) {
        setVehicles(rawData || []);
        if (response.pagination) {
          setPagination(response.pagination);
        }
        setError(null);
      } else if (!silent) {
        setError('Failed to load vehicles');
      }
    } catch (err) {
      console.error('Failed to load vehicles:', err);
      if (!silent) {
        setError(err.response?.data?.error || 'Failed to fetch vehicles');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [params]);

  const fetchGroups = useCallback(async () => {
    try {
      const response = await adminApi.getGroups();
      if (response.success) {
        setGroups(response.data);
      }
    } catch (err) {
      console.error('Failed to load groups:', err);
    }
  }, []);

  // Fetch initial data
  useEffect(() => {
    fetchVehicles();
    fetchGroups();
  }, [fetchVehicles, fetchGroups]);

  // Polling fallback when WebSocket is disconnected (prevents tab suspension freezes)
  useEffect(() => {
    let pollInterval = null;
    if (!connected) {
      console.log('[useVehicles] Socket disconnected. Starting 30s API polling fallback...');
      pollInterval = setInterval(() => {
        fetchVehicles(params, { silent: true });
      }, 30000);
    }
    return () => {
      if (pollInterval) {
        clearInterval(pollInterval);
      }
    };
  }, [connected, fetchVehicles, params]);

  const vehicleIdsStr = vehicles.map(v => v.id).sort().join(',');

  // Subscribe to individual vehicle rooms (skip for superadmin / huge fleets since org room handles broadcasts)
  useEffect(() => {
    if (!socket || !connected || vehicles.length === 0) return;
    if (user?.role === 'superadmin' || vehicles.length > 200) return;

    vehicles.forEach(vehicle => {
      joinVehicleRoom(vehicle.id);
    });

    return () => {
      vehicles.forEach(vehicle => {
        leaveVehicleRoom(vehicle.id);
      });
    };
  }, [socket, connected, vehicleIdsStr, joinVehicleRoom, leaveVehicleRoom, user?.role, vehicles.length]);

  // Handle Socket.io real-time updates for matching vehicles in the list
  useEffect(() => {
    if (!socket) return;

    const handleFleetUpdate = (data) => {
      // data: { vehicleId, lat, lng, speed, ignition, ... }
      setVehicles((prevVehicles) =>
        prevVehicles.map((vehicle) => {
          if (vehicle.id === data.vehicleId) {
              const incomingSeen = data.last_seen || data.serverTime || data.deviceTime;
              // Ignore out-of-order / replayed packets using server arrival time when present
              if (incomingSeen && vehicle.last_seen && !data.last_seen && !data.serverTime) {
                const incoming = new Date(incomingSeen).getTime();
                const current = new Date(vehicle.last_seen).getTime();
                if (!Number.isNaN(incoming) && !Number.isNaN(current) && incoming < current) return vehicle;
              }
              const isOnlineStatus = data.is_online !== undefined ? data.is_online : (data.isOnline !== undefined ? data.isOnline : true);
              return {
                ...vehicle,
                lat: data.lat !== undefined ? data.lat : vehicle.lat,
                lng: data.lng !== undefined ? data.lng : vehicle.lng,
                current_speed: data.speed !== undefined ? (isOnlineStatus ? data.speed : 0) : vehicle.current_speed,
                current_ignition: data.ignition !== undefined ? !!data.ignition : vehicle.current_ignition,
                current_fuel: data.fuel !== undefined && data.fuel !== null ? data.fuel : vehicle.current_fuel,
                tanks: data.tanks !== undefined && data.tanks !== null ? data.tanks : vehicle.tanks,
                tank_capacity: data.tank_capacity !== undefined ? data.tank_capacity : vehicle.tank_capacity,
                fuel_percentage: data.fuel_percentage !== undefined ? data.fuel_percentage : vehicle.fuel_percentage,
                current_voltage: data.voltage !== undefined && data.voltage !== null ? data.voltage : vehicle.current_voltage,
                current_odometer: data.odometer !== undefined && data.odometer !== null ? data.odometer : vehicle.current_odometer,
                current_direction: data.direction !== undefined && data.direction !== null ? data.direction : vehicle.current_direction,
                current_satellites: data.satellites !== undefined && data.satellites !== null ? data.satellites : vehicle.current_satellites,
                current_gsm_signal: data.gsmSignal !== undefined && data.gsmSignal !== null ? data.gsmSignal : vehicle.current_gsm_signal,
                is_online: isOnlineStatus,
                today_distance: data.today_distance !== undefined ? data.today_distance : vehicle.today_distance,
                last_seen: incomingSeen || vehicle.last_seen || new Date().toISOString(),
              };
          }
          return vehicle;
        })
      );
    };

    const handleLicenseUpdated = () => {
      fetchVehicles(params, { silent: true });
    };

    socket.on('fleet:update', handleFleetUpdate);
    socket.on('location:update', handleFleetUpdate);
    socket.on('vehicle:license_updated', handleLicenseUpdated);

    return () => {
      socket.off('fleet:update', handleFleetUpdate);
      socket.off('location:update', handleFleetUpdate);
      socket.off('vehicle:license_updated', handleLicenseUpdated);
    };
  }, [socket, fetchVehicles, params]);

  const updateParams = useCallback((newParams) => {
    setParams((prev) => {
      const updated = { ...prev, ...newParams };
      fetchVehicles(updated);
      return updated;
    });
  }, [fetchVehicles]);

  const refetch = useCallback(() => {
    fetchVehicles();
    fetchGroups();
  }, [fetchVehicles, fetchGroups]);

  return {
    vehicles,
    groups,
    loading,
    error,
    params,
    pagination,
    updateParams,
    refetch,
  };
};
