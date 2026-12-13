import express from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium, type Browser } from 'playwright';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '5mb' }));

function getMapsApiKey(): string | null {
  const key =
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    '';
  const trimmed = key.trim();
  if (!trimmed || trimmed.startsWith('MY_')) return null;
  return trimmed;
}

// In-memory LRU cache for rendered receipt map PNG snapshots
const mapSnapshotCache = new Map<string, Buffer>();
const MAX_MAP_CACHE = 24;

let sharedBrowserPromise: Promise<Browser> | null = null;

async function getSnapshotBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    let executablePath: string | undefined;
    const preinstalledShell =
      '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
    if (fs.existsSync(preinstalledShell)) {
      executablePath = preinstalledShell;
    } else if (fs.existsSync('/ms-playwright')) {
      for (const entry of fs.readdirSync('/ms-playwright')) {
        if (entry.startsWith('chromium_headless_shell-')) {
          const candidate = path.join(
            '/ms-playwright',
            entry,
            'chrome-headless-shell-linux64',
            'chrome-headless-shell'
          );
          if (fs.existsSync(candidate)) {
            executablePath = candidate;
            break;
          }
        }
      }
    }

    sharedBrowserPromise = chromium
      .launch({
        headless: true,
        executablePath,
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-webgl',
        ],
      })
      .catch((err) => {
        sharedBrowserPromise = null;
        throw err;
      });
  }
  const browser = await sharedBrowserPromise;
  if (!browser.isConnected()) {
    sharedBrowserPromise = null;
    return getSnapshotBrowser();
  }
  return browser;
}

app.use(
  '/vendor/maplibre-gl',
  express.static(path.join(__dirname, 'node_modules/maplibre-gl/dist'))
);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.get('/api/maps/config', (_req, res) => {
  const browserKey =
    (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim() ||
    getMapsApiKey() ||
    null;
  res.json({
    configured: Boolean(browserKey),
    browserKey,
  });
});

// Places API (New) Autocomplete proxy
app.post('/api/maps/autocomplete', async (req, res) => {
  const { input, locationBias } = req.body as {
    input?: string;
    locationBias?: { lat: number; lng: number; radiusMeters?: number };
  };
  const trimmed = String(input || '').trim();
  if (trimmed.length < 2) {
    return res.json({ suggestions: [] });
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'API_KEY_MISSING',
    });
  }

  try {
    const body: Record<string, unknown> = {
      input: trimmed,
      includedRegionCodes: ['in'],
      languageCode: 'en',
    };
    if (
      locationBias &&
      Number.isFinite(locationBias.lat) &&
      Number.isFinite(locationBias.lng)
    ) {
      body.locationBias = {
        circle: {
          center: {
            latitude: locationBias.lat,
            longitude: locationBias.lng,
          },
          radius: locationBias.radiusMeters || 25000,
        },
      };
    }

    const upstream = await fetch(
      'https://places.googleapis.com/v1/places:autocomplete',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
        },
        body: JSON.stringify(body),
      }
    );

    if (upstream.status === 429) {
      return res.status(429).json({
        error: 'Google Maps Places Autocomplete quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }

    const data = (await upstream.json()) as {
      suggestions?: Array<{
        placePrediction?: {
          placeId?: string;
          text?: { text?: string };
          structuredFormat?: {
            mainText?: { text?: string };
            secondaryText?: { text?: string };
          };
        };
      }>;
      error?: { message?: string; status?: string };
    };

    if (!upstream.ok || data.error) {
      return res.status(upstream.status >= 400 ? upstream.status : 502).json({
        error: data.error?.message || 'Places Autocomplete failed.',
        code: data.error?.status || 'AUTOCOMPLETE_ERROR',
      });
    }

    const suggestions = (data.suggestions || [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.placeId && p?.text?.text))
      .map((p) => ({
        placeId: p.placeId!,
        text: p.text!.text!,
        mainText: p.structuredFormat?.mainText?.text || p.text!.text!,
        secondaryText: p.structuredFormat?.secondaryText?.text || '',
      }));

    return res.json({ suggestions });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Autocomplete request failed.',
    });
  }
});

