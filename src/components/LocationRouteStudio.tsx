import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  MapMouseEvent,
  useApiIsLoaded,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Compass,
  Crosshair,
  MapPin,
  Navigation,
  RefreshCw,
  Route as RouteIcon,
  Search,
} from 'lucide-react';
import { LocationPoint, RouteCalculationResult } from '../types/receipt';
import { decodePolyline } from '../utils/polyline';

interface UnifiedSuggestion {
  key: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  jsSuggestion?: google.maps.places.AutocompleteSuggestion;
  placeId?: string;
}

interface NearbyPlaceOption {
  placeId?: string;
  name: string;
  address: string;
  category?: string;
  lat: number;
  lng: number;
  distanceMeters: number;
}

interface AutocompleteFieldProps {
  id: string;
  label: string;
  value: LocationPoint;
  fallbackBiasCenter: { lat: number; lng: number } | null;
  onChange: (next: LocationPoint) => void;
  onError: (msg: string | null) => void;
  activePinMode: boolean;
  onTogglePinMode: () => void;
  markerBadge: string;
}

const AddressInputWithPlaces: React.FC<AutocompleteFieldProps> = ({
  id,
  label,
  value,
  fallbackBiasCenter,
  onChange,
  onError,
  activePinMode,
  onTogglePinMode,
  markerBadge,
}) => {
  const placesLib = useMapsLibrary('places');
  const [query, setQuery] = useState(value.address);
  const [suggestions, setSuggestions] = useState<UnifiedSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlaceOption[]>([]);
  const [showNearby, setShowNearby] = useState(false);
  const [nearbyHeader, setNearbyHeader] = useState<string>('Nearby Google Places');

  const [busy, setBusy] = useState(false);
  const [showCoords, setShowCoords] = useState(false);
  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const userTypingRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value.address);
  }, [value.address]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false);
        setShowNearby(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Live Autocomplete: fires ONLY when user is typing >= 2 chars
  useEffect(() => {
    if (!userTypingRef.current) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        // 1. Try browser Places JS library first
        if (placesLib) {
          const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
          if (!sessionTokenRef.current) {
            sessionTokenRef.current = new AutocompleteSessionToken();
          }
          const res =
            await AutocompleteSuggestion.fetchAutocompleteSuggestions({
              input: trimmed,
              sessionToken: sessionTokenRef.current,
              includedRegionCodes: ['in'],
            });
          if (cancelled) return;
          const mapped: UnifiedSuggestion[] = (res.suggestions || [])
            .filter((s) => Boolean(s.placePrediction?.text?.text))
            .map((s, idx) => {
              const p = s.placePrediction!;
              return {
                key: `js-${p.placeId || idx}`,
                mainText: p.mainText?.text || p.text.text,
                secondaryText: p.secondaryText?.text || '',
                fullText: p.text.text,
                jsSuggestion: s,
                placeId: p.placeId,
              };
            });
          if (mapped.length > 0) {
            setSuggestions(mapped);
            setShowSuggestions(true);
            setShowNearby(false);
            return;
          }
        }

        // 2. Reliable server-side Places API (New) Autocomplete fallback
        const resp = await fetch('/api/maps/autocomplete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: trimmed,
            locationBias: fallbackBiasCenter
              ? { lat: fallbackBiasCenter.lat, lng: fallbackBiasCenter.lng }
              : undefined,
          }),
        });
        if (cancelled) return;
        if (resp.status === 429) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          return;
        }
        if (resp.ok) {
          const data = (await resp.json()) as {
            suggestions?: Array<{
              placeId: string;
              text: string;
              mainText: string;
              secondaryText: string;
            }>;
          };
          const mapped: UnifiedSuggestion[] = (data.suggestions || []).map(
            (s) => ({
              key: `srv-${s.placeId}`,
              mainText: s.mainText,
              secondaryText: s.secondaryText,
              fullText: s.text,
              placeId: s.placeId,
            })
          );
          setSuggestions(mapped);
          setShowSuggestions(mapped.length > 0);
          if (mapped.length > 0) setShowNearby(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, query, fallbackBiasCenter]);

  const handleSelectSuggestion = useCallback(
    async (item: UnifiedSuggestion) => {
      userTypingRef.current = false;
      setBusy(true);
      onError(null);
      try {
        if (item.jsSuggestion?.placePrediction) {
          const place = item.jsSuggestion.placePrediction.toPlace();
          await place.fetchFields({
            fields: ['formattedAddress', 'location', 'id', 'displayName'],
          });
          const loc = place.location;
          if (loc) {
            const disp = place.displayName?.trim();
            const fmt = place.formattedAddress?.trim() || '';
            const formatted =
              disp && fmt && !fmt.toLowerCase().startsWith(disp.toLowerCase())
                ? `${disp}, ${fmt}`
                : fmt || disp || item.fullText;
            setQuery(formatted);
            setShowSuggestions(false);
            setSuggestions([]);
            sessionTokenRef.current = null;
            onChange({
              address: formatted,
              lat: loc.lat(),
              lng: loc.lng(),
              precision: 'confirmed',
              placeId: place.id || item.placeId,
            });
            return;
          }
        }

        if (item.placeId) {
          const resp = await fetch(
            `/api/maps/place-details?placeId=${encodeURIComponent(item.placeId)}`
          );
          const data = await resp.json();
          if (!resp.ok) {
            if (resp.status === 429 || data.code === 'QUOTA_EXCEEDED') {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            }
            onError(data.error || 'Failed to retrieve place details.');
            return;
          }
          setQuery(data.address);
          setShowSuggestions(false);
          setSuggestions([]);
          sessionTokenRef.current = null;
          onChange({
            address: data.address,
            lat: data.lat,
            lng: data.lng,
            precision: 'confirmed',
            placeId: data.placeId,
          });
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Place lookup failed: ${err.message}`
            : 'Failed to retrieve place details.'
        );
      } finally {
        setBusy(false);
      }
    },
    [onChange, onError]
  );

  const handleSelectNearbyPlace = useCallback(
    (place: NearbyPlaceOption) => {
      userTypingRef.current = false;
      onError(null);
      setQuery(place.address);
      setShowNearby(false);
      setShowSuggestions(false);
      onChange({
        address: place.address,
        lat: place.lat,
        lng: place.lng,
        precision: 'confirmed',
        placeId: place.placeId,
      });
    },
    [onChange, onError]
  );

  const handleGeocodeSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      onError(`Enter a ${label.toLowerCase()} address before searching.`);
      return;
    }
    userTypingRef.current = false;
    setBusy(true);
    onError(null);
    setShowSuggestions(false);
    setShowNearby(false);
    try {
      const resp = await fetch(
        `/api/maps/geocode?address=${encodeURIComponent(trimmed)}`
      );
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 429 || data.code === 'QUOTA_EXCEEDED') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onError(data.error || 'Address search failed.');
        return;
      }
      setQuery(data.address);
      onChange({
        address: data.address,
        lat: data.lat,
        lng: data.lng,
        precision: data.isApproximate ? 'approximate' : 'confirmed',
        placeId: data.placeId,
      });
    } catch (err) {
      onError(
        err instanceof Error
          ? `Address search network error: ${err.message}`
          : 'Address search failed.'
      );
    } finally {
      setBusy(false);
    }
  }, [label, onChange, onError, query]);

  const fetchNearbyAtCoords = useCallback(
    async (lat: number, lng: number, headerText: string) => {
      const resp = await fetch(`/api/maps/nearby?lat=${lat}&lng=${lng}&radius=1500`);
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 429 || data.code === 'QUOTA_EXCEEDED') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        throw new Error(data.error || 'Nearby places search failed.');
      }
      const list = (data.places || []) as NearbyPlaceOption[];
      setNearbyPlaces(list);
      setNearbyHeader(headerText);
      setShowNearby(list.length > 0);
      setShowSuggestions(false);
      return list;
    },
    []
  );

  const handleCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      onError('Browser geolocation is not supported in this environment.');
      return;
    }
    userTypingRef.current = false;
    setBusy(true);
    onError(null);
    setShowSuggestions(false);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        try {
          const [revResp, nearbyList] = await Promise.all([
            fetch(`/api/maps/reverse-geocode?lat=${lat}&lng=${lng}`),
            fetchNearbyAtCoords(
              lat,
              lng,
              'Nearby locations around your GPS position — click any to select'
            ).catch(() => [] as NearbyPlaceOption[]),
          ]);

          const revData = await revResp.json();
          if (revResp.ok && revData.address) {
            setQuery(revData.address);
            onChange({
              address: revData.address,
              lat,
              lng,
              precision: revData.isApproximate ? 'approximate' : 'current_location',
              placeId: revData.placeId,
            });
          } else if (nearbyList.length > 0) {
            const first = nearbyList[0];
            setQuery(first.address);
            onChange({
              address: first.address,
              lat: first.lat,
              lng: first.lng,
              precision: 'current_location',
              placeId: first.placeId,
            });
          } else {
            onError(
              revData.error ||
                'Detected GPS coordinates, but reverse geocoding returned no nearby address.'
            );
            onChange({
              address: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
              lat,
              lng,
              precision: 'current_location',
            });
          }
        } catch (err) {
          onError(
            err instanceof Error
              ? `Current location lookup failed: ${err.message}`
              : 'Current location lookup failed.'
          );
        } finally {
          setBusy(false);
        }
      },
      (geoErr) => {
        setBusy(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          onError(
            'Location permission was denied. Allow browser location access, search an address, or click "Nearby" around a map pin.'
          );
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          onError(
            'Current GPS position is unavailable. Search for an address, pin on the map, or click "Nearby".'
          );
        } else {
          onError(`Geolocation failed: ${geoErr.message}`);
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, [fetchNearbyAtCoords, onChange, onError]);

  const handleOpenNearbyPicker = useCallback(async () => {
    if (showNearby) {
      setShowNearby(false);
      return;
    }
    userTypingRef.current = false;
    onError(null);
    setShowSuggestions(false);

    const targetLat = value.lat ?? fallbackBiasCenter?.lat ?? null;
    const targetLng = value.lng ?? fallbackBiasCenter?.lng ?? null;

    if (targetLat !== null && targetLng !== null) {
      setBusy(true);
      try {
        const list = await fetchNearbyAtCoords(
          targetLat,
          targetLng,
          value.lat !== null
            ? `Nearby locations around ${label.toLowerCase()} pin`
            : 'Nearby locations around active map area'
        );
        if (list.length === 0) {
          onError('No named Google Places found nearby. Try searching or pinning another point.');
        }
      } catch (err) {
        onError(
          err instanceof Error ? err.message : 'Failed to load nearby places.'
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    // No coordinates yet -> request current location & list nearby places
    handleCurrentLocation();
  }, [
    fallbackBiasCenter?.lat,
    fallbackBiasCenter?.lng,
    fetchNearbyAtCoords,
    handleCurrentLocation,
    label,
    onError,
    showNearby,
    value.lat,
    value.lng,
  ]);

  return (
    <div ref={containerRef} className="space-y-1.5 relative">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"
        >
          <span className="inline-flex items-center justify-center w-4 h-4 text-[10px] font-bold bg-slate-900 text-white rounded-sm">
            {markerBadge}
          </span>
          {label}
        </label>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          {value.lat !== null && value.lng !== null && (
            <span className="font-mono tabular-nums">
              {value.precision === 'approximate'
                ? 'Approximate'
                : value.precision === 'manual'
                  ? 'Manual entry'
                  : value.precision === 'current_location'
                    ? 'Current GPS'
                    : 'Confirmed'}
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowCoords((s) => !s)}
            className="text-slate-600 hover:text-slate-900 underline whitespace-nowrap"
          >
            {showCoords ? 'Hide Lat/Lng' : 'Edit Lat/Lng'}
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-1.5 min-w-0">
        <div className="relative flex-1 min-w-0">
          <input
            id={id}
            type="text"
            value={query}
            onChange={(e) => {
              const nextText = e.target.value;
              userTypingRef.current = true;
              setQuery(nextText);
              setShowNearby(false);
              onChange({
                ...value,
                address: nextText,
                precision: value.lat !== null ? 'manual' : value.precision,
              });
            }}
            onFocus={() => {
              if (suggestions.length > 0 && !showNearby) {
                setShowSuggestions(true);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleGeocodeSearch();
              } else if (e.key === 'Escape') {
                setShowSuggestions(false);
                setShowNearby(false);
              }
            }}
            placeholder={`Search or type full ${label.toLowerCase()} address`}
            className="w-full min-w-0 px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900 text-slate-900"
            autoComplete="off"
          />

          {showSuggestions && suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label={`${label} suggestions`}
              className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-md shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100"
            >
              {suggestions.map((s) => (
                <li key={s.key}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => void handleSelectSuggestion(s)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-800 hover:bg-slate-100 flex items-start gap-2"
                  >
                    <MapPin className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {s.mainText}
                      </div>
                      {s.secondaryText && (
                        <div className="text-[11px] text-slate-500 truncate">
                          {s.secondaryText}
                        </div>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {showNearby && nearbyPlaces.length > 0 && (
            <div
              role="listbox"
              aria-label={`Nearby ${label} locations`}
              className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-md shadow-lg max-h-64 overflow-y-auto"
            >
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                <span>{nearbyHeader}</span>
                <button
                  type="button"
                  onClick={() => setShowNearby(false)}
                  className="text-slate-500 hover:text-slate-900 underline font-normal"
                >
                  Close
                </button>
              </div>
              <ul className="divide-y divide-slate-100">
                {nearbyPlaces.map((p, idx) => (
                  <li key={`${p.placeId || idx}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => handleSelectNearbyPlace(p)}
                      className="w-full text-left px-3 py-2 text-xs text-slate-800 hover:bg-slate-100 flex items-start justify-between gap-2"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <Compass className="w-3.5 h-3.5 text-slate-600 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {p.name}
                          </div>
                          <div className="text-[11px] text-slate-500 line-clamp-2">
                            {p.address}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0 pt-0.5">
                        {p.distanceMeters < 1000
                          ? `${p.distanceMeters} m`
                          : `${(p.distanceMeters / 1000).toFixed(1)} km`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleGeocodeSearch()}
            disabled={busy}
            title="Search & geocode full address"
            aria-label={`Search ${label}`}
            className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Find</span>
          </button>

          <button
            type="button"
            onClick={handleCurrentLocation}
            disabled={busy}
            title="Detect current GPS location and list nearby places"
            aria-label={`Use current location for ${label}`}
            className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Near Me</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenNearbyPicker()}
            disabled={busy}
            title="Browse and select nearby Google Places"
            aria-label={`Select nearby places for ${label}`}
            className={`px-2.5 py-2 border rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50 ${
              showNearby
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Nearby</span>
          </button>

          <button
            type="button"
            onClick={onTogglePinMode}
            title={`Click map to set ${label}`}
            aria-label={`Pin ${label} on map`}
            aria-pressed={activePinMode}
            className={`px-2.5 py-2 border rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              activePinMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Pin</span>
          </button>
        </div>
      </div>

      {showCoords && (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">
              Latitude
            </label>
            <input
              type="number"
              step="any"
              value={value.lat ?? ''}
              onChange={(e) => {
                const n = Number(e.target.value);
                onChange({
                  ...value,
                  lat: e.target.value === '' || !Number.isFinite(n) ? null : n,
                  precision: 'manual',
                });
              }}
              placeholder="e.g. 28.6139"
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">
              Longitude
            </label>
            <input
              type="number"
              step="any"
              value={value.lng ?? ''}
              onChange={(e) => {
                const n = Number(e.target.value);
                onChange({
                  ...value,
                  lng: e.target.value === '' || !Number.isFinite(n) ? null : n,
                  precision: 'manual',
                });
              }}
              placeholder="e.g. 77.2090"
              className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md"
            />
          </div>
        </div>
      )}

      {value.lat !== null && value.lng !== null && (
        <p className="text-[11px] font-mono tabular-nums text-slate-500">
          {value.lat.toFixed(6)}, {value.lng.toFixed(6)}
        </p>
      )}
    </div>
  );
};

interface RouteOverlayProps {
  route: RouteCalculationResult | null;
  pickup: LocationPoint;
  drop: LocationPoint;
}

const InteractiveRouteOverlay: React.FC<RouteOverlayProps> = ({
  route,
  pickup,
  drop,
}) => {
  const map = useMap();
  const polylineRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map) return;
    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    if (route && route.path.length > 0) {
      const poly = new google.maps.Polyline({
        path: route.path,
        geodesic: true,
        strokeColor: '#000000',
        strokeOpacity: 1,
        strokeWeight: 4,
        map,
      });
      polylineRef.current = poly;

      const bounds = new google.maps.LatLngBounds();
      for (const pt of route.path) bounds.extend(pt);
      if (pickup.lat !== null && pickup.lng !== null) {
        bounds.extend({ lat: pickup.lat, lng: pickup.lng });
      }
      if (drop.lat !== null && drop.lng !== null) {
        bounds.extend({ lat: drop.lat, lng: drop.lng });
      }
      map.fitBounds(bounds, 36);
    } else if (
      pickup.lat !== null &&
      pickup.lng !== null &&
      drop.lat !== null &&
      drop.lng !== null
    ) {
      const bounds = new google.maps.LatLngBounds();
      bounds.extend({ lat: pickup.lat, lng: pickup.lng });
      bounds.extend({ lat: drop.lat, lng: drop.lng });
      map.fitBounds(bounds, 48);
    } else if (pickup.lat !== null && pickup.lng !== null) {
      map.panTo({ lat: pickup.lat, lng: pickup.lng });
      map.setZoom(14);
    } else if (drop.lat !== null && drop.lng !== null) {
      map.panTo({ lat: drop.lat, lng: drop.lng });
      map.setZoom(14);
    }

    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, route, pickup.lat, pickup.lng, drop.lat, drop.lng]);

  return null;
};

