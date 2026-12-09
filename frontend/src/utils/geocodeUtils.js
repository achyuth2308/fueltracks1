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

// Small worker pool (2 workers, 700 ms spacing each) instead of one 1.1 s sequential queue.
// Newest requests run first (the rows the user is looking at NOW) and requests whose row has
// already been unmounted (paged away / scrolled) are skipped, so old pages never block new ones.
const MAX_WORKERS = 2;
const SPACING_MS = 700;
const stack = [];
const SKIPPED = Symbol('skipped');
let activeWorkers = 0;
const pump = () => {
  while (activeWorkers < MAX_WORKERS && stack.length > 0) {
    const job = stack.pop();
    if (job.shouldSkip && job.shouldSkip()) { job.resolve(SKIPPED); continue; }
    activeWorkers += 1;
    Promise.resolve()
      .then(job.fn)
      .then(job.resolve, job.reject)
      .finally(() => setTimeout(() => { activeWorkers -= 1; pump(); }, SPACING_MS));
  }
};
const enqueueGeocode = (fn, shouldSkip) => new Promise((resolve, reject) => {
  stack.push({ fn, shouldSkip, resolve, reject });
  pump();
});

export const getAddressFromCoordinates = async (lat, lng, forceRefresh = false, shouldSkip = null) => {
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
  }, shouldSkip).then((res) => {
    if (res !== SKIPPED) return res;
    // The cell that queued this was unmounted. Drop the shared entry; any other live cell asking
    // for the same place re-queues its own request, an unmounted one simply gets a placeholder.
    pendingRequests.delete(cacheKey);
    if (shouldSkip && shouldSkip()) return 'Location unavailable';
    return getAddressFromCoordinates(lat, lng, forceRefresh, shouldSkip);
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

