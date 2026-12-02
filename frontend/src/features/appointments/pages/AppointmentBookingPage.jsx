import { useCallback, useEffect, useMemo, useState } from "react";
import { AppointmentMap } from "../components/AppointmentMap";
import { getTemporaryMeetingLink } from "../services/temporaryMeetingLinks";
import { appointmentService } from "../services/appointmentService";
import { getErrorMessage } from "@/shared/lib/api";
import { PageHeader } from "@/shared/components/Feedback";
import { useToast } from "@/shared/components/Toast";

const doctorServices = ["General Physician", "Cardiologist", "Dermatologist", "Neurologist", "Pediatrician"];
const nurseServices = ["Wound care", "Medication support", "Post-operative assistance", "Health assessment"];
const platformLabels = { zoom: "Zoom", google_meet: "Google Meet" };
const timezone = import.meta.env.VITE_APP_TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
const today = () => {
  const date = new Date();
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

function Choice({ selected, onClick, title, description }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-4 text-left transition ${selected ? "border-brand bg-brand-soft" : "border-line hover:bg-paper"}`}
    >
      <strong className="block text-sm text-navy">{title}</strong>
      <span className="mt-1 block text-xs text-muted">{description}</span>
    </button>
  );
}

export default function AppointmentBookingPage() {
  const [providerType, setProviderType] = useState("doctor");
  const [mode, setMode] = useState("virtual");
  const [service, setService] = useState(doctorServices[0]);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [meetingPlatform, setMeetingPlatform] = useState("zoom");
  const [location, setLocation] = useState(null);
  const [address, setAddress] = useState("");
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [step, setStep] = useState("form");
  const [appointment, setAppointment] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const { notify } = useToast();
  const serviceOptions = providerType === "doctor" ? doctorServices : nurseServices;
  const selectedMode = providerType === "nurse" ? "home" : mode;
  const meetingName = useMemo(() => platformLabels[appointment?.meetingPlatform?.toLowerCase()] ?? "", [appointment]);

  useEffect(() => {
    setService((current) => serviceOptions.includes(current) ? current : serviceOptions[0]);
    if (providerType === "nurse") setMode("home");
  }, [providerType]);

  const handleSocketEvent = useCallback((event, payload) => {
    if (event === "appointment:provider:assigned" || event === "appointment:meeting:ready") {
      if (payload?.id === appointment?.id) setAppointment(payload);
    } else if (event === "appointment:request:expired" || event === "appointment:request:cancelled") {
      if (payload?.appointmentId === appointment?.id) {
        setAppointment((current) => current ? { ...current, status: event.endsWith("expired") ? "expired" : "cancelled" } : current);
      }
    }
  }, [appointment?.id]);
  useEffect(() => {
    function handleSocketMessage(event) {
      handleSocketEvent(event.detail?.event, event.detail?.payload);
    }
    window.addEventListener("wellora:appointment-socket", handleSocketMessage);
    return () => window.removeEventListener("wellora:appointment-socket", handleSocketMessage);
  }, [handleSocketEvent]);

  useEffect(() => {
    if (!appointment?.id || !["pending", "accepted"].includes(appointment.status)) return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await appointmentService.get(appointment.id);
        setAppointment({
          ...latest,
          meetingUrl: latest.meetingUrl ?? getTemporaryMeetingLink(latest.id),
        });
      } catch {
        notify("Could not refresh appointment status. Reconnecting automatically.", "error");
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [appointment?.id, appointment?.status, notify]);

  function updateLocation(next) {
    setLocation(next);
    setLocationConfirmed(false);
  }

  function updateAddress(next) {
    setAddress(next);
    setLocationConfirmed(false);
  }

  function canReview() {
    if (!service || !date || !time) return false;
    if (selectedMode === "home") return Boolean(location && address.trim() && locationConfirmed);
    return true;
  }

  async function submitRequest() {
    setSubmitting(true);
    setError("");
    try {
      const created = await appointmentService.create({
        providerType,
        mode: selectedMode,
        service,
        date,
        time,
        timezone,
        ...(selectedMode === "virtual" ? { meetingPlatform } : {}),
        ...(selectedMode === "home" ? {
          serviceAddress: address.trim(),
          serviceLatitude: location.latitude,
          serviceLongitude: location.longitude,
        } : {}),
      });
      setAppointment(created);
      setStep("searching");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setStep("form");
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelRequest() {
    try {
      const updated = await appointmentService.cancel(appointment.id);
      setAppointment(updated);
    } catch (cancelError) {
      notify(getErrorMessage(cancelError), "error");
    }
  }

  return (
    <>
      <PageHeader title="Book an appointment" subtitle="Send one request to eligible healthcare professionals. You do not need to choose a provider." />

      {step === "form" && (
        <section className="panel space-y-6 p-5 sm:p-7">
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div>
            <h2 className="mb-3 text-base font-bold">Choose your care type</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice selected={providerType === "doctor"} onClick={() => setProviderType("doctor")} title="Doctor" description="Virtual consultation or home service" />
              <Choice selected={providerType === "nurse"} onClick={() => setProviderType("nurse")} title="Nurse" description="Nursing care at your home" />
            </div>
          </div>

          {providerType === "doctor" && (
            <div>
              <h2 className="mb-3 text-base font-bold">Choose an appointment mode</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice selected={mode === "virtual"} onClick={() => setMode("virtual")} title="Virtual meet" description="Meet online using Zoom or Google Meet" />
                <Choice selected={mode === "home"} onClick={() => setMode("home")} title="Home service" description="A doctor comes to your selected location" />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field-label">
              {providerType === "doctor" ? "Medical specialty" : "Nursing service"}
              <select className="input" value={service} onChange={(event) => setService(event.target.value)}>
                {serviceOptions.map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
            {selectedMode === "virtual" && (
              <label className="field-label">
                Preferred meeting platform
                <select className="input" value={meetingPlatform} onChange={(event) => setMeetingPlatform(event.target.value)}>
                  <option value="zoom">Zoom</option>
                  <option value="google_meet">Google Meet</option>
                </select>
              </label>
            )}
            <label className="field-label">
              Preferred date
              <input className="input" type="date" min={today()} value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
            <label className="field-label">
              Preferred time
              <input className="input" type="time" step="900" value={time} onChange={(event) => setTime(event.target.value)} />
              <span className="text-xs text-muted">Times are interpreted in {timezone}.</span>
            </label>
          </div>

          {selectedMode === "home" && (
            <div className="space-y-3">
              <div>
                <h2 className="text-base font-bold">Choose your service location</h2>
                <p className="mt-1 text-sm text-muted">Your exact location is shared only with providers selected for this request.</p>
              </div>
              <AppointmentMap
                location={location}
                onLocationChange={updateLocation}
                address={address}
                onAddressChange={updateAddress}
              />
              {location && address.trim() && (
                <button
                  type="button"
                  className={`btn-outline ${locationConfirmed ? "border-green text-green" : ""}`}
                  onClick={() => setLocationConfirmed(true)}
                >
                  {locationConfirmed ? "Location confirmed" : "Confirm this location"}
                </button>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button className="btn-primary" disabled={!canReview()} onClick={() => setStep("review")}>Review request</button>
          </div>
        </section>
      )}

      {step === "review" && (
        <section className="panel space-y-5 p-5 sm:p-7">
          <h2 className="text-lg font-bold">Review your request</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-muted">Care type</dt><dd className="font-semibold capitalize">{providerType}</dd></div>
            <div><dt className="text-muted">Mode</dt><dd className="font-semibold">{selectedMode === "home" ? "Home service" : "Virtual meet"}</dd></div>
            <div><dt className="text-muted">Service</dt><dd className="font-semibold">{service}</dd></div>
            <div><dt className="text-muted">Date & time</dt><dd className="font-semibold">{date} at {time}</dd></div>
            {selectedMode === "virtual"
              ? <div><dt className="text-muted">Meeting platform</dt><dd className="font-semibold">{platformLabels[meetingPlatform]}</dd></div>
              : <div className="sm:col-span-2"><dt className="text-muted">Service address</dt><dd className="font-semibold">{address}</dd></div>}
          </dl>
          <p className="rounded-xl bg-brand-soft p-3 text-sm text-brand">Your request will be sent to eligible providers. The first provider to accept will be assigned.</p>
          <div className="flex justify-end gap-2">
            <button className="btn-outline" onClick={() => setStep("form")}>Back</button>
            <button className="btn-primary" disabled={submitting} onClick={submitRequest}>{submitting ? "Sending request..." : "Submit appointment request"}</button>
          </div>
        </section>
      )}

      {step === "searching" && appointment && (
        <section className="panel space-y-5 p-5 sm:p-7">
          <div className="flex items-start gap-3">
            <span className={`mt-1 h-3 w-3 rounded-full ${appointment.status === "pending" ? "animate-pulse bg-brand" : "bg-green"}`} />
            <div>
              <h2 className="text-lg font-bold">
                {appointment.status === "pending" ? "Finding a healthcare professional..." : appointment.status === "accepted" ? "Your provider is assigned" : `Appointment ${appointment.status}`}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {appointment.status === "pending"
                  ? "Your appointment request has been sent. Please wait while an eligible provider reviews it."
                  : appointment.status === "accepted"
                    ? `${appointment.professional?.fullName ?? "A professional"} accepted your request.`
                    : "You can submit a new request if you still need care."}
              </p>
            </div>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-muted">Service</dt><dd className="font-semibold">{appointment.service}</dd></div>
            <div><dt className="text-muted">Scheduled</dt><dd className="font-semibold">{appointment.dateLabel} at {appointment.timeLabel}</dd></div>
            {appointment.meetingPlatform && <div><dt className="text-muted">Meeting platform</dt><dd className="font-semibold">{meetingName || appointment.meetingPlatform}</dd></div>}
          </dl>
          {appointment.visitType === "home" && appointment.serviceLatitude != null && (
            <AppointmentMap
              readOnly
              location={{ latitude: appointment.serviceLatitude, longitude: appointment.serviceLongitude }}
              address={appointment.serviceAddress}
            />
          )}
          {appointment.status === "accepted" && appointment.visitType === "virtual" && (
            appointment.meetingUrl
              ? <a className="btn-primary" href={appointment.meetingUrl} target="_blank" rel="noreferrer">Join {meetingName || "meeting"}</a>
              : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Your provider is preparing the real {meetingName || "meeting"} link.</p>
          )}
          {appointment.status === "pending" && (
            <button className="btn-danger" onClick={cancelRequest}>Cancel request</button>
          )}
        </section>
      )}
    </>
  );
}
