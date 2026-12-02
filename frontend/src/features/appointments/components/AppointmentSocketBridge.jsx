import { useCallback, useEffect, useRef } from "react";
import { useAuth } from "@/features/auth/hooks/AuthContext";
import { useToast } from "@/shared/components/Toast";
import { useAppointmentSocket } from "../hooks/useAppointmentSocket";
import { appointmentService } from "../services/appointmentService";
import { saveTemporaryMeetingLink } from "../services/temporaryMeetingLinks";

export function AppointmentSocketBridge() {
  const { user } = useAuth();
  const { notify } = useToast();
  const connectionErrorShown = useRef(false);
  const locationRefreshFailureShown = useRef(false);

  useEffect(() => {
    if (!user || !["doctor", "nurse"].includes(user.role) || !user.accepting) return undefined;
    let active = true;
    let refreshing = false;
    let lastRefreshAttempt = 0;
    const refreshLocation = async () => {
      if (!navigator.geolocation) {
        if (!locationRefreshFailureShown.current) {
          locationRefreshFailureShown.current = true;
          notify("This browser does not support location sharing for home-service requests.", "error");
        }
        return;
      }
      if (refreshing || document.visibilityState === "hidden" ||
          Date.now() - lastRefreshAttempt < 4 * 60 * 1000) return;
      refreshing = true;
      lastRefreshAttempt = Date.now();
      try {
        const position = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 30000,
          });
        });
        const location = await appointmentService.updateLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        window.dispatchEvent(new CustomEvent("wellora:provider-location-updated", { detail: location }));
        if (active) locationRefreshFailureShown.current = false;
      } catch {
        if (active && !locationRefreshFailureShown.current) {
          locationRefreshFailureShown.current = true;
          notify("Location refresh failed. Share your location again to receive home-service requests.", "error");
        }
      } finally {
        refreshing = false;
      }
    };

    void refreshLocation();
    const intervalId = window.setInterval(() => void refreshLocation(), 5 * 60 * 1000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshLocation();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [notify, user?.accepting, user?.role]);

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
