import axiosInstance from '../api/axios';

// In-memory + localStorage cache to prevent spamming
const LS_CACHE_KEY = 'ft_geocode_cache_v1';
const addressCache = new Map();
const pendingRequests = new Map();

// Hydrate cache from localStorage once
try {
  const raw = localStorage.getItem(LS_CACHE_KEY);
  if (raw) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([k, v]) => addressCache.set(k, v));
    }
  }
} catch (_) {}

const persistCache = () => {
  try {
    const entries = Array.from(addressCache.entries()).slice(-500);
    localStorage.setItem(LS_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (_) {}
};

// Sequential queue (1.1s spacing) to respect Nominatim rate limits
let geocodeQueue = Promise.resolve();
const enqueueGeocode = (fn) => {
  const run = geocodeQueue.then(async () => {
    const res = await fn();
    await new Promise((r) => setTimeout(r, 1100));
    return res;
  });
  geocodeQueue = run.catch(() => {});
  return run;
};

export const getAddressFromCoordinates = async (lat, lng, forceRefresh = false) => {
  if (!lat || !lng) return 'Unknown Location';

  // Aggressive caching: 3 decimal places is ~110m resolution
  const cacheKey = `${parseFloat(lat).toFixed(3)},${parseFloat(lng).toFixed(3)}`;

  if (!forceRefresh && addressCache.has(cacheKey)) {
    const cached = addressCache.get(cacheKey);
    // If cached value was just an old bare pincode (e.g. "631052, IND"), re-fetch rich address
    if (cached && cached !== 'Location unavailable' && !/^\d{5,6}(,\s*[A-Z]{2,3})?$/i.test(String(cached).trim())) {
      return cached;
    }
  }

  if (!forceRefresh && pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey);
  }

  const promise = enqueueGeocode(async () => {
    try {
      const response = await axiosInstance.get(`/api/geocode/reverse?lat=${lat}&lng=${lng}`);
      if (response.status === 200) {
        const data = response.data;
        let address = 'Location unavailable';

        if (data && data.success && data.label) {
          address = data.label;
        }

        if (address !== 'Location unavailable') {
          addressCache.set(cacheKey, address);
          persistCache();
        }
        return address;
      }
      return 'Location unavailable';
    } catch (error) {
      console.error('Geocoding error:', error);
      return 'Location unavailable';
    } finally {
      pendingRequests.delete(cacheKey);
    }
  });

  pendingRequests.set(cacheKey, promise);
  return promise;
};

/**
 * Parses latitude/longitude from Google Maps URLs or plain "lat, lng" text.
 */
export const parseCoordinatesInput = (str) => {
  if (!str || typeof str !== 'string') return null;
  const trimmed = str.trim();
  const gmapsMatch = trimmed.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (gmapsMatch) {
    const lat = parseFloat(gmapsMatch[1]);
    const lng = parseFloat(gmapsMatch[2]);
    if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }

  const match = trimmed.match(/(-?\d{1,3}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)/);
  if (match) {
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  return null;
};

/**
 * Resolves place text, Google Maps URLs, or coordinate strings to candidate locations.
 */
export const searchPlacesOrCoordinates = async (query) => {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];

  const parsedCoords = parseCoordinatesInput(trimmed);
  if (parsedCoords) {
    return [{
      is_coordinates: true,
      lat: String(parsedCoords.lat),
      lon: String(parsedCoords.lng),
      display_name: `Coordinates (${parsedCoords.lat.toFixed(6)}, ${parsedCoords.lng.toFixed(6)})`
    }];
  }

  if (trimmed.length <= 2) return [];
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(trimmed)}&limit=5&countrycodes=in`
    );
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('Location search failed:', err?.message || err);
    return [];
  }
};

