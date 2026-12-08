import React, { useState, useEffect, useRef, useMemo } from 'react';
import CustomDatePicker from '../../components/ui/CustomDatePicker';
import SearchableSelect from '../../components/ui/SearchableSelect';
import { formatLocalDate, formatLocalTime } from '../../utils/dateUtils';
import { useParams, useNavigate } from 'react-router-dom';
import { Loader2, Play, Pause, Square, ChevronRight, ChevronLeft, Info, Link as LinkIcon, Download, ArrowLeft, Shield, Check, Search, Truck } from 'lucide-react';
import * as vehicleApi from '../../api/vehicleApi';
import { useVehicles } from '../../hooks/useVehicles';
import axiosInstance, { adminApi } from '../../api/axios';
import VehicleGeofenceEditorModal from '../../components/geofence/VehicleGeofenceEditorModal';
import { hasPhysicalFuelSensor } from '../../utils/licenseUtils';
import { getRoutePointFuelMeters } from '../../utils/tankUtils';

const formatDurationText = (ms) => {
  if (!ms || ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};
import RouteMap from '../../components/map/RouteMap';
import { getAddressFromCoordinates } from '../../utils/geocodeUtils';

const AddressCell = ({ lat, lng }) => {
  const [address, setAddress] = useState(null);
  const [loading, setLoading] = useState(false);

  const fetchAddress = async (e) => {
    e.stopPropagation();
    if (!lat || !lng) return;
    setLoading(true);
    try {
      const addr = await getAddressFromCoordinates(lat, lng, true); // true forces a cache bypass
      setAddress(addr);
    } catch (err) {
      setAddress('Error fetching');
    }
    setLoading(false);
  };

  if (!address) {
    return (
      <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', textAlign: 'center' }}>
        <button onClick={fetchAddress} style={{ cursor: 'pointer', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '4px', color: '#0284C7', fontSize: '9px', fontWeight: 600, padding: '2px 6px' }}>
          {loading ? '...' : 'Get Address'}
        </button>
      </td>
    );
  }

  return <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', fontSize: '9px', color: '#000000', maxWidth: '140px', whiteSpace: 'normal', wordWrap: 'break-word' }}>{address}</td>;
};

// Calculate distance between two coordinates in kilometers using Haversine formula
const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

// Calculate Cardinal Direction from course or coordinates
const getDirectionStr = (course, prevLat, prevLng, currLat, currLng) => {
  if (course !== undefined && course !== null) {
    const val = Math.floor((course / 22.5) + 0.5);
    const arr = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return arr[(val % 16)];
  }
  if (prevLat && prevLng && currLat && currLng) {
    const lat1 = prevLat * Math.PI / 180;
    const lat2 = currLat * Math.PI / 180;
    const dLon = (currLng - prevLng) * Math.PI / 180;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    let brng = Math.atan2(y, x) * 180 / Math.PI;
    if (brng < 0) brng += 360;
    const val = Math.floor((brng / 22.5) + 0.5);
    const arr = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return arr[(val % 16)];
  }
  return 'N/A';
};

const HistoryPage = ({ setAppVehicles }) => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [vehicle, setVehicle] = useState(null);
  const [allGroups, setAllGroups] = useState([]);
  const [allVehicles, setAllVehicles] = useState([]);
  const { vehicles: hookVehicles } = useVehicles();
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [leftSearch, setLeftSearch] = useState('');

  const [points, setPoints] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isRightPanelOpen, setIsRightPanelOpen] = useState(true);

  // Playback state
  const [currentPointIndex, setCurrentPointIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState('Slow');
  const stopWatchTimeRef = useRef(0); // Tracks real-world ms spent watching a parked point

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const rowsPerPage = 100;

  // Tabs state
  const [activeTab, setActiveTab] = useState('All');
  // Geofence modal from Stoppage state
  const [geofenceModalOpen, setGeofenceModalOpen] = useState(false);
  const [geofenceTargetStop, setGeofenceTargetStop] = useState(null);
  const [geofenceSuccessMsg, setGeofenceSuccessMsg] = useState('');
  const [selectedStoppage, setSelectedStoppage] = useState(null);
  const tabs = ['All', 'Movement', 'OverSpeed', 'Parked', 'Idle', 'Ignition', 'Stoppage'];

  // Calculate filtered points for the table based on active tab
  // NOTE: All tabs (including 'All') exclude ignition OFF records to reduce noise.
  // The map/playback still uses the full 'points' array for an accurate route line.
  const getFilteredPoints = () => {
    // Base: Movement points include any point where speed > 0 or ignition is ON
    const travelPoints = points.filter(p => (p.speed && p.speed > 0) || p.ignition);

    if (activeTab === 'All') return points;
    if (activeTab === 'Movement') return travelPoints;
    if (activeTab === 'OverSpeed') return points.filter(p => p.speed > 60);

    // Non-travel tabs filter specific statuses
    const ignitionOn = points.filter(p => p.ignition);
    if (activeTab === 'Parked') return points.filter(p => (p.speed || 0) <= 3 && !p.ignition);
    if (activeTab === 'Idle') return ignitionOn.filter(p => (p.speed || 0) <= 3);
    if (activeTab === 'Ignition') return ignitionOn;
    if (activeTab === 'Stoppage') return points.filter(p => (p.speed || 0) <= 3);

    return points;
  };

  const filteredPoints = getFilteredPoints();

  // Compute Stoppage places from all route points for this date
  const stoppagesList = useMemo(() => {
    if (!points || points.length === 0) return [];
    const stops = [];
    let stopStart = null;
    let stopEnd = null;
    let overspeedCount = 0;
    let firstPointIdx = 0;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p.lat || !p.lng) continue;

      if ((p.speed || 0) <= 5) {
        if (!stopStart) {
          stopStart = p;
          firstPointIdx = i;
        }
        stopEnd = p;
        overspeedCount = 0;
      } else {
        if (stopStart && stopEnd) {
          overspeedCount++;
          if (overspeedCount >= 2) {
            const startMs = new Date(stopStart.device_time).getTime();
            const endMs = new Date(stopEnd.device_time).getTime();
            const diffMin = (endMs - startMs) / (1000 * 60);
            if (diffMin >= 2) {
              stops.push({
                id: `stop-${stops.length + 1}`,
                index: stops.length + 1,
                lat: parseFloat(stopStart.lat),
                lng: parseFloat(stopStart.lng),
                startTime: stopStart.device_time,
                endTime: stopEnd.device_time,
                durationMs: endMs - startMs,
                type: stopStart.ignition ? 'Idle (Engine ON)' : 'Parked (Engine OFF)',
                ignition: !!stopStart.ignition,
                pointIndex: firstPointIdx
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
      if (diffMin >= 2) {
        stops.push({
          id: `stop-${stops.length + 1}`,
          index: stops.length + 1,
          lat: parseFloat(stopStart.lat),
          lng: parseFloat(stopStart.lng),
          startTime: stopStart.device_time,
          endTime: stopEnd.device_time,
          durationMs: endMs - startMs,
          type: stopStart.ignition ? 'Idle (Engine ON)' : 'Parked (Engine OFF)',
          ignition: !!stopStart.ignition,
          pointIndex: firstPointIdx
        });
      }
    }
    return stops;
  }, [points]);

  // Data table filter (keeps parked/idle rows visible in their tabs, cleans jitter in All/Movement)
  const tableFilteredPoints = useMemo(() => {
    if (activeTab === 'Parked' || activeTab === 'Idle' || activeTab === 'Stoppage') {
      return filteredPoints;
    }
    return filteredPoints.filter(p => (p.speed || 0) > 5 || p.ignition);
  }, [activeTab, filteredPoints]);

  const handleOpenGeofenceModal = (stop) => {
    setGeofenceTargetStop(stop);
    setGeofenceModalOpen(true);
  };

  const handleSaveGeofence = async (formData) => {
    const targetVehId = vehicle?.id || id;
    if (!targetVehId) return;

    try {
      if (formData.isPair) {
        if (formData.fromGeofence?.id) {
          await axiosInstance.post(`/api/vehicles/${targetVehId}/geofences/link`, {
            geofenceId: formData.fromGeofence.id,
            vehicleIds: formData.vehicleIds,
          });
        } else if (formData.fromGeofence) {
          await axiosInstance.post(`/api/vehicles/${targetVehId}/geofences`, formData.fromGeofence);
        }
        if (formData.transitDirection !== 'round_trip' && formData.toGeofence) {
          if (formData.toGeofence?.id) {
            await axiosInstance.post(`/api/vehicles/${targetVehId}/geofences/link`, {
              geofenceId: formData.toGeofence.id,
              vehicleIds: formData.vehicleIds,
            });
          } else {
            await axiosInstance.post(`/api/vehicles/${targetVehId}/geofences`, formData.toGeofence);
          }
        }
      } else if (formData.id) {
        await axiosInstance.put(`/api/vehicles/${targetVehId}/geofences/${formData.id}`, formData);
      } else {
        await axiosInstance.post(`/api/vehicles/${targetVehId}/geofences`, formData);
      }

      setGeofenceModalOpen(false);
      setGeofenceTargetStop(null);
      setGeofenceSuccessMsg('Geofence set successfully at this stoppage location!');
      setTimeout(() => setGeofenceSuccessMsg(''), 4500);
    } catch (err) {
      console.error('Failed to save geofence:', err);
      alert(err.response?.data?.error || err.message || 'Failed to save geofence');
    }
  };

  const handleExportStoppagesCSV = () => {
    if (stoppagesList.length === 0) return;
    const headers = ['#', 'Stopped At', 'Started At', 'Duration', 'Status', 'Latitude', 'Longitude'];
    const rows = [headers.join(',')];
    stoppagesList.forEach(s => {
      rows.push([
        s.index,
        formatLocalTime(s.startTime).replace(',', ''),
        formatLocalTime(s.endTime).replace(',', ''),
        formatDurationText(s.durationMs),
        s.type,
        s.lat,
        s.lng
      ].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${vehicle?.name || 'Vehicle'}_Stoppages.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (filteredPoints.length > 0 && currentPointIndex >= 0 && tableFilteredPoints.length > 0) {
      const activeP = filteredPoints[currentPointIndex];
      if (activeP) {
        const activeTime = new Date(activeP.device_time).getTime();
        let tableIndex = 0;
        // Find the index of the active point (or closest prior point) in the table's filtered array
        for (let i = tableFilteredPoints.length - 1; i >= 0; i--) {
          if (new Date(tableFilteredPoints[i].device_time).getTime() <= activeTime) {
            tableIndex = i;
            break;
          }
        }
        const neededPage = Math.floor(tableIndex / rowsPerPage) + 1;
        setCurrentPage(prev => prev !== neededPage ? neededPage : prev);
      }
    }
  }, [currentPointIndex, filteredPoints, tableFilteredPoints, rowsPerPage]);

  // Auto-scroll the table to the active row during playback
  useEffect(() => {
    if (isPlaying && filteredPoints.length > 0 && currentPointIndex >= 0 && currentPointIndex < filteredPoints.length) {
      const activeP = filteredPoints[currentPointIndex];
      if (activeP) {
        const rowElement = document.getElementById(`row-time-${activeP.device_time}`);
        if (rowElement) {
          rowElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  }, [currentPointIndex, isPlaying, filteredPoints]);

  const indexOfLastRow = currentPage * rowsPerPage;
  const indexOfFirstRow = indexOfLastRow - rowsPerPage;
  const currentRows = tableFilteredPoints.slice(indexOfFirstRow, indexOfLastRow);
  const totalPages = Math.ceil(tableFilteredPoints.length / rowsPerPage) || 1;

  // Date range defaults: Today
  const getTodayRange = () => {
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0);
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59);
    const toLocalISO = (d) => {
      const offsetMs = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
    };
    return {
      start: toLocalISO(start),
      end: toLocalISO(end)
    };
  };

  const [startDate, setStartDate] = useState(getTodayRange().start);
  const [endDate, setEndDate] = useState(getTodayRange().end);

  useEffect(() => {
    const fetchInitialData = async () => {
      try {
        if (!id) {
          const vList = await vehicleApi.getVehicles({ limit: 1000 });
          if (vList?.success && vList.data?.length > 0) {
            navigate('/vehicles/' + vList.data[0].id + '/history', { replace: true });
            return;
          }
        }
        // Fetch current vehicle
        const response = await vehicleApi.getVehicleById(id);
        if (response.success) {
          setVehicle(response.data);
          if (response.data.groups && response.data.groups.length > 0) {
            setSelectedGroupId(response.data.groups[0].id);
          }
        }

        // Fetch all groups and vehicles for the dropdowns
        const [groupsRes, vehiclesRes] = await Promise.all([
          adminApi.getGroups({ limit: 1000 }),
          vehicleApi.getVehicles({ limit: 1000 })
        ]);

        if (groupsRes?.success) setAllGroups(groupsRes.data || []);
        if (vehiclesRes?.success) {
          const vData = vehiclesRes.data || [];
          setAllVehicles(vData);
          if (setAppVehicles && vData.length > 0) {
            setAppVehicles(vData);
          }
        }

      } catch (err) {
        console.error('Failed to fetch initial data:', err);
      }
    };
    fetchInitialData();
  }, [id]);

  // Filter vehicles by selected group
  const baseVehicles = allVehicles.length > 0 ? allVehicles : hookVehicles;
  const displayedVehicles = selectedGroupId
    ? baseVehicles.filter(v => v.group_name && v.group_name.includes(allGroups.find(g => g.id === selectedGroupId)?.name))
    : baseVehicles;

  const fetchRouteHistory = async (overrideStart, overrideEnd) => {
    const isExpired = vehicle?.licence_expire_date && new Date(vehicle.licence_expire_date) < new Date();
    if (isExpired) {
      setError('Vehicle license has expired. Route history playback is locked until renewed.');
      return;
    }
    const rawStart = overrideStart || startDate;
    const rawEnd = overrideEnd || endDate;
    const startObj = new Date(rawStart);
    // Expand HH:mm end timestamps to the end of that minute (:59.999) so 11:59 PM includes all packets until 23:59:59
    const normalizedEndStr = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(rawEnd))
      ? `${rawEnd}:59.999`
      : rawEnd;
    const endObj = new Date(normalizedEndStr);

    if (isNaN(startObj.getTime()) || isNaN(endObj.getTime())) {
      setError('Invalid Start or End date/time.');
      return;
    }
    if (startObj.getTime() > endObj.getTime()) {
      setError('Start date/time must be before End date/time.');
      return;
    }

    setLoading(true);
    setError(null);
    setIsPlaying(false);
    setCurrentPointIndex(0);
    setCurrentPage(1);
    try {
      const routeRes = await vehicleApi.getVehicleRoute(id, {
        startDate: startObj.toISOString(),
        endDate: endObj.toISOString()
      });
      if (routeRes?.success) {
        if (!routeRes.data || routeRes.data.length === 0) {
          setPoints([]);
        } else {
          const processedPoints = routeRes.data.filter(p => {
            const lat = parseFloat(p.lat);
            const lng = parseFloat(p.lng);
            // Filter out invalid coordinates (e.g., 0,0 or out of bounds)
            // Using India's bounding box as defined in RouteMap
            return !isNaN(lat) && !isNaN(lng) && lat > 6.5 && lat < 37.5 && lng > 68.0 && lng < 98.0;
          }).map(p => {
            return { ...p, lat: parseFloat(p.lat), lng: parseFloat(p.lng) };
          });

          // Ensure chronological (string comparison is safe for ISO dates and much faster)
          const sorted = [...processedPoints].sort((a, b) => a.device_time.localeCompare(b.device_time));

          // Anomaly Filter: Removes LBS teleports and GPS glitches
          const anomalyFiltered = [];
          let consecutiveRejects = 0;
          for (let i = 0; i < sorted.length; i++) {
            const p = sorted[i];
            if (anomalyFiltered.length === 0) {
              anomalyFiltered.push(p);
              continue;
            }
            const prev = anomalyFiltered[anomalyFiltered.length - 1];
            const dist = calculateDistance(parseFloat(prev.lat), parseFloat(prev.lng), parseFloat(p.lat), parseFloat(p.lng));
            const timeDiffMin = (new Date(p.device_time).getTime() - new Date(prev.device_time).getTime()) / 60000;
            const impliedSpeedKmph = timeDiffMin > 0 ? (dist / (timeDiffMin / 60)) : (dist > 0.05 ? Infinity : 0);

            const isImpossible = (impliedSpeedKmph > 150 && dist > 0.2) || (impliedSpeedKmph > 80 && (p.speed || 0) < 20 && dist > 0.5);

            if (isImpossible) {
              if (anomalyFiltered.length >= 2) {
                const prevPrev = anomalyFiltered[anomalyFiltered.length - 2];
                const distPrevPrev = calculateDistance(parseFloat(prevPrev.lat), parseFloat(prevPrev.lng), parseFloat(p.lat), parseFloat(p.lng));
                const timeDiffPrevPrev = (new Date(p.device_time).getTime() - new Date(prevPrev.device_time).getTime()) / 60000;
                const speedPrevPrev = timeDiffPrevPrev > 0 ? (distPrevPrev / (timeDiffPrevPrev / 60)) : (distPrevPrev > 0.05 ? Infinity : 0);
                
                if (speedPrevPrev < 150) {
                  // Prev was the anomaly that got accepted. Swap it out!
                  anomalyFiltered.pop();
                  anomalyFiltered.push(p);
                  consecutiveRejects = 0;
                  continue;
                }
              }
              
              consecutiveRejects++;
              if (consecutiveRejects > 3) {
                // Vehicle might have actually teleported while offline (e.g. towed)
                anomalyFiltered.push(p);
                consecutiveRejects = 0;
              }
              continue; // Reject anomaly
            }
            
            consecutiveRejects = 0;
            anomalyFiltered.push(p);
          }

          // Static Drift Filter: Removes GPS starburst clusters when parked
          const driftFiltered = [];
          let lastValid = null;
          for (const p of anomalyFiltered) {
            if (!lastValid) {
              driftFiltered.push(p);
              lastValid = p;
              continue;
            }
            const distKm = calculateDistance(lastValid.lat, lastValid.lng, p.lat, p.lng);
            const timeDiffMin = (new Date(p.device_time).getTime() - new Date(lastValid.device_time).getTime()) / 60000;

            // Keep point if:
            // 1) Vehicle moved >= 5 meters (0.005 km)
            // 2) Vehicle speed > 0
            // 3) Ignition is ON
            // 4) More than 3 minutes passed (heartbeat while stationary)
            if (distKm >= 0.005 || (p.speed && p.speed > 0) || p.ignition || timeDiffMin >= 3) {
              driftFiltered.push(p);
              lastValid = p;
            }
          }

          let cumulativeDist = 0;
          const withDist = driftFiltered.map((p, idx, arr) => {
            if (idx > 0) {
              const segDist = calculateDistance(
                parseFloat(arr[idx - 1].lat), parseFloat(arr[idx - 1].lng),
                parseFloat(p.lat), parseFloat(p.lng)
              );
              // Only accumulate real movement (> 10m). Filters GPS jitter while parked.
              // Also cap single-segment jumps at 5km to reject teleport glitches.
              if (segDist > 0.01 && segDist < 5) {
                cumulativeDist += segDist;
              }
            }
            return { ...p, cDist: parseFloat(cumulativeDist.toFixed(3)) };
          });

          setPoints(withDist);
        }
      }
    } catch (err) {
      console.error('Failed to load history logs:', err);
      setError('Failed to fetch history logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (vehicle) fetchRouteHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, vehicle]);

  // Playback Timer logic
  useEffect(() => {
    let timer = null;
    if (isPlaying && filteredPoints.length > 0) {
      const speedMs = {
        'Slow': 800,
        'Normal': 350,
        'Fast': 70
      }[playbackSpeed] || 350;

      const isZeroSpeed = (pt) => pt && Math.round(pt.speed || 0) === 0;

      timer = setInterval(() => {
        setCurrentPointIndex((prev) => {
          if (prev >= filteredPoints.length - 1) {
            stopWatchTimeRef.current = 0;
            setIsPlaying(false);
            clearInterval(timer);
            return prev;
          }

          let nextIndex = prev + 1;
          const nextPoint = filteredPoints[nextIndex];

          // When speed == 0, stay in the stationary block for only 5 seconds (5000ms), then skip to moving
          if (isZeroSpeed(nextPoint)) {
            stopWatchTimeRef.current += speedMs;

            if (stopWatchTimeRef.current >= 5000) {
              let skipIndex = nextIndex;
              while (skipIndex < filteredPoints.length && isZeroSpeed(filteredPoints[skipIndex])) {
                skipIndex++;
              }
              stopWatchTimeRef.current = 0;
              if (skipIndex < filteredPoints.length) {
                return skipIndex;
              }
              setIsPlaying(false);
              clearInterval(timer);
              return filteredPoints.length - 1;
            }
          } else {
            stopWatchTimeRef.current = 0;
          }

          return nextIndex;
        });
      }, speedMs);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isPlaying, filteredPoints, playbackSpeed]);

  const setQuickRange = (rangeType) => {
    const now = new Date();
    let start, end;
    const toLocalISO = (d) => {
      const offsetMs = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
    };

    if (rangeType === '6h') {
      start = new Date(now.getTime() - 6 * 60 * 60 * 1000);
      end = now;
    } else if (rangeType === '12h') {
      start = new Date(now.getTime() - 12 * 60 * 60 * 1000);
      end = now;
    } else if (rangeType === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    } else if (rangeType === 'yesterday') {
      const yest = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      start = new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 0, 0, 0);
      end = new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 23, 59, 59);
    }

    const startStr = toLocalISO(start);
    const endStr = toLocalISO(end);
    setStartDate(startStr);
    setEndDate(endStr);
    fetchRouteHistory(startStr, endStr);
  };

  const handleExportCSV = () => {
    if (filteredPoints.length === 0) return;
    const headers = ['Date & Time', 'Speed (kmph)', 'Address', 'Direction', 'C-Dist (KMS)', 'Odo (KMS)', 'Fuel (Ltrs)', 'Ignition Status'];
    const csvRows = [headers.join(',')];
    filteredPoints.forEach((p) => {
      const row = [
        formatLocalTime(p.device_time).replace(',', ''),
        p.speed || 0,
        'Address not resolved',
        'N/A',
        p.cDist !== undefined ? p.cDist.toFixed(2) : '0.00',
        (() => { const srv = p.odometer != null ? Number(p.odometer) : null; if (srv != null && !isNaN(srv)) return srv >= 100 ? srv.toFixed(1) : srv.toFixed(2); const base = parseFloat(vehicle?.metadata?.odometerReading) || (points[0]?.odometer ? Number(points[0].odometer) : 0); const val = base + (p.cDist || 0); return val >= 100 ? val.toFixed(1) : val.toFixed(2); })(),
        p.fuel !== undefined && p.fuel !== null ? Number(p.fuel).toFixed(2) : '0.00',
        p.ignition ? 'ON' : 'OFF'
      ];
      csvRows.push(row.join(','));
    });
    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `${vehicle?.name || 'Vehicle'}_GPS_History.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleStop = () => {
    stopWatchTimeRef.current = 0;
    setIsPlaying(false);
    setCurrentPointIndex(0);
  };

  const activePoint = (filteredPoints.length > 0 && currentPointIndex >= 0 && currentPointIndex < filteredPoints.length) ? filteredPoints[currentPointIndex] : null;

  // Total distance = cumulative Haversine distance from first to last point
  // (not odometer diff — odometer can be null for buffered/historical packets)
  const totalDist = points.length > 0 ? (points[points.length - 1].cDist || 0) : 0;

  // --- Draw Semi-Circle Gauges ---
  const renderSemiCircle = (value, max, label, unit, colorRanges) => {
    const percentage = Math.min(Math.max(value / max, 0), 1);

    // Determine color based on ranges (e.g. [{max: 33, color: 'green'}, {max: 66, color: 'yellow'}, {max: 100, color: 'red'}])
    let strokeColor = '#22c55e'; // default green
    for (let range of colorRanges) {
      if (percentage * 100 <= range.max) {
        strokeColor = range.color;
        break;
      }
    }

    // Calculate stroke dash based on half-circle (Math.PI * radius)
    const radius = 40;
    const circumference = Math.PI * radius;
    const strokeDashoffset = circumference - (percentage * circumference);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '132px', padding: '4px', flexShrink: 0 }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>{label}</div>

        <div style={{ position: 'relative', width: '112px', height: '60px' }}>
          {/* Background Track */}
          <svg width="112" height="56" viewBox="0 0 100 50" style={{ position: 'absolute', top: 0, left: 0 }}>
            <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="#E2E8F0" strokeWidth="10" strokeLinecap="round" />
          </svg>

          {/* Value Track */}
          <svg width="112" height="56" viewBox="0 0 100 50" style={{ position: 'absolute', top: 0, left: 0 }}>
            <path
              d="M 10 50 A 40 40 0 0 1 90 50"
              fill="none"
              stroke={strokeColor}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.4, 0, 0.2, 1), stroke 0.6s ease' }}
            />
          </svg>

          {/* Text in the center of the arch */}
          <div style={{ position: 'absolute', bottom: '-2px', left: 0, right: 0, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '3px' }}>
              <span style={{ fontSize: '24px', fontWeight: 800, color: '#0F172A', lineHeight: '1' }}>{Math.round(value)}</span>
              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B' }}>{unit}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'row', position: 'absolute', inset: 0, background: '#F3F4F6', overflow: 'hidden', fontFamily: "'Inter', sans-serif" }}>

      {/* ═══════════ LEFT PANEL: MAP AREA ═══════════ */}
      <div style={{ position: 'absolute', inset: 0, background: '#E2E8F0', display: 'flex', flexDirection: 'column' }}>
        {/* Floating Back to Live Map Button */}
        <button
          onClick={() => navigate('/dashboard')}
          style={{
            position: 'absolute',
            top: '16px',
            left: '16px',
            zIndex: 1001,
            height: '34px',
            padding: '0 12px',
            borderRadius: '8px',
            background: '#FFFFFF',
            border: '1px solid #CBD5E1',
            boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            cursor: 'pointer',
            color: '#1E293B',
            fontSize: '12px',
            fontWeight: 700,
            transition: 'all 0.2s ease',
          }}
          onMouseEnter={e => {
            e.currentTarget.style.transform = 'scale(1.02)';
            e.currentTarget.style.boxShadow = '0 6px 16px rgba(0,0,0,0.18)';
            e.currentTarget.style.background = '#F8FAFC';
          }}
          onMouseLeave={e => {
            e.currentTarget.style.transform = 'scale(1)';
            e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.12)';
            e.currentTarget.style.background = '#FFFFFF';
          }}
          title="Back to Live Dashboard"
        >
          <ArrowLeft size={16} />
          Back
        </button>

        {/* Floating Left Fleet Vehicles Selector */}
        {(displayedVehicles.length > 0 || hookVehicles.length > 0) && (
        <div
          className="hidden md:flex flex-col"
          style={{
            position: 'absolute',
            top: '62px',
            left: '16px',
            width: '280px',
            maxHeight: 'calc(100% - 82px)',
            background: 'rgba(255, 255, 255, 0.95)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            borderRadius: '16px',
            border: '1px solid rgba(226, 232, 240, 0.9)',
            boxShadow: '0 12px 32px rgba(15, 23, 42, 0.14)',
            zIndex: 1000,
            overflow: 'hidden',
            fontFamily: "'Inter', system-ui, sans-serif"
          }}
        >
          <div style={{ padding: '10px 12px 8px', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Fleet Vehicles
            </div>
            <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600, marginTop: '1px', marginBottom: '8px' }}>
              {(displayedVehicles.length > 0 ? displayedVehicles : hookVehicles).length} {(displayedVehicles.length > 0 ? displayedVehicles : hookVehicles).length === 1 ? 'vehicle' : 'vehicles'}{allGroups.length > 0 ? ` • ${allGroups.length} ${allGroups.length === 1 ? 'group' : 'groups'}` : ''}
            </div>
            <div style={{ position: 'relative' }}>
              <Search size={12} color="#94A3B8" style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                placeholder="Search vehicle..."
                value={leftSearch}
                onChange={(e) => setLeftSearch(e.target.value)}
                style={{
                  width: '100%',
                  padding: '5px 8px 5px 28px',
                  borderRadius: '8px',
                  border: '1px solid #E2E8F0',
                  background: '#F8FAFC',
                  fontSize: '11.5px',
                  outline: 'none',
                  color: '#0F172A',
                  boxSizing: 'border-box'
                }}
              />
            </div>
          </div>
          {allGroups.length > 0 && (
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '7px 12px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0'
            }}>
              {allGroups.length > 1 ? (
                <select
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  style={{
                    fontSize: '11.5px', fontWeight: 800, color: '#0F172A',
                    background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '6px',
                    padding: '2px 6px', outline: 'none', maxWidth: '150px', cursor: 'pointer'
                  }}
                >
                  <option value="">All Groups</option>
                  {allGroups.map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              ) : (
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {allGroups[0].name}
                </span>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#475569', background: '#FFFFFF', border: '1px solid #E2E8F0', padding: '1px 7px', borderRadius: '999px' }}>
                  {(displayedVehicles.length > 0 ? displayedVehicles : hookVehicles).length} vehs
                </span>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#16A34A', background: '#F0FDF4', border: '1px solid #BBF7D0', padding: '1px 7px', borderRadius: '999px' }}>
                  • {(displayedVehicles.length > 0 ? displayedVehicles : hookVehicles).length}
                </span>
              </div>
            </div>
          )}
          <div style={{ overflowY: 'auto', padding: '6px' }}>
            {(displayedVehicles.length > 0 ? displayedVehicles : hookVehicles)
              .filter(v => !leftSearch.trim() || (v.name || '').toLowerCase().includes(leftSearch.toLowerCase()))
              .map(v => {
                const isSel = v.id === id;
                const spd = Number(v.current_speed || 0);
                const isRunning = v.current_ignition && spd > 0;
                const isIdle = v.current_ignition && spd === 0;
                const statusLabel = isRunning ? 'Running' : (isIdle ? 'Idle' : 'Parked');
                const statusColor = isRunning ? '#10B981' : (isIdle ? '#F59E0B' : '#64748B');
                const statusBg = isRunning ? '#ECFDF5' : (isIdle ? '#FFFBEB' : '#F1F5F9');
                return (
                  <div
                    key={v.id}
                    onClick={() => navigate(`/vehicles/${v.id}/history`)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '8px 10px',
                      borderBottom: '1px solid #F1F5F9',
                      cursor: 'pointer',
                      background: isSel ? '#ECFDF5' : '#FFFFFF',
                      borderLeft: isSel ? '3px solid #059669' : '3px solid transparent',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <div style={{
                        width: '30px', height: '30px', borderRadius: '8px',
                        background: isSel ? '#D1FAE5' : '#F1F5F9',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                      }}>
                        <Truck size={14} color={isSel ? '#059669' : '#10B981'} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{
                          fontSize: '12px', fontWeight: 800,
                          color: isSel ? '#065F46' : '#0F172A',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                        }}>
                          {v.name}
                        </div>
                        <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 500 }}>
                          {Math.round(spd)} km/h • {v.last_seen ? 'Live' : 'Offline'}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                        padding: '2px 7px', borderRadius: '999px',
                        background: statusBg, color: statusColor,
                        fontSize: '10px', fontWeight: 700, border: `1px solid ${statusColor}30`
                      }}>
                        <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: statusColor }} />
                        {statusLabel}
                      </span>
                      <ChevronRight size={12} color="#94A3B8" />
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
        )}
        {loading && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.7)', backdropFilter: 'blur(4px)', zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <Loader2 size={32} color="#0EA5E9" className="animate-spin" style={{ marginBottom: '16px' }} />
            <span style={{ fontSize: '15px', fontWeight: 600, color: '#1F2937' }}>Loading route history...</span>
          </div>
        )}

        <div style={{ position: 'absolute', inset: 0 }}>
          <RouteMap
            points={points}
            activePoint={activePoint}
            vehicle={vehicle}
            vehicleName={vehicle?.name || 'Vehicle'}
            playbackSpeed={playbackSpeed}
            isPlaying={isPlaying}
            onSetGeofence={handleOpenGeofenceModal}
            selectedStoppage={selectedStoppage}
            rightPanelWidth={isRightPanelOpen ? 570 : 0}
            vehicleLastKnownPosition={
              vehicle && vehicle.lat != null && vehicle.lng != null
                ? { lat: vehicle.lat, lng: vehicle.lng }
                : null
            }
          />
        </div>

        {/* Right Panel Toggle Button (Docked Edge Tab) */}
        <button
          onClick={() => setIsRightPanelOpen(!isRightPanelOpen)}
          style={{
            position: 'absolute', top: '16px', right: isRightPanelOpen ? '620px' : '0px', zIndex: 1001,
            width: '26px', height: '52px', borderRadius: '10px 0 0 10px',
            background: '#0F172A', border: '1px solid #1E293B', borderRight: 'none',
            boxShadow: '-3px 2px 12px rgba(15, 23, 42, 0.25)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            color: '#FFFFFF', transition: 'right 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
          }}
          title={isRightPanelOpen ? "Close panel" : "Open panel"}
        >
          {isRightPanelOpen ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>

        {/* Floating Gauges (Legacy UI Style: Unified white box at bottom left) */}
        {points.length > 0 && activePoint && (() => {
          const showFuelGauge = hasPhysicalFuelSensor(vehicle);
          const fuelMeters = showFuelGauge ? getRoutePointFuelMeters(vehicle, activePoint, points) : [];

          return (
            <div style={{ position: 'absolute', bottom: '16px', left: '16px', zIndex: 999, background: 'rgba(255, 255, 255, 0.9)', borderRadius: '10px', padding: '10px 14px', boxShadow: '0 4px 14px rgba(0,0,0,0.15)', display: 'flex', gap: '16px', border: '1px solid #D1D5DB', maxWidth: 'calc(100% - 32px)', overflowX: 'auto' }}>
              {/* Speed Gauge: 0-200 km/h, Green (0-60), Yellow (60-80), Red (80+) */}
              {renderSemiCircle(activePoint.speed || 0, 200, 'Speed', 'Km/h', [
                { max: 30, color: '#22c55e' },
                { max: 40, color: '#eab308' },
                { max: 100, color: '#ef4444' }
              ])}

              {/* Dynamic Fuel Gauge(s): 1 per tank or sensor (Tank 1/2/3 or Sensor 1/2/3) */}
              {fuelMeters.map((meter) => (
                <React.Fragment key={meter.key}>
                  {renderSemiCircle(meter.value, meter.max, meter.label, 'Ltrs', [
                    { max: 20, color: '#ef4444' },
                    { max: 45, color: '#eab308' },
                    { max: 100, color: '#22c55e' }
                  ])}
                </React.Fragment>
              ))}
            </div>
          );
        })()}
      </div>

      {/* ═══════════ RIGHT PANEL: CONTROLS & TABLE ═══════════ */}
      <div style={{
        position: 'absolute', right: 0, top: 0, zIndex: 1000,
        height: '80%',
        width: isRightPanelOpen ? '620px' : '0px',
        transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        background: '#FFFFFF',
        borderLeft: isRightPanelOpen ? '1px solid #D1D5DB' : 'none',
        borderBottom: isRightPanelOpen ? '1px solid #D1D5DB' : 'none',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: isRightPanelOpen ? '-2px 2px 10px rgba(0,0,0,0.1)' : 'none',
        overflow: 'hidden'
      }}>
        <div style={{ width: '620px', display: 'flex', flexDirection: 'column', height: '100%' }}>

          {/* Top Header Row */}
          <div style={{ padding: '8px 12px', borderBottom: '1px solid #D1D5DB', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#E5E7EB' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>Vehicle Group</span>
                <SearchableSelect
                  value={selectedGroupId}
                  onChange={(val) => setSelectedGroupId(val)}
                  options={allGroups.map(g => ({ value: g.id, label: g.name }))}
                  placeholder="All Groups"
                  searchPlaceholder="Search group..."
                  usePortal={true}
                  style={{ width: '175px' }}
                  triggerStyle={{ padding: '7px 12px', fontSize: '12.5px', borderRadius: '8px', minHeight: '36px' }}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>Vehicle Name</span>
                <SearchableSelect
                  value={id || ''}
                  onChange={(val) => { if (val) navigate(`/vehicles/${val}/history`); }}
                  options={
                    displayedVehicles.length === 0
                      ? [{ value: id || '', label: vehicle?.name || 'Select Vehicle' }]
                      : displayedVehicles.map(v => ({ value: v.id, label: v.name }))
                  }
                  placeholder="Select Vehicle"
                  searchPlaceholder="Search vehicle..."
                  usePortal={true}
                  style={{ width: '190px' }}
                  triggerStyle={{ padding: '7px 12px', fontSize: '12.5px', borderRadius: '8px', minHeight: '36px' }}
                />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto', whiteSpace: 'nowrap' }}>
              <span style={{ fontWeight: 600, color: '#374151', fontSize: '10px' }}>Total Dist</span>
              <span style={{ fontWeight: 700, color: '#111827', fontSize: '11px' }}>{Math.max(0, totalDist).toFixed(2)} Kms</span>
            </div>
          </div>

          {/* Date & Range Controls */}
          <div style={{ padding: '10px 12px', borderBottom: '1px solid #E2E8F0', background: '#FFFFFF' }}>
            <div style={{ display: 'flex', flexWrap: 'nowrap', gap: '4px', alignItems: 'center', marginBottom: '8px' }}>
              <CustomDatePicker showTime value={startDate} onChange={e => setStartDate(e.target.value)} style={{ flex: 1, minWidth: 0, padding: '4px 6px', border: '1px solid #E2E8F0', borderRadius: '6px', fontSize: '10.5px', color: '#0F172A', background: '#F8FAFC' }} />
              <CustomDatePicker showTime value={endDate} onChange={e => setEndDate(e.target.value)} style={{ flex: 1, minWidth: 0, padding: '4px 6px', border: '1px solid #E2E8F0', borderRadius: '6px', fontSize: '10.5px', color: '#0F172A', background: '#F8FAFC' }} />
              <button onClick={() => fetchRouteHistory()} disabled={loading} style={{ background: '#2563EB', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '6px', fontWeight: 700, fontSize: '10.5px', cursor: 'pointer', flexShrink: 0, boxShadow: '0 1px 3px rgba(37, 99, 235, 0.25)' }}>Plot</button>
              <button style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', padding: '5px', borderRadius: '6px', cursor: 'pointer', color: '#64748B', display: 'flex', flexShrink: 0 }}><Info size={12} /></button>
            </div>

            {/* Quick Range Chips */}
            <div style={{ display: 'flex', gap: '6px' }}>
              <button onClick={() => setQuickRange('6h')} style={{ flex: 1, padding: '5px 0', background: '#F1F5F9', color: '#334155', border: '1px solid #E2E8F0', borderRadius: '8px', fontSize: '10.5px', fontWeight: 600, cursor: 'pointer' }}>6 Hours</button>
              <button onClick={() => setQuickRange('12h')} style={{ flex: 1, padding: '5px 0', background: '#F1F5F9', color: '#334155', border: '1px solid #E2E8F0', borderRadius: '8px', fontSize: '10.5px', fontWeight: 600, cursor: 'pointer' }}>12 Hours</button>
              <button onClick={() => setQuickRange('today')} style={{ flex: 1, padding: '5px 0', background: '#F1F5F9', color: '#334155', border: '1px solid #E2E8F0', borderRadius: '8px', fontSize: '10.5px', fontWeight: 600, cursor: 'pointer' }}>Today</button>
              <button onClick={() => setQuickRange('yesterday')} style={{ flex: 1, padding: '5px 0', background: '#F1F5F9', color: '#334155', border: '1px solid #E2E8F0', borderRadius: '8px', fontSize: '10.5px', fontWeight: 600, cursor: 'pointer' }}>Yesterday</button>
            </div>
          </div>

          {/* Table Tabs */}
          <div style={{ display: 'flex', borderBottom: '1px solid #D1D5DB', background: '#FFFFFF' }}>
            {tabs.map(tab => (
              <button
                key={tab === 'Stoppage' && stoppagesList.length > 0 ? `Stoppage (${stoppagesList.length})` : tab}
                onClick={() => { setActiveTab(tab); setCurrentPage(1); }}
                style={{
                  padding: '8px 6px',
                  background: activeTab === tab ? '#FFFFFF' : 'transparent',
                  border: 'none',
                  borderBottom: activeTab === tab ? '2px solid #3B82F6' : '2px solid transparent',
                  borderRight: '1px solid #E5E7EB',
                  fontSize: '11.5px',
                  fontWeight: activeTab === tab ? 800 : 600,
                  color: '#000000',
                  cursor: 'pointer',
                  flex: 1
                }}
              >
                {tab === 'Stoppage' && stoppagesList.length > 0 ? `Stoppage (${stoppagesList.length})` : tab}
              </button>
            ))}
          </div>

          {/* Data Table / Stoppage Places Table */}
          {activeTab === 'Stoppage' ? (
            <div style={{ flex: 1, overflowY: 'auto', position: 'relative', background: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
              <div style={{ padding: '6px 12px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#1E293B' }}>Stoppage Places List</span>
                  <span style={{ fontSize: '10px', fontWeight: 600, background: '#FEE2E2', color: '#DC2626', padding: '1px 7px', borderRadius: '12px' }}>
                    {stoppagesList.length} stops detected
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleExportStoppagesCSV}
                  disabled={stoppagesList.length === 0}
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    color: '#0284C7',
                    background: '#F0F9FF',
                    border: '1px solid #BAE6FD',
                    borderRadius: '4px',
                    padding: '2px 8px',
                    cursor: stoppagesList.length === 0 ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <Download size={11} /> Export CSV
                </button>
              </div>

              <div style={{ flex: 1, overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '9px' }}>
                  <thead style={{ position: 'sticky', top: 0, background: '#F9FAFB', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', zIndex: 10 }}>
                    <tr>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '26px' }}>#</th>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '65px' }}>Stopped At</th>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '65px' }}>Started At</th>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '55px' }}>Duration</th>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '130px' }}>Location / Address</th>
                      <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', width: '50px' }}>Map</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stoppagesList.length === 0 ? (
                      <tr>
                        <td colSpan="6" style={{ padding: '40px', textAlign: 'center', color: '#9CA3AF' }}>
                          No stoppage places found for this date.
                        </td>
                      </tr>
                    ) : (
                      stoppagesList.map((stop) => {
                        const isSelected = activePoint && Math.abs(activePoint.lat - stop.lat) < 0.0001 && Math.abs(activePoint.lng - stop.lng) < 0.0001;
                        return (
                          <tr
                            key={stop.id}
                            onClick={() => {
                              if (stop.pointIndex !== undefined) {
                                setCurrentPointIndex(stop.pointIndex);
                              }
                              setSelectedStoppage({ ...stop, _t: Date.now() });
                            }}
                            style={{
                              background: isSelected ? 'rgba(224, 242, 254, 0.8)' : 'transparent',
                              borderBottom: '1px solid rgba(229,231,235,0.5)',
                              cursor: 'pointer'
                            }}
                          >
                            <td style={{ padding: '6px 4px', borderRight: '1px solid #E5E7EB', fontWeight: 700 }}>
                              <span style={{ background: '#EF4444', color: '#FFFFFF', padding: '2px 5px', borderRadius: '50%', fontSize: '8px' }}>
                                {stop.index}
                              </span>
                            </td>
                            <td style={{ padding: '6px 4px', borderRight: '1px solid #E5E7EB', color: '#111827' }}>
                              <div style={{ fontWeight: 600 }}>{new Date(stop.startTime).toLocaleTimeString('en-GB')}</div>
                              <div style={{ fontSize: '8.5px', color: '#6B7280' }}>{formatLocalDate(stop.startTime)}</div>
                            </td>
                            <td style={{ padding: '6px 4px', borderRight: '1px solid #E5E7EB', color: '#111827' }}>
                              <div style={{ fontWeight: 600 }}>{new Date(stop.endTime).toLocaleTimeString('en-GB')}</div>
                              <div style={{ fontSize: '8.5px', color: '#6B7280' }}>{formatLocalDate(stop.endTime)}</div>
                            </td>
                            <td style={{ padding: '6px 4px', borderRight: '1px solid #E5E7EB' }}>
                              <span style={{ background: '#FEE2E2', color: '#DC2626', padding: '2px 5px', borderRadius: '4px', fontWeight: 700, fontSize: '9px' }}>
                                {formatDurationText(stop.durationMs)}
                              </span>
                            </td>
                            <AddressCell lat={stop.lat} lng={stop.lng} />
                            <td style={{ padding: '6px 4px' }}>
                              <a
                                href={`https://www.google.com/maps?q=${stop.lat},${stop.lng}`}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                style={{ color: '#3B82F6', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}
                              >
                                <LinkIcon size={10} /> View
                              </a>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
          <div style={{ flex: 1, overflowY: 'auto', position: 'relative', background: '#FFFFFF' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '9px' }}>
              <thead style={{ position: 'sticky', top: 0, background: '#F9FAFB', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', zIndex: 10 }}>
                <tr>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '50px' }}>Date & Time</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>Max (kmph)</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB', width: '120px' }}>Address</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>Direction</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>G-Map</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>C-Dist (KMS)</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>Odo (KMS)</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB', borderRight: '1px solid #E5E7EB' }}>Fuel (ltrs)</th>
                  <th style={{ padding: '4px', color: '#374151', fontWeight: 600, borderBottom: '1px solid #D1D5DB' }}>Ignition Status</th>
                </tr>
              </thead>
              <tbody>
                {tableFilteredPoints.length === 0 ? (
                  <tr>
                    <td colSpan="9" style={{ padding: '40px', textAlign: 'center', color: '#9CA3AF' }}>No data available for this period.</td>
                  </tr>
                ) : (
                  currentRows.map((p, index) => {
                    // Find the true original index in the main filteredPoints array
                    // so clicking the row correctly highlights it on the Map/Playback
                    const originalIndex = filteredPoints.indexOf(p);
                    const prev = originalIndex > 0 ? filteredPoints[originalIndex - 1] : null;
                    const direction = getDirectionStr(p.direction !== undefined ? p.direction : p.course, prev?.lat, prev?.lng, p.lat, p.lng);
                    return (
                      <tr
                        key={originalIndex}
                        id={`row-time-${p.device_time}`}
                        onClick={() => {
                          stopWatchTimeRef.current = 0;
                          setCurrentPointIndex(originalIndex);
                        }}
                        style={{
                          background: originalIndex === currentPointIndex ? 'rgba(224, 242, 254, 0.8)' : (index % 2 === 0 ? 'transparent' : 'rgba(249, 250, 251, 0.4)'),
                          borderBottom: '1px solid rgba(229,231,235,0.5)',
                          cursor: 'pointer'
                        }}
                      >
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000', whiteSpace: 'normal', wordWrap: 'break-word', width: '50px' }}>
                          <div style={{ fontWeight: 600 }}>{new Date(p.device_time).toLocaleTimeString('en-GB')}</div>
                          <div style={{ fontSize: '9px' }}>{formatLocalDate(p.device_time)}</div>
                        </td>
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000' }}>{Math.round(p.speed || 0)}</td>
                        <AddressCell lat={p.lat} lng={p.lng} />
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000' }}>{direction}</td>
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB' }}>
                          <a href={`https://www.google.com/maps?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" style={{ color: '#3B82F6', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}><LinkIcon size={10} /> Link</a>
                        </td>
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000' }}>{p.cDist !== undefined ? p.cDist.toFixed(2) : '0.00'}</td>
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000' }}>
                          {(() => { const srv = p.odometer != null ? Number(p.odometer) : null; if (srv != null && !isNaN(srv)) return srv >= 100 ? srv.toFixed(1) : srv.toFixed(2); const base = parseFloat(vehicle?.metadata?.odometerReading) || (points[0]?.odometer ? Number(points[0].odometer) : 0); const val = base + (p.cDist || 0); return val >= 100 ? val.toFixed(1) : val.toFixed(2); })()}
                        </td>
                        <td style={{ padding: '4px', borderRight: '1px solid #E5E7EB', color: '#000000' }}>{p.fuel !== undefined && p.fuel !== null ? Number(p.fuel).toFixed(2) : '-'}</td>
                        <td style={{ padding: '4px' }}>
                          <span style={{ color: p.ignition ? '#10B981' : '#9CA3AF', fontWeight: 700 }}>{p.ignition ? 'ON' : 'OFF'}</span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          )}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div style={{ padding: '8px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'transparent', borderTop: '1px solid rgba(209,213,219,0.5)' }}>
              <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} style={{ padding: '4px 12px', fontSize: '11px', border: '1px solid #D1D5DB', background: '#fff', cursor: 'pointer', borderRadius: '4px', color: '#000000' }}>Prev</button>
              <span style={{ fontSize: '11px', color: '#000000', fontWeight: 600 }}>Page {currentPage} of {totalPages}</span>
              <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} style={{ padding: '4px 12px', fontSize: '11px', border: '1px solid #D1D5DB', background: '#fff', cursor: 'pointer', borderRadius: '4px', color: '#000000' }}>Next</button>
            </div>
          )}

          {/* Footer actions (Playback & Routes) */}
          <div style={{ padding: '12px 16px', borderTop: '1px solid rgba(209,213,219,0.5)', background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button onClick={() => setIsPlaying(!isPlaying)} style={{ background: '#F3F4F6', border: '1px solid #D1D5DB', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', color: '#000000' }}>
                  {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <button onClick={handleStop} style={{ background: '#F3F4F6', border: '1px solid #D1D5DB', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', color: '#000000' }}>
                  <Square size={16} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                {['Slow', 'Normal', 'Fast'].map(spd => (
                  <label key={spd} style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', color: '#000000', fontWeight: 600 }}>
                    <input type="radio" checked={playbackSpeed === spd} onChange={() => setPlaybackSpeed(spd)} style={{ margin: 0 }} />
                    {spd}
                  </label>
                ))}
              </div>
            </div>
            <button onClick={handleExportCSV} style={{ padding: '8px 24px', background: '#FFFFFF', border: '1px solid #D1D5DB', borderRadius: '4px', fontSize: '13px', fontWeight: 700, color: '#000000', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
              Routes <Download size={14} />
            </button>
          </div>

        </div>
      </div>

      {/* Geofence Editor Modal initialized at selected Stoppage location */}
      <VehicleGeofenceEditorModal
        isOpen={geofenceModalOpen}
        onClose={() => {
          setGeofenceModalOpen(false);
          setGeofenceTargetStop(null);
        }}
        vehicle={vehicle}
        geofenceToEdit={geofenceTargetStop ? {
          name: `${vehicle?.name || 'Vehicle'} - Stoppage (${formatLocalDate(geofenceTargetStop.startTime)})`,
          center_lat: geofenceTargetStop.lat,
          center_lng: geofenceTargetStop.lng,
          radius: 200,
          type: 'circle'
        } : null}
        onSave={handleSaveGeofence}
      />

      {/* Success Notification Banner */}
      {geofenceSuccessMsg && (
        <div style={{
          position: 'absolute',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 2000,
          background: '#10B981',
          color: '#FFFFFF',
          padding: '8px 18px',
          borderRadius: '8px',
          boxShadow: '0 4px 14px rgba(0,0,0,0.2)',
          fontWeight: 700,
          fontSize: '12px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <Check size={16} />
          {geofenceSuccessMsg}
        </div>
      )}

      <style dangerouslySetInnerHTML={{
        __html: `
        .animate-spin { animation: spin 1s linear infinite; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}} />
    </div>
  );
};

export default HistoryPage;
