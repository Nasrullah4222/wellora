import { useCallback, useRef } from "react";
import { useToast } from "@/shared/components/Toast";
import { useAppointmentSocket } from "../hooks/useAppointmentSocket";

export function AppointmentSocketBridge() {
  const { notify } = useToast();
  const connectionErrorShown = useRef(false);
  const handleEvent = useCallback((event, payload) => {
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
  }, [notify]);

  useAppointmentSocket(handleEvent);
  return null;
}
