import { useEffect, useRef } from "react";
import { io } from "socket.io-client";
import { tokenStore } from "@/shared/lib/api";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8080/api/v1";
const SOCKET_ORIGIN = new URL(API_URL, window.location.href).origin;

export function useAppointmentSocket(onEvent) {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    const token = tokenStore.get();
    if (!token) return undefined;
    const socket = io(SOCKET_ORIGIN, {
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });
    const events = [
      "appointment:request:new",
      "appointment:requests:sync",
      "appointment:request:cancelled",
      "appointment:request:expired",
      "appointment:request:already_accepted",
      "appointment:request:accepted",
      "appointment:provider:assigned",
      "appointment:provider:location",
      "appointment:payment:paid",
      "appointment:meeting:ready",
      "appointment:searching",
      "provider:availability:update",
      "appointment:sync:error",
    ];
    for (const event of events) socket.on(event, (payload) => callbackRef.current?.(event, payload));
    socket.on("connect_error", (error) => callbackRef.current?.("connect_error", { message: error.message }));
    socket.on("connect", () => {
      socket.emit("provider:presence:heartbeat");
      callbackRef.current?.("connect");
    });
    const heartbeat = setInterval(() => socket.emit("provider:presence:heartbeat"), 60000);
    return () => {
      clearInterval(heartbeat);
      socket.disconnect();
    };
  }, []);
}