// Places API (New) Place Details proxy
app.get('/api/maps/place-details', async (req, res) => {
  const placeId = String(req.query.placeId || '').trim();
  if (!placeId) {
    return res.status(400).json({ error: 'placeId query parameter is required.' });
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'API_KEY_MISSING',
    });
  }

  try {
    const upstream = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      {
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'id,displayName,formattedAddress,location',
        },
      }
    );

    if (upstream.status === 429) {
      return res.status(429).json({
        error: 'Google Maps Places API quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }

    const data = (await upstream.json()) as {
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      location?: { latitude: number; longitude: number };
      error?: { message?: string; status?: string };
    };

    if (!upstream.ok || data.error || !data.location) {
      return res.status(upstream.status >= 400 ? upstream.status : 404).json({
        error: data.error?.message || 'Selected place details could not be retrieved.',
        code: data.error?.status || 'PLACE_DETAILS_ERROR',
      });
    }

    const displayName = data.displayName?.text?.trim();
    const formatted = data.formattedAddress?.trim() || '';
    const address =
      displayName && formatted && !formatted.toLowerCase().startsWith(displayName.toLowerCase())
        ? `${displayName}, ${formatted}`
        : formatted || displayName || `${data.location.latitude}, ${data.location.longitude}`;

    return res.json({
      placeId: data.id || placeId,
      name: displayName || formatted,
      address,
      lat: data.location.latitude,
      lng: data.location.longitude,
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Place details lookup failed.',
    });
  }
});

// Nearby Places Search (Places API New)
async function queryNearbyPlaces(
  apiKey: string,
  lat: number,
  lng: number,
  radiusMeters: number,
  maxResultCount: number
) {
  const upstream = await fetch(
    'https://places.googleapis.com/v1/places:searchNearby',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'places.id,places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName',
      },
      body: JSON.stringify({
        maxResultCount,
        rankPreference: 'DISTANCE',
        locationRestriction: {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: radiusMeters,
          },
        },
      }),
    }
  );
  return upstream;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

app.get('/api/maps/nearby', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radius = Math.min(20000, Math.max(250, Number(req.query.radius || 1500)));

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Valid numeric lat and lng are required.' });
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'API_KEY_MISSING',
    });
  }

  try {
    let upstream = await queryNearbyPlaces(apiKey, lat, lng, radius, 8);
    if (upstream.status === 429) {
      return res.status(429).json({
        error: 'Google Maps Places API quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }
    if (!upstream.ok) {
      const errText = await upstream.text();
      return res.status(upstream.status).json({
        error: `Nearby search failed (${upstream.status}): ${errText.slice(0, 180)}`,
      });
    }

    let data = (await upstream.json()) as {
      places?: Array<{
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude: number; longitude: number };
        primaryTypeDisplayName?: { text?: string };
      }>;
    };

    // If tight radius had 0 POIs (e.g. highway/rural), expand radius to 5km
    if ((!data.places || data.places.length === 0) && radius < 5000) {
      upstream = await queryNearbyPlaces(apiKey, lat, lng, 5000, 8);
      if (upstream.ok) {
        data = (await upstream.json()) as typeof data;
      }
    }

    const places = (data.places || [])
      .filter((p) => p.location && (p.formattedAddress || p.displayName?.text))
      .map((p) => {
        const pLat = p.location!.latitude;
        const pLng = p.location!.longitude;
        const name = p.displayName?.text?.trim() || p.formattedAddress!.trim();
        const formatted = p.formattedAddress?.trim() || name;
        const fullAddress =
          name && formatted && !formatted.toLowerCase().startsWith(name.toLowerCase())
            ? `${name}, ${formatted}`
            : formatted;
        return {
          placeId: p.id,
          name,
          address: fullAddress,
          category: p.primaryTypeDisplayName?.text || '',
          lat: pLat,
          lng: pLng,
          distanceMeters: haversineMeters(lat, lng, pLat, pLng),
        };
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters);

    return res.json({ places });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Nearby places lookup failed.',
    });
  }
});

