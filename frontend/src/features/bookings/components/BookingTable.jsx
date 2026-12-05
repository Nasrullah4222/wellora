/*
 * @feature: Appointments Table
 * @description: Role-aware list of bookings. Shows the *other* party (patient
 *               for professionals, professional for patients) and only the
 *               actions the current role is allowed to take on each status.
 */
import { useEffect, useState } from "react";
import { Avatar } from "@/shared/components/Avatar";
import { Icon } from "@/shared/components/Icon";
import { StatusBadge } from "@/shared/components/StatusBadge";
import { visitLabel } from "@/shared/lib/format";
import { AppointmentMap } from "@/features/appointments/components/AppointmentMap";
import { appointmentService } from "@/features/appointments/services/appointmentService";
import { useToast } from "@/shared/components/Toast";
import { getErrorMessage } from "@/shared/lib/api";
import {
  getTemporaryMeetingLink,
  saveTemporaryMeetingLink,
} from "@/features/appointments/services/temporaryMeetingLinks";

function RequestCountdown({ deadline }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, new Date(deadline).getTime() - Date.now()));
  useEffect(() => {
    const timer = setInterval(() => setRemaining(Math.max(0, new Date(deadline).getTime() - Date.now())), 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const seconds = Math.floor(remaining / 1000);
  return <span className="text-xs text-muted">Expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

function MeetingLinkEditor({ booking, onRefresh }) {
  const [meetingLink, setMeetingLink] = useState("");
  const [saving, setSaving] = useState(false);
  const { notify } = useToast();
  async function save() {
    setSaving(true);
    try {
      const updated = await appointmentService.setMeeting(booking.id, meetingLink);
      const linkSaved = saveTemporaryMeetingLink(booking.id, updated.meetingUrl ?? meetingLink);
      notify(linkSaved
        ? "Meeting link sent to the patient."
        : "Meeting link sent, but this tab could not retain a local copy.");
      setMeetingLink("");
      await onRefresh();
    } catch (error) {
      notify(getErrorMessage(error), "error");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      <input className="input min-w-56 flex-1" type="url" value={meetingLink} onChange={(event) => setMeetingLink(event.target.value)} placeholder="Real Zoom or Google Meet URL" />
      <button className="btn-outline" disabled={!meetingLink || saving} onClick={save}>{saving ? "Saving..." : "Add meeting link"}</button>
    </div>
  );
}

export function BookingTable({ bookings, role, busyId, onStatus, onReview, onRefresh }) {
  const isPro = role !== "patient";
  return (
    <ul className="divide-y divide-line">
      {bookings.map((b) => {
        const other = isPro ? b.patient : b.professional;
        const busy = busyId === b.id;
        const meetingUrl = b.meetingUrl ?? getTemporaryMeetingLink(b.id);
        return (
          <li key={b.id} className="flex flex-wrap items-center gap-4 p-4 sm:px-6">
            <div className="flex min-w-56 flex-1 items-center gap-3">
              <Avatar initials={other?.initials ?? "?"} id={other?.id ?? 0} />
              <div className="min-w-0">
                <strong className="block truncate text-sm text-navy">{other?.fullName ?? "Searching for a provider"}</strong>
                <span className="block truncate text-xs text-muted">{b.service}</span>
              </div>
            </div>

            <div className="w-40 text-sm">
              <strong className="block">{b.dateLabel}</strong>
              <span className="text-xs text-muted">
                {b.timeLabel} · {visitLabel[b.visitType]}
              </span>
            </div>

            <StatusBadge status={b.status} />

            <div className="flex flex-wrap items-center gap-2">
              {meetingUrl && (
                <a className="btn-primary !px-3 !py-2" href={meetingUrl} target="_blank" rel="noreferrer">
                  <Icon name="video" size={16} /> Join call
                </a>
              )}
              {role === "patient" && b.status === "accepted" && b.visitType === "virtual" && !meetingUrl && (
                <span className="text-xs text-muted">Waiting for the doctor to send the meeting link.</span>
              )}
              {role === "doctor" && b.status === "accepted" && b.visitType === "virtual" && !meetingUrl && (
                <MeetingLinkEditor booking={b} onRefresh={onRefresh} />
              )}
              {isPro && b.distanceKm != null && <span className="text-xs text-muted">{b.distanceKm} km away</span>}
              {isPro && b.status === "pending" && b.responseDeadline && <RequestCountdown deadline={b.responseDeadline} />}
              {isPro && b.status === "pending" && (
                <>
                  <button
                    className="btn-primary !px-3 !py-2"
                    disabled={busy}
                    onClick={() => onStatus(b.id, "accepted", "Booking accepted")}
                  >
                    Accept
                  </button>
                  <button className="btn-danger" disabled={busy} onClick={() => onStatus(b.id, "rejected", "Request declined")}>
                    Decline
                  </button>
                </>
              )}
              {isPro && (b.status === "accepted" || b.status === "in_progress") && (
                <>
                  <button
                    className="btn-outline !px-3 !py-2 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={busy || (role === "doctor" && b.paymentStatus !== "paid")}
                    onClick={() => onStatus(b.id, "completed", "Marked as completed")}
                  >
                    Mark completed
                  </button>
                  {role === "doctor" && b.paymentStatus !== "paid" && (
                    <span className="text-xs text-muted">Waiting for patient payment.</span>
                  )}
                </>
              )}
              {!isPro && (b.status === "pending" || b.status === "accepted") && (
                <button
                  className="btn-danger"
                  disabled={busy}
                  onClick={() => window.confirm("Cancel this appointment?") && onStatus(b.id, "cancelled", "Appointment cancelled")}
                >
                  Cancel
                </button>
              )}
              {!isPro && b.status === "completed" && !b.patientConfirmed && (
                <button className="btn-primary !px-3 !py-2" onClick={() => onReview(b)}>
                  Confirm & review
                </button>
              )}
              {!isPro && b.status === "completed" && b.patientConfirmed && (
                <span className="text-xs font-semibold text-green">Service confirmed</span>
              )}
            </div>
            {b.visitType === "home" && b.serviceLatitude != null && b.serviceLongitude != null && (
              <div className="w-full space-y-2 sm:pl-14">
                <p className="text-sm text-muted">{b.serviceAddress}</p>
                <AppointmentMap
                  readOnly
                  location={{ latitude: b.serviceLatitude, longitude: b.serviceLongitude }}
                  onLocationChange={() => {}}
                  address={b.serviceAddress}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