interface LocationRouteStudioProps {
  pickup: LocationPoint;
  drop: LocationPoint;
  travelMode: 'DRIVE' | 'TWO_WHEELER';
  route: RouteCalculationResult | null;
  mapsConfigured: boolean;
  onPickupChange: (next: LocationPoint) => void;
  onDropChange: (next: LocationPoint) => void;
  onRouteCalculated: (route: RouteCalculationResult | null) => void;
  onApplyRouteMetrics: (route: RouteCalculationResult) => void;
}

export const LocationRouteStudio: React.FC<LocationRouteStudioProps> = ({
  pickup,
  drop,
  travelMode,
  route,
  mapsConfigured,
  onPickupChange,
  onDropChange,
  onRouteCalculated,
  onApplyRouteMetrics,
}) => {
  const apiIsLoaded = useApiIsLoaded();
  const loadingStatus = useApiLoadingStatus();
  const [pinMode, setPinMode] = useState<'pickup' | 'drop' | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [calculating, setCalculating] = useState(false);

  const reverseGeocodeCoords = useCallback(
    async (
      lat: number,
      lng: number,
      target: 'pickup' | 'drop',
      preserveExistingAddress = false
    ) => {
      setLocationError(null);
      try {
        const resp = await fetch(
          `/api/maps/reverse-geocode?lat=${lat}&lng=${lng}`
        );
        const data = await resp.json();
        if (!resp.ok) {
          if (resp.status === 429 || data.code === 'QUOTA_EXCEEDED') {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setLocationError(
            data.error ||
              'Reverse geocoding failed for dragged marker position.'
          );
          const fallbackPoint: LocationPoint = {
            address:
              preserveExistingAddress && target === 'pickup' && pickup.address
                ? pickup.address
                : preserveExistingAddress && target === 'drop' && drop.address
                  ? drop.address
                  : `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
            lat,
            lng,
            precision: 'approximate',
          };
          if (target === 'pickup') onPickupChange(fallbackPoint);
          else onDropChange(fallbackPoint);
          return;
        }

        const nextPoint: LocationPoint = {
          address: data.address,
          lat,
          lng,
          precision: data.isApproximate ? 'approximate' : 'confirmed',
          placeId: data.placeId,
        };
        if (target === 'pickup') onPickupChange(nextPoint);
        else onDropChange(nextPoint);
      } catch (err) {
        setLocationError(
          err instanceof Error
            ? `Reverse geocoding failed: ${err.message}`
            : 'Reverse geocoding failed.'
        );
      }
    },
    [drop.address, onDropChange, onPickupChange, pickup.address]
  );

  const handleMapClick = useCallback(
    (ev: MapMouseEvent) => {
      if (!pinMode || !ev.detail.latLng) return;
      const { lat, lng } = ev.detail.latLng;
      const target = pinMode;
      setPinMode(null);
      void reverseGeocodeCoords(lat, lng, target);
    },
    [pinMode, reverseGeocodeCoords]
  );

  const handleMarkerDragEnd = useCallback(
    (target: 'pickup' | 'drop', ev: google.maps.MapMouseEvent) => {
      if (!ev.latLng) return;
      const lat = ev.latLng.lat();
      const lng = ev.latLng.lng();
      void reverseGeocodeCoords(lat, lng, target);
    },
    [reverseGeocodeCoords]
  );

  const handleCalculateRoute = useCallback(async () => {
    if (
      pickup.lat === null ||
      pickup.lng === null ||
      drop.lat === null ||
      drop.lng === null
    ) {
      setRouteError(
        'Select or geocode both Pickup and Drop locations before calculating a route.'
      );
      return;
    }

    setCalculating(true);
    setRouteError(null);
    try {
      const resp = await fetch('/api/maps/compute-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: { lat: pickup.lat, lng: pickup.lng },
          destination: { lat: drop.lat, lng: drop.lng },
          travelMode,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 429 || data.code === 'QUOTA_EXCEEDED') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setRouteError(data.error || 'Failed to compute route.');
        onRouteCalculated(null);
        return;
      }

      const decodedPath = decodePolyline(data.encodedPolyline);
      const calculated: RouteCalculationResult = {
        ...data,
        path: decodedPath,
      };
      onRouteCalculated(calculated);
    } catch (err) {
      setRouteError(
        err instanceof Error
          ? `Route calculation network error: ${err.message}`
          : 'Failed to compute route.'
      );
      onRouteCalculated(null);
    } finally {
      setCalculating(false);
    }
  }, [drop.lat, drop.lng, onRouteCalculated, pickup.lat, pickup.lng, travelMode]);

  const mapCenter =
    pickup.lat !== null && pickup.lng !== null
      ? { lat: pickup.lat, lng: pickup.lng }
      : drop.lat !== null && drop.lng !== null
        ? { lat: drop.lat, lng: drop.lng }
        : { lat: 28.6139, lng: 77.209 };

  const mapsFailed =
    !mapsConfigured ||
    loadingStatus === APILoadingStatus.FAILED ||
    loadingStatus === APILoadingStatus.AUTH_FAILURE;

  return (
    <div className="space-y-3">
      <AddressInputWithPlaces
        id="pickup-address-input"
        label="Pickup Location"
        value={pickup}
        fallbackBiasCenter={
          drop.lat !== null && drop.lng !== null
            ? { lat: drop.lat, lng: drop.lng }
            : mapCenter
        }
        onChange={onPickupChange}
        onError={setLocationError}
        activePinMode={pinMode === 'pickup'}
        onTogglePinMode={() =>
          setPinMode((prev) => (prev === 'pickup' ? null : 'pickup'))
        }
        markerBadge="P"
      />

      <AddressInputWithPlaces
        id="drop-address-input"
        label="Drop Location"
        value={drop}
        fallbackBiasCenter={
          pickup.lat !== null && pickup.lng !== null
            ? { lat: pickup.lat, lng: pickup.lng }
            : mapCenter
        }
        onChange={onDropChange}
        onError={setLocationError}
        activePinMode={pinMode === 'drop'}
        onTogglePinMode={() =>
          setPinMode((prev) => (prev === 'drop' ? null : 'drop'))
        }
        markerBadge="D"
      />

      {locationError && (
        <div
          role="alert"
          className="flex items-start gap-2 p-2.5 text-xs text-red-900 bg-red-50 border border-red-200 rounded-md"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{locationError}</span>
        </div>
      )}

      {pinMode && (
        <div className="px-3 py-2 text-xs text-slate-900 bg-amber-50 border border-amber-200 rounded-md flex items-center justify-between">
          <span>
            Click anywhere on the interactive Google Map below to place the{' '}
            <strong>{pinMode === 'pickup' ? 'Pickup' : 'Drop'}</strong> marker.
          </span>
          <button
            type="button"
            onClick={() => setPinMode(null)}
            className="text-xs font-medium underline ml-2"
          >
            Cancel
          </button>
        </div>
      )}

      <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-100">
        {mapsFailed ? (
          <div className="h-[260px] flex flex-col items-center justify-center p-4 text-center space-y-2 bg-slate-50">
            <AlertCircle className="w-6 h-6 text-amber-600" />
            <p className="text-xs font-semibold text-slate-800">
              Interactive Google Map could not be loaded
            </p>
            <p className="text-xs text-slate-600 max-w-sm">
              Verify `VITE_GOOGLE_MAPS_API_KEY` is configured and Maps JavaScript
              API is enabled. You can still geocode addresses via Find or enter
              coordinates manually.
            </p>
          </div>
        ) : !apiIsLoaded ? (
          <div className="h-[260px] flex items-center justify-center text-xs text-slate-500">
            Loading Google Maps interactive canvas...
          </div>
        ) : (
          <div className="h-[260px] w-full relative overflow-hidden">
            <GoogleMap
              defaultCenter={mapCenter}
              defaultZoom={11}
              mapId="DEMO_MAP_ID"
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={false}
              mapTypeControl={false}
              onClick={handleMapClick}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              <InteractiveRouteOverlay
                route={route}
                pickup={pickup}
                drop={drop}
              />

              {pickup.lat !== null && pickup.lng !== null && (
                <AdvancedMarker
                  position={{ lat: pickup.lat, lng: pickup.lng }}
                  draggable={true}
                  onDragEnd={(ev) => handleMarkerDragEnd('pickup', ev)}
                  title="Pickup Location (drag to adjust)"
                >
                  <div className="flex items-center justify-center w-6 h-6 rounded-full bg-white border-[5px] border-black shadow-md cursor-grab" />
                </AdvancedMarker>
              )}

              {drop.lat !== null && drop.lng !== null && (
                <AdvancedMarker
                  position={{ lat: drop.lat, lng: drop.lng }}
                  draggable={true}
                  onDragEnd={(ev) => handleMarkerDragEnd('drop', ev)}
                  title="Drop Location (drag to adjust)"
                >
                  <div className="flex items-center justify-center w-6 h-6 bg-white border-[5px] border-black shadow-md cursor-grab" />
                </AdvancedMarker>
              )}
            </GoogleMap>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void handleCalculateRoute()}
          disabled={
            calculating ||
            pickup.lat === null ||
            pickup.lng === null ||
            drop.lat === null ||
            drop.lng === null
          }
          className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-medium rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          {calculating ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RouteIcon className="w-3.5 h-3.5" />
          )}
          <span>
            {calculating
              ? 'Calculating Road Route...'
              : `Calculate Route (${travelMode === 'TWO_WHEELER' ? 'Two-Wheeler' : 'Driving'})`}
          </span>
        </button>

        <span className="text-[11px] text-slate-500">
          Drag P/D markers on the map to adjust exact coordinates
        </span>
      </div>

      {routeError && (
        <div
          role="alert"
          className="flex items-start gap-2 p-2.5 text-xs text-red-900 bg-red-50 border border-red-200 rounded-md"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p>{routeError}</p>
            <button
              type="button"
              onClick={() => void handleCalculateRoute()}
              className="mt-1 font-medium underline"
            >
              Retry route calculation
            </button>
          </div>
        </div>
      )}

      {route && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-slate-700" />
              <span>Calculated Suggested Route</span>
            </div>
            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
              Mode: {route.travelModeUsed}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-700 font-mono tabular-nums">
            <span>
              Est. Distance: <strong>{route.distanceKm.toFixed(2)} km</strong>
            </span>
            <span>
              Est. Duration: <strong>{route.durationMinutes} min</strong>
            </span>
          </div>

          {route.fallbackApplied && route.fallbackReason && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
              Disclosure: {route.fallbackReason}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200">
            <span className="text-[11px] text-slate-500">
              Suggested estimate only — not historical GPS tracking
            </span>
            <button
              type="button"
              onClick={() => onApplyRouteMetrics(route)}
              className="text-xs font-medium text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              Apply Estimate to Trip
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