app.get('/api/maps/geocode', async (req, res) => {
  const address = String(req.query.address || '').trim();
  if (!address) {
    return res.status(400).json({ error: 'Address parameter is required.' });
  }
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error:
        'Google Maps API key is not configured on the server. Set GOOGLE_MAPS_API_KEY or VITE_GOOGLE_MAPS_API_KEY.',
      code: 'API_KEY_MISSING',
    });
  }

  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('address', address);
    url.searchParams.set('key', apiKey);

    const upstream = await fetch(url.toString());
    const data = (await upstream.json()) as {
      status: string;
      error_message?: string;
      results?: Array<{
        formatted_address: string;
        place_id: string;
        geometry: {
          location: { lat: number; lng: number };
          location_type: string;
        };
      }>;
    };

    if (data.status === 'OVER_QUERY_LIMIT' || upstream.status === 429) {
      return res.status(429).json({
        error: data.error_message || 'Google Maps Geocoding quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }
    if (data.status === 'REQUEST_DENIED') {
      // Fallback to Places API (New) Text Search (supported on AI Studio demo keys)
      const placesResp = await fetch(
        'https://places.googleapis.com/v1/places:searchText',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask':
              'places.id,places.displayName,places.formattedAddress,places.location',
          },
          body: JSON.stringify({ textQuery: address, pageSize: 1 }),
        }
      );
      if (placesResp.status === 429) {
        return res.status(429).json({
          error: 'Google Maps Places API quota exceeded.',
          code: 'QUOTA_EXCEEDED',
        });
      }
      if (placesResp.ok) {
        const pData = (await placesResp.json()) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            location?: { latitude: number; longitude: number };
          }>;
        };
        const match = pData.places?.[0];
        if (match?.location && (match.formattedAddress || match.displayName?.text)) {
          const disp = match.displayName?.text?.trim();
          const fmt = match.formattedAddress?.trim() || '';
          const full =
            disp && fmt && !fmt.toLowerCase().startsWith(disp.toLowerCase())
              ? `${disp}, ${fmt}`
              : fmt || disp!;
          return res.json({
            address: full,
            lat: match.location.latitude,
            lng: match.location.longitude,
            placeId: match.id,
            locationType: 'PLACES_NEW_TEXT_SEARCH',
            isApproximate: false,
          });
        }
        return res.status(404).json({
          error: `No geographic match found for "${address}".`,
          code: 'ZERO_RESULTS',
        });
      }
      return res.status(403).json({
        error:
          data.error_message ||
          'Google Maps Geocoding API request denied. Verify Geocoding API or Places API (New) is enabled.',
        code: 'REQUEST_DENIED',
      });
    }
    if (data.status === 'ZERO_RESULTS' || !data.results?.length) {
      return res.status(404).json({
        error: `No geographic match found for "${address}".`,
        code: 'ZERO_RESULTS',
      });
    }
    if (data.status !== 'OK') {
      return res.status(502).json({
        error: data.error_message || `Geocoding failed with status ${data.status}.`,
        code: data.status,
      });
    }

    const top = data.results[0];
    const locType = top.geometry.location_type || 'APPROXIMATE';
    const isApproximate = locType === 'APPROXIMATE' || locType === 'GEOMETRIC_CENTER';

    return res.json({
      address: top.formatted_address,
      lat: top.geometry.location.lat,
      lng: top.geometry.location.lng,
      placeId: top.place_id,
      locationType: locType,
      isApproximate,
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Geocoding request failed.',
    });
  }
});

