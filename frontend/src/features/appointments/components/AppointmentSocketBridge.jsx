import { useCallback, useRef } from "react";
import { useAuth } from "@/features/auth/hooks/AuthContext";
import { useToast } from "@/shared/components/Toast";
import { useAppointmentSocket } from "../hooks/useAppointmentSocket";
import { saveTemporaryMeetingLink } from "../services/temporaryMeetingLinks";

export function AppointmentSocketBridge() {
  const { user } = useAuth();
  const { notify } = useToast();
  const connectionErrorShown = useRef(false);
  const handleEvent = useCallback((event, payload) => {
    if (event === "appointment:meeting:ready" && payload?.id && payload?.meetingUrl) {
      saveTemporaryMeetingLink(payload.id, payload.meetingUrl);
    }

    window.dispatchEvent(new CustomEvent("wellora:appointment-socket", {
      detail: { event, payload },
    }));

    if (event === "connect") {
      connectionErrorShown.current = false;
    } else if (event === "connect_error" && !connectionErrorShown.current) {
      connectionErrorShown.current = true;
      notify(`Live appointment connection failed${payload?.message ? `: ${payload.message}` : "."}`, "error");
    } else if (event === "appointment:request:new") {
      const service = payload?.service ?? "care";
      notify(`New appointment request for ${service}. Open Appointments to review the patient's location.`);
    } else if (event === "appointment:sync:error") {
      notify(payload?.message ?? "Unable to refresh appointment requests.", "error");
    }
  }, [notify, user?.role]);

  useAppointmentSocket(handleEvent);
  return null;
}
