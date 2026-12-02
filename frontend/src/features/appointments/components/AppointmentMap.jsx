import { useEffect, useMemo, useState } from "react";
import L from "leaflet";
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";

const GEOCODING_URL = import.meta.env.VITE_GEOCODING_URL;
const DEFAULT_CENTER = [20, 0];

function MapCenter({ location }) {
  const map = useMap();
  useEffect(() => {
    if (location) map.setView([location.latitude, location.longitude], Math.max(map.getZoom(), 14));
  }, [location?.latitude, location?.longitude, map]);
  return null;
}

function MapClick({ onSelect, readOnly }) {
  useMapEvents({
    click(event) {
      if (!readOnly) onSelect({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    },
  });
  return null;
}

export function LocationSearch({ onSelect }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function search(event) {
    event.preventDefault();
    if (!GEOCODING_URL) {
      setError("Address search is not configured. You can still select a point on the map or use your current location.");
      return;
    }
    if (query.trim().length < 3) {
      setError("Enter at least three characters.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const url = new URL(GEOCODING_URL);
      url.searchParams.set("q", query.trim());
      const response = await fetch(url);
      if (!response.ok) throw new Error("Address lookup failed.");
      const payload = await response.json();
      const matches = Array.isArray(payload) ? payload : payload.results;
      if (!Array.isArray(matches)) throw new Error("The geocoding service returned an unsupported response.");
      setResults(matches.slice(0, 5).map((item) => ({
        latitude: Number(item.lat ?? item.latitude),
        longitude: Number(item.lon ?? item.longitude),
        address: String(item.display_name ?? item.address ?? ""),
      })).filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude) && item.address));
      if (!matches.length) setError("No matching address was found.");
    } catch (lookupError) {
      setError(lookupError.message || "Address lookup failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={search}>
        <input
          aria-label="Search an address"
          className="input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search an address"
        />
        <button className="btn-outline shrink-0" type="submit" disabled={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>
      {error && <p role="status" className="text-sm text-muted">{error}</p>}
      {results.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-white">
          {results.map((result, index) => (
            <li key={`${result.latitude}-${result.longitude}-${index}`}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm hover:bg-paper"
                onClick={() => {
                  onSelect(result);
                  setResults([]);
                  setQuery(result.address);
                }}
              >
                {result.address}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AppointmentMap({ location, onLocationChange, address, onAddressChange, readOnly = false, coverageRadiusKm }) {
  const markerIcon = useMemo(() => L.divIcon({
    className: "wellora-map-marker",
    html: "<span></span>",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  }), []);
  const center = location ? [location.latitude, location.longitude] : DEFAULT_CENTER;
  const [geoError, setGeoError] = useState("");

  function locateMe() {
    setGeoError("");
    if (!navigator.geolocation) {
      setGeoError("Your browser does not support location access.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => onLocationChange({ latitude: coords.latitude, longitude: coords.longitude }),
      () => setGeoError("Location permission was denied or the current location could not be determined."),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  }

  function chooseLocation(result) {
    onLocationChange({ latitude: result.latitude, longitude: result.longitude });
    if (result.address) onAddressChange(result.address);
  }

  return (
    <div className="space-y-3">
      {!readOnly && (
        <>
          <LocationSearch onSelect={chooseLocation} />
          <label className="field-label">
            Service address
            <input
              className="input"
              maxLength={255}
              value={address}
              onChange={(event) => onAddressChange(event.target.value)}
              placeholder="Enter the address for the selected map point"
            />
          </label>
          <button type="button" className="btn-outline" onClick={locateMe}>
            Use my current location
          </button>
          {geoError && <p role="status" className="text-sm text-red-700">{geoError}</p>}
          <p className="text-xs text-muted">Click the map or drag the marker to refine the service location.</p>
        </>
      )}
      <div className="h-72 overflow-hidden rounded-xl border border-line">
        <MapContainer center={center} zoom={location ? 14 : 2} scrollWheelZoom={!readOnly} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapCenter location={location} />
          <MapClick onSelect={onLocationChange} readOnly={readOnly} />
          {location && coverageRadiusKm > 0 && (
            <Circle
              center={[location.latitude, location.longitude]}
              radius={coverageRadiusKm * 1000}
              pathOptions={{ color: "#2563eb", fillColor: "#3b82f6", fillOpacity: 0.12, weight: 2 }}
            />
          )}
          {location && (
            <Marker
              position={[location.latitude, location.longitude]}
              icon={markerIcon}
              draggable={!readOnly}
              eventHandlers={{
                dragend(event) {
                  const point = event.target.getLatLng();
                  onLocationChange({ latitude: point.lat, longitude: point.lng });
                },
              }}
            />
          )}
        </MapContainer>
      </div>
      {location && (
        <p className="text-xs text-muted">
          {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
          {address ? ` · ${address}` : ""}
        </p>
      )}
    </div>
  );
}