app.get('/api/maps/reverse-geocode', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Valid numeric lat and lng are required.' });
  }
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'API_KEY_MISSING',
    });
  }

  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${lat},${lng}`);
    url.searchParams.set('key', apiKey);

    const upstream = await fetch(url.toString());
    const data = (await upstream.json()) as {
      status: string;
      error_message?: string;
      results?: Array<{
        formatted_address: string;
        place_id: string;
        geometry: {
          location: { lat: number; lng: number };
          location_type: string;
        };
      }>;
    };

    if (data.status === 'OVER_QUERY_LIMIT' || upstream.status === 429) {
      return res.status(429).json({
        error: data.error_message || 'Google Maps Reverse Geocoding quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }
    if (data.status === 'REQUEST_DENIED') {
      // Fallback to Places API (New) Nearby Search (disclosed as approximate)
      let nearbyResp = await queryNearbyPlaces(apiKey, lat, lng, 600.0, 5);
      if (nearbyResp.status === 429) {
        return res.status(429).json({
          error: 'Google Maps Places API quota exceeded.',
          code: 'QUOTA_EXCEEDED',
        });
      }
      if (nearbyResp.ok) {
        let nData = (await nearbyResp.json()) as {
          places?: Array<{
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
          }>;
        };
        if (!nData.places?.length) {
          nearbyResp = await queryNearbyPlaces(apiKey, lat, lng, 3000.0, 5);
          if (nearbyResp.ok) {
            nData = (await nearbyResp.json()) as typeof nData;
          }
        }
        const nearest = nData.places?.[0];
        if (nearest && (nearest.formattedAddress || nearest.displayName?.text)) {
          const disp = nearest.displayName?.text?.trim();
          const fmt = nearest.formattedAddress?.trim() || '';
          const full =
            disp && fmt && !fmt.toLowerCase().startsWith(disp.toLowerCase())
              ? `${disp}, ${fmt}`
              : fmt || disp!;
          return res.json({
            address: full,
            lat,
            lng,
            placeId: nearest.id,
            locationType: 'PLACES_NEW_NEARBY_APPROXIMATE',
            isApproximate: true,
          });
        }
        return res.status(404).json({
          error: 'No street address found near the selected coordinates.',
          code: 'ZERO_RESULTS',
        });
      }
      return res.status(403).json({
        error: data.error_message || 'Geocoding API request denied.',
        code: 'REQUEST_DENIED',
      });
    }
    if (data.status === 'ZERO_RESULTS' || !data.results?.length) {
      return res.status(404).json({
        error: 'No street address found at the selected coordinates.',
        code: 'ZERO_RESULTS',
      });
    }
    if (data.status !== 'OK') {
      return res.status(502).json({
        error: data.error_message || `Reverse geocoding failed (${data.status}).`,
        code: data.status,
      });
    }

    const top = data.results[0];
    const locType = top.geometry.location_type || 'APPROXIMATE';
    const isApproximate = locType === 'APPROXIMATE' || locType === 'GEOMETRIC_CENTER';

    return res.json({
      address: top.formatted_address,
      lat,
      lng,
      placeId: top.place_id,
      locationType: locType,
      isApproximate,
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Reverse geocoding request failed.',
    });
  }
});

interface RoutesApiResponse {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    polyline?: { encodedPolyline?: string };
    viewport?: {
      low?: { latitude: number; longitude: number };
      high?: { latitude: number; longitude: number };
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

async function callComputeRoutes(
  apiKey: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  travelMode: 'DRIVE' | 'TWO_WHEELER'
): Promise<{ status: number; payload: RoutesApiResponse }> {
  const upstream = await fetch(
    'https://routes.googleapis.com/directions/v2:computeRoutes',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.viewport',
      },
      body: JSON.stringify({
        origin: {
          location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
        },
        destination: {
          location: {
            latLng: { latitude: destination.lat, longitude: destination.lng },
          },
        },
        travelMode,
        routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: false,
      }),
    }
  );
  const payload = (await upstream.json()) as RoutesApiResponse;
  return { status: upstream.status, payload };
}

app.post('/api/maps/compute-route', async (req, res) => {
  const { origin, destination, travelMode } = req.body as {
    origin?: { lat: number; lng: number };
    destination?: { lat: number; lng: number };
    travelMode?: 'DRIVE' | 'TWO_WHEELER';
  };

  if (
    !origin ||
    !destination ||
    !Number.isFinite(origin.lat) ||
    !Number.isFinite(origin.lng) ||
    !Number.isFinite(destination.lat) ||
    !Number.isFinite(destination.lng)
  ) {
    return res
      .status(400)
      .json({ error: 'Valid origin and destination coordinates are required.' });
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'API_KEY_MISSING',
    });
  }

  const requestedMode: 'DRIVE' | 'TWO_WHEELER' =
    travelMode === 'TWO_WHEELER' ? 'TWO_WHEELER' : 'DRIVE';

  try {
    let usedMode: 'DRIVE' | 'TWO_WHEELER' = requestedMode;
    let fallbackApplied = false;
    let fallbackReason: string | undefined;

    let result = await callComputeRoutes(apiKey, origin, destination, requestedMode);

    if (
      requestedMode === 'TWO_WHEELER' &&
      (result.status === 400 || !result.payload.routes?.length)
    ) {
      const fallbackResult = await callComputeRoutes(
        apiKey,
        origin,
        destination,
        'DRIVE'
      );
      if (fallbackResult.status === 200 && fallbackResult.payload.routes?.length) {
        result = fallbackResult;
        usedMode = 'DRIVE';
        fallbackApplied = true;
        fallbackReason =
          'Two-wheeler routing is unsupported for this corridor by Google Routes API; calculated using Driving mode instead.';
      }
    }

    if (result.status === 429 || result.payload.error?.status === 'RESOURCE_EXHAUSTED') {
      return res.status(429).json({
        error: result.payload.error?.message || 'Routes API quota exceeded.',
        code: 'QUOTA_EXCEEDED',
      });
    }

    if (result.status >= 400 || result.payload.error) {
      return res.status(result.status >= 400 ? result.status : 502).json({
        error:
          result.payload.error?.message ||
          'Google Routes API failed to compute a route.',
        code: result.payload.error?.status || 'ROUTES_ERROR',
      });
    }

    const route = result.payload.routes?.[0];
    if (!route || !route.polyline?.encodedPolyline) {
      return res.status(404).json({
        error: 'No drivable road route found between these two coordinates.',
        code: 'NO_ROUTE_FOUND',
      });
    }

    const distanceMeters = route.distanceMeters || 0;
    const durationSeconds = parseInt(
      String(route.duration || '0s').replace('s', ''),
      10
    );

    return res.json({
      encodedPolyline: route.polyline.encodedPolyline,
      distanceMeters,
      distanceKm: Number((distanceMeters / 1000).toFixed(2)),
      durationSeconds,
      durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
      travelModeRequested: requestedMode,
      travelModeUsed: usedMode,
      fallbackApplied,
      fallbackReason,
      viewport:
        route.viewport?.low && route.viewport?.high
          ? {
              southwest: {
                lat: route.viewport.low.latitude,
                lng: route.viewport.low.longitude,
              },
              northeast: {
                lat: route.viewport.high.latitude,
                lng: route.viewport.high.longitude,
              },
            }
          : undefined,
      computedAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Route calculation failed.',
    });
  }
});

// Internal HTML view rendered by headless Chromium for clean reference-styled receipt route map (no Google branding)
app.get('/internal/map-render', (req, res) => {
  const pickupLat = Number(req.query.pickupLat);
  const pickupLng = Number(req.query.pickupLng);
  const dropLat = Number(req.query.dropLat);
  const dropLng = Number(req.query.dropLng);
  const encodedPolyline = String(req.query.encodedPolyline || '');
  const width = Math.min(640, Math.max(200, Number(req.query.width || 350)));
  const height = Math.min(640, Math.max(200, Number(req.query.height || 358)));

  if (
    !Number.isFinite(pickupLat) ||
    !Number.isFinite(pickupLng) ||
    !Number.isFinite(dropLat) ||
    !Number.isFinite(dropLng)
  ) {
    return res.status(400).send('Invalid coordinates');
  }

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="/vendor/maplibre-gl/maplibre-gl.css" />
  <style>
    html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #EDF1F6; }
    #map { width: ${width}px; height: ${height}px; }
    .maplibregl-ctrl-attrib, .maplibregl-ctrl-logo { display: none !important; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script type="module">
    window.__MAP_READY__ = false;
    window.__MAP_ERROR__ = null;
    window.addEventListener('error', (ev) => {
      if (!window.__MAP_READY__ && !window.__MAP_ERROR__) {
        window.__MAP_ERROR__ = ev.message || 'Unhandled map script error';
      }
    });
    window.addEventListener('unhandledrejection', (ev) => {
      if (!window.__MAP_READY__ && !window.__MAP_ERROR__) {
        window.__MAP_ERROR__ =
          (ev.reason && ev.reason.message) || String(ev.reason || 'Unhandled rejection');
      }
    });

    import * as maplibregl from '/vendor/maplibre-gl/maplibre-gl.mjs';

    function decodePoly(encoded) {
      const pts = [];
      let index = 0;
      const len = encoded.length;
      let lat = 0;
      let lng = 0;
      while (index < len) {
        let b, shift = 0, result = 0;
        do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        lat += (result & 1) ? ~(result >> 1) : (result >> 1);
        shift = 0; result = 0;
        do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        lng += (result & 1) ? ~(result >> 1) : (result >> 1);
        pts.push([lng / 1e5, lat / 1e5]);
      }
      return pts;
    }

    const pickupCoord = [${pickupLng}, ${pickupLat}];
    const dropCoord = [${dropLng}, ${dropLat}];
    const enc = ${JSON.stringify(encodedPolyline)};
    const routeCoords = enc ? decodePoly(enc) : [];

    const bounds = new maplibregl.LngLatBounds(pickupCoord, pickupCoord);
    bounds.extend(dropCoord);
    for (const c of routeCoords) {
      bounds.extend(c);
    }

    const referenceStyle = {
      version: 8,
      name: 'ReceiptMinimalist',
      sources: {
        openmaptiles: {
          type: 'vector',
          url: 'https://tiles.openfreemap.org/planet',
        },
      },
      sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#EDF1F6' },
        },
        {
          id: 'park',
          type: 'fill',
          source: 'openmaptiles',
          'source-layer': 'park',
          paint: {
            'fill-color': '#C8E6CB',
            'fill-opacity': 0.9,
          },
        },
        {
          id: 'water',
          type: 'fill',
          source: 'openmaptiles',
          'source-layer': 'water',
          paint: { 'fill-color': '#C2DCF9' },
        },
        {
          id: 'waterway',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'waterway',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#C2DCF9',
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 13, 3, 16, 6],
          },
        },
        {
          id: 'highway_minor',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 11,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'class'], ['minor', 'service'], true, false],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 11, 0.8, 14, 2.2, 17, 6],
          },
        },
        {
          id: 'highway_secondary_casing',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 10,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'class'], ['secondary', 'tertiary'], true, false],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#DFE7F2',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 10, 1.8, 13, 3.8, 16, 9],
          },
        },
        {
          id: 'highway_secondary_inner',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 10,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'class'], ['secondary', 'tertiary'], true, false],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 10, 1.2, 13, 2.6, 16, 7.5],
          },
        },
        {
          id: 'highway_primary_trunk_casing',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 7,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#B4C6DF',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 8, 1.8, 12, 4.4, 15, 9],
          },
        },
        {
          id: 'highway_primary_trunk_inner',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 7,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#C7D6EC',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 8, 1.1, 12, 3.0, 15, 7.0],
          },
        },
        {
          id: 'highway_motorway_casing',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 6,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['==', ['get', 'class'], 'motorway'],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#A8BDDA',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 6, 1.5, 12, 5.4, 15, 11],
          },
        },
        {
          id: 'highway_motorway_inner',
          type: 'line',
          source: 'openmaptiles',
          'source-layer': 'transportation',
          minzoom: 6,
          filter: [
            'all',
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['==', ['get', 'class'], 'motorway'],
          ],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#BDCEE7',
            'line-width': ['interpolate', ['exponential', 1.35], ['zoom'], 6, 0.9, 12, 3.8, 15, 8.5],
          },
        },
        {
          id: 'highway-shield-non-us',
          type: 'symbol',
          source: 'openmaptiles',
          'source-layer': 'transportation_name',
          minzoom: 10,
          filter: [
            'all',
            ['has', 'ref'],
            ['<=', ['get', 'ref_length'], 6],
            ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
            ['match', ['get', 'network'], ['us-highway', 'us-interstate', 'us-state'], false, true],
          ],
          layout: {
            'icon-image': ['concat', 'road_', ['get', 'ref_length']],
            'icon-rotation-alignment': 'viewport',
            'icon-size': 1,
            'symbol-placement': ['step', ['zoom'], 'point', 11, 'line'],
            'symbol-spacing': 320,
            'text-field': ['to-string', ['get', 'ref']],
            'text-font': ['Noto Sans Regular'],
            'text-rotation-alignment': 'viewport',
            'text-size': 10,
          },
          paint: {
            'text-color': '#2B2F36',
          },
        },
        {
          id: 'label_town',
          type: 'symbol',
          source: 'openmaptiles',
          'source-layer': 'place',
          minzoom: 8,
          filter: ['==', ['get', 'class'], 'town'],
          layout: {
            'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
            'text-font': ['Noto Sans Regular'],
            'text-max-width': 8,
            'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 12, 13.5],
          },
          paint: {
            'text-color': '#4B5058',
            'text-halo-color': '#FFFFFF',
            'text-halo-width': 1.5,
          },
        },
        {
          id: 'label_city',
          type: 'symbol',
          source: 'openmaptiles',
          'source-layer': 'place',
          minzoom: 5,
          filter: ['match', ['get', 'class'], ['city'], true, false],
          layout: {
            'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
            'text-font': ['Noto Sans Bold'],
            'text-max-width': 8,
            'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 11, 15, 13, 17],
          },
          paint: {
            'text-color': '#3F434A',
            'text-halo-color': '#FFFFFF',
            'text-halo-width': 1.8,
          },
        },
      ],
    };

    try {
      const map = new maplibregl.Map({
        container: 'map',
        style: referenceStyle,
        attributionControl: false,
        interactive: false,
        preserveDrawingBuffer: true,
        fadeDuration: 0,
      });

      map.on('error', (e) => {
        if (!window.__MAP_READY__ && e && e.error && !String(e.error.message || '').includes('ajax')) {
          window.__MAP_ERROR__ = e.error.message || 'Map render error';
        }
      });

      map.on('load', () => {
        map.fitBounds(bounds, { padding: 44, duration: 0, maxZoom: 15.5 });

        if (routeCoords.length > 1) {
          map.addSource('receipt-route', {
            type: 'geojson',
            data: {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: routeCoords,
              },
            },
          });
          map.addLayer({
            id: 'receipt-route-line',
            type: 'line',
            source: 'receipt-route',
            layout: {
              'line-cap': 'round',
              'line-join': 'round',
            },
            paint: {
              'line-color': '#000000',
              'line-width': 3.4,
            },
          });
        }

        const pickupEl = document.createElement('div');
        pickupEl.style.width = '13px';
        pickupEl.style.height = '13px';
        pickupEl.style.borderRadius = '9999px';
        pickupEl.style.background = '#FFFFFF';
        pickupEl.style.border = '3.5px solid #000000';
        pickupEl.style.boxSizing = 'border-box';
        pickupEl.style.boxShadow = '0 1px 2px rgba(0,0,0,0.28)';
        new maplibregl.Marker({ element: pickupEl, anchor: 'center' })
          .setLngLat(pickupCoord)
          .addTo(map);

        const dropEl = document.createElement('div');
        dropEl.style.width = '13px';
        dropEl.style.height = '13px';
        dropEl.style.background = '#FFFFFF';
        dropEl.style.border = '3.5px solid #000000';
        dropEl.style.boxSizing = 'border-box';
        dropEl.style.boxShadow = '0 1px 2px rgba(0,0,0,0.28)';
        new maplibregl.Marker({ element: dropEl, anchor: 'center' })
          .setLngLat(dropCoord)
          .addTo(map);

        map.once('idle', () => {
          setTimeout(() => {
            window.__MAP_READY__ = true;
          }, 250);
        });
      });
    } catch (err) {
      window.__MAP_ERROR__ = err && err.message ? err.message : String(err);
    }
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html);
});

async function renderReferenceMapSnapshot(
  port: number,
  params: {
    pickupLat: number;
    pickupLng: number;
    dropLat: number;
    dropLng: number;
    encodedPolyline: string;
    width: number;
    height: number;
    scale: number;
  }
): Promise<Buffer> {
  const browser = await getSnapshotBrowser();
  const context = await browser.newContext({
    viewport: { width: params.width, height: params.height },
    deviceScaleFactor: params.scale,
  });

  try {
    const page = await context.newPage();
    let pageErrorMessage: string | null = null;
    page.on('pageerror', (err) => {
      if (!pageErrorMessage) {
        pageErrorMessage = err.message || String(err);
      }
    });

    const q = new URLSearchParams({
      pickupLat: String(params.pickupLat),
      pickupLng: String(params.pickupLng),
      dropLat: String(params.dropLat),
      dropLng: String(params.dropLng),
      encodedPolyline: params.encodedPolyline,
      width: String(params.width),
      height: String(params.height),
    });

    await page.goto(`http://127.0.0.1:${port}/internal/map-render?${q.toString()}`, {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    });

    if (pageErrorMessage) {
      throw new Error(pageErrorMessage);
    }

    await page.waitForFunction(
      () =>
        Boolean(
          (window as unknown as { __MAP_READY__?: boolean; __MAP_ERROR__?: string })
            .__MAP_READY__ ||
            (window as unknown as { __MAP_ERROR__?: string }).__MAP_ERROR__
        ),
      undefined,
      { timeout: 20000 }
    );

    const errMsg =
      pageErrorMessage ||
      (await page.evaluate(
        () => (window as unknown as { __MAP_ERROR__?: string }).__MAP_ERROR__ || null
      ));
    if (errMsg) {
      throw new Error(errMsg);
    }

    const buf = await page.screenshot({ type: 'png' });
    return Buffer.from(buf);
  } finally {
    await context.close();
  }
}

