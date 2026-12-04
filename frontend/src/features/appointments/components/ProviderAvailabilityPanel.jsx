import { useEffect, useState } from "react";
import { useAuth } from "@/features/auth/hooks/AuthContext";
import { useToast } from "@/shared/components/Toast";
import { getErrorMessage } from "@/shared/lib/api";
import { AppointmentMap } from "./AppointmentMap";
import { appointmentService } from "../services/appointmentService";

const days = [
  [1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"],
  [5, "Friday"], [6, "Saturday"], [7, "Sunday"],
];
const timezone = import.meta.env.VITE_APP_TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
const emptySchedule = () => days.map(([dayOfWeek]) => ({
  dayOfWeek,
  enabled: false,
  startTime: "09:00",
  endTime: "17:00",
  serviceMode: "home",
}));

function getLocationErrorMessage(error) {
  if (error?.code === 1) return "Location permission is blocked. Allow location access in your browser and try again.";
  if (error?.code === 2) return "Your current location could not be determined. Check your device location settings and try again.";
  if (error?.code === 3) return "The location request timed out. Try sharing your location again.";
  return getErrorMessage(error);
}

export function ProviderAvailabilityPanel() {
  const { user, setUser } = useAuth();
  const { notify } = useToast();
  const [available, setAvailable] = useState(Boolean(user?.accepting));
  const [schedule, setSchedule] = useState(emptySchedule);
  const [providerLocation, setProviderLocation] = useState(null);
  const [locationFresh, setLocationFresh] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);

  useEffect(() => {
    let active = true;
    appointmentService.availability()
      .then((entries) => {
        if (!active) return;
        const next = emptySchedule();
        for (const entry of entries) {
          const row = next.find((item) => item.dayOfWeek === Number(entry.dayOfWeek));
          if (row) {
            row.enabled = entry.isActive;
            row.startTime = String(entry.startTime).slice(0, 5);
            row.endTime = String(entry.endTime).slice(0, 5);
            row.serviceMode = String(entry.serviceMode).toLowerCase();
          }
        }
        setSchedule(next);
      })
      .catch((error) => notify(getErrorMessage(error), "error"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [notify]);

  useEffect(() => {
    let active = true;
    appointmentService.getProviderLocation()
      .then((location) => {
        if (active && location?.latitude != null && location?.longitude != null) setProviderLocation(location);
      })
      .catch((error) => {
        if (active) notify(getErrorMessage(error), "error");
      });
    function handleLocationUpdate(event) {
      setProviderLocation(event.detail);
    }
    window.addEventListener("wellora:provider-location-updated", handleLocationUpdate);
    return () => {
      active = false;
      window.removeEventListener("wellora:provider-location-updated", handleLocationUpdate);
    };
  }, [notify]);

  useEffect(() => {
    if (!providerLocation?.updatedAt) {
      setLocationFresh(false);
      return undefined;
    }
    const expiresAt = new Date(providerLocation.updatedAt).getTime() + providerLocation.locationMaxAgeMinutes * 60 * 1000;
    const updateFreshness = () => setLocationFresh(expiresAt > Date.now());
    updateFreshness();
    const timeoutId = window.setTimeout(updateFreshness, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timeoutId);
  }, [providerLocation]);

  async function saveCurrentLocation({ notifySuccess = true, notifyError = true } = {}) {
    if (!navigator.geolocation) {
      if (notifyError) notify("This browser does not support location sharing.", "error");
      return false;
    }
    setLocationBusy(true);
    try {
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          resolve,
          reject,
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
        );
      });
      const saved = await appointmentService.updateLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      });
      setProviderLocation(saved);
      if (notifySuccess) {
        notify(saved.broadcastFailed
          ? "Your location was saved, but live updates to existing appointments could not be sent."
          : "Your location was updated.", saved.broadcastFailed ? "error" : "success");
      }
      return true;
    } catch (error) {
      if (notifyError) notify(getLocationErrorMessage(error), "error");
      return false;
    } finally {
      setLocationBusy(false);
    }
  }

  async function toggleAvailability() {
    const next = !available;
    let locationSaved = false;
    try {
      if (next) {
        locationSaved = await saveCurrentLocation({ notifySuccess: false, notifyError: false });
        if (!locationSaved && user?.role === "nurse") {
          notify("Share your current location before enabling home-service requests.", "error");
          return;
        }
      }
      await appointmentService.updateStatus({ isOnline: true, isAvailable: next });
      setAvailable(next);
      setUser((current) => current ? { ...current, accepting: next } : current);
      if (!next) {
        notify("You will not receive new requests.");
      } else if (user?.role === "doctor" && !locationSaved) {
        notify("You are available for virtual requests. Share your location to receive home-service requests.");
      } else {
        notify("You are available for appointment requests.");
      }
    } catch (error) {
      notify(getErrorMessage(error), "error");
    }
  }

  function shareLocation() {
    void saveCurrentLocation();
  }

  function changeDay(dayOfWeek, field, value) {
    setSchedule((current) => current.map((entry) => entry.dayOfWeek === dayOfWeek ? { ...entry, [field]: value } : entry));
  }

  async function saveSchedule() {
    setSaving(true);
    try {
      const entries = schedule.filter((entry) => entry.enabled).map(({ enabled, ...entry }) => ({
        ...entry,
        timezone,
        slotIntervalMinutes: 30,
        isActive: true,
      }));
      await appointmentService.saveAvailability(entries);
      notify("Your weekly availability was saved.");
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel mb-6 space-y-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Availability & location</h2>
          <p className="mt-1 text-sm text-muted">Signing in alone does not opt you in. Turn on availability to receive requests; home visits also require a recent shared location, refreshed while you remain signed in and available. Doctors only receive services matching their specialty. Saved schedules further restrict request times, and the virtual schedule also covers in-person consultations.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-outline" onClick={shareLocation} disabled={locationBusy}>
            {locationBusy ? "Updating..." : "Share current location"}
          </button>
          <button className={available ? "btn-danger" : "btn-primary"} onClick={toggleAvailability} disabled={locationBusy}>
            {available ? "Stop receiving requests" : "Available for requests"}
          </button>
        </div>
      </div>

      {providerLocation && (
        <div className="space-y-2">
          <p className="text-sm text-muted">
            Coverage area: {(providerLocation.coverageRadiusKm * 2).toFixed(1)} km diameter ({providerLocation.coverageRadiusKm.toFixed(2)} km radius). {locationFresh
              ? `This location is active for ${providerLocation.locationMaxAgeMinutes} minutes after sharing.`
              : "Location expired; share it again to receive home-service requests."}
          </p>
          <AppointmentMap
            location={providerLocation}
            onLocationChange={() => {}}
            address=""
            onAddressChange={() => {}}
            readOnly
            coverageRadiusKm={locationFresh ? providerLocation.coverageRadiusKm : undefined}
          />
        </div>
      )}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Weekly schedule</h3>
            <p className="text-xs text-muted">Times use {timezone}. Appointment duration is currently 30 minutes.</p>
          </div>
          <button className="btn-outline !px-3 !py-2" onClick={saveSchedule} disabled={loading || saving}>
            {saving ? "Saving..." : "Save schedule"}
          </button>
        </div>
        {loading ? <p className="text-sm text-muted">Loading schedule...</p> : (
          <div className="divide-y divide-line">
            {schedule.map((entry) => (
              <div key={entry.dayOfWeek} className="grid gap-2 py-2 sm:grid-cols-[120px_1fr_1fr_1fr] sm:items-center">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={entry.enabled} onChange={(event) => changeDay(entry.dayOfWeek, "enabled", event.target.checked)} />
                  {days[entry.dayOfWeek - 1][1]}
                </label>
                <input className="input" type="time" value={entry.startTime} disabled={!entry.enabled} onChange={(event) => changeDay(entry.dayOfWeek, "startTime", event.target.value)} />
                <input className="input" type="time" value={entry.endTime} disabled={!entry.enabled} onChange={(event) => changeDay(entry.dayOfWeek, "endTime", event.target.value)} />
                {user?.role === "doctor" ? (
                  <select className="input" value={entry.serviceMode} disabled={!entry.enabled} onChange={(event) => changeDay(entry.dayOfWeek, "serviceMode", event.target.value)}>
                    <option value="virtual">Virtual</option>
                    <option value="home">Home service</option>
                  </select>
                ) : <span className="text-xs text-muted">Home service</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