app.get('/api/maps/static-map', async (req, res) => {
  const pickupLat = Number(req.query.pickupLat);
  const pickupLng = Number(req.query.pickupLng);
  const dropLat = Number(req.query.dropLat);
  const dropLng = Number(req.query.dropLng);
  const encodedPolyline = String(req.query.encodedPolyline || '').trim();
  const width = Math.min(640, Math.max(200, Number(req.query.width || 350)));
  const height = Math.min(640, Math.max(200, Number(req.query.height || 358)));
  const scale = Number(req.query.scale) === 1 ? 1 : 2;

  if (
    !Number.isFinite(pickupLat) ||
    !Number.isFinite(pickupLng) ||
    !Number.isFinite(dropLat) ||
    !Number.isFinite(dropLng)
  ) {
    return res
      .status(400)
      .json({ error: 'Valid pickup and drop coordinates are required for map rendering.' });
  }

  const cacheKey = `refmap-v1|${pickupLat.toFixed(6)},${pickupLng.toFixed(6)}|${dropLat.toFixed(6)},${dropLng.toFixed(6)}|${encodedPolyline}|${width}x${height}x${scale}`;
  const cached = mapSnapshotCache.get(cacheKey);
  if (cached) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(cached);
  }

  try {
    const port = Number(process.env.PORT || 3000);
    const pngBuf = await renderReferenceMapSnapshot(port, {
      pickupLat,
      pickupLng,
      dropLat,
      dropLng,
      encodedPolyline,
      width,
      height,
      scale,
    });

    if (mapSnapshotCache.size >= MAX_MAP_CACHE) {
      const firstKey = mapSnapshotCache.keys().next().value;
      if (firstKey) mapSnapshotCache.delete(firstKey);
    }
    mapSnapshotCache.set(cacheKey, pngBuf);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(pngBuf);
  } catch (err) {
    return res.status(502).json({
      error:
        err instanceof Error
          ? `Route map snapshot failed: ${err.message}`
          : 'Route map snapshot failed.',
    });
  }
});

async function startServer() {
  const isProd =
    (process.env.NODE_ENV === 'production' ||
      process.env.npm_lifecycle_event === 'start') &&
    fs.existsSync(path.join(__dirname, 'dist'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Transit & Parcel Receipt Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
