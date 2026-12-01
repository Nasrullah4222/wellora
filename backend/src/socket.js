import { Server } from "socket.io";
import { env } from "./config/env.js";
import { isProfessional, ROLES } from "./models/constants.js";
import { listProviderRequests } from "./models/appointmentRequests.js";
import { findBookingById } from "./models/appointments.js";
import { verifyToken } from "./utils/security.js";
import { setSocketProviderOnline } from "./services/appointmentService.js";

const userRoom = (id) => `user:${id}`;
const providerRoom = (id) => `provider:${id}`;

export function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.allowedOrigins, methods: ["GET", "POST"], credentials: false },
    transports: ["websocket", "polling"],
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) return next(new Error("unauthorized"));
    try {
      const claims = verifyToken(token);
      if (!Number.isInteger(claims.uid) || !Object.values(ROLES).includes(claims.role)) {
        return next(new Error("unauthorized"));
      }
      socket.data.user = { id: claims.uid, role: claims.role };
      return next();
    } catch {
      return next(new Error("unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    const { id, role } = socket.data.user;
    await socket.join(userRoom(id));
    if (isProfessional(role)) {
      await socket.join(providerRoom(id));
      try {
        await setSocketProviderOnline(id, true);
        const pending = await listProviderRequests(id);
        const appointments = await Promise.all(pending.map(({ appointment_id }) => findBookingById(appointment_id)));
        socket.emit("appointment:requests:sync", appointments.filter(Boolean));
      } catch (error) {
        socket.emit("appointment:sync:error", { message: "Unable to refresh appointment requests." });
      }
      socket.on("provider:presence:heartbeat", async () => {
        try {
          await setSocketProviderOnline(id, true);
        } catch (error) {
          console.error("provider presence heartbeat failed:", error.message);
        }
      });
    }

    socket.on("disconnect", async () => {
      if (!isProfessional(role)) return;
      try {
        const remaining = await io.in(userRoom(id)).fetchSockets();
        if (remaining.length === 0) await setSocketProviderOnline(id, false);
      } catch (error) {
        console.error("provider disconnect presence update failed:", error.message);
      }
    });
  });

  return io;
}

export { userRoom, providerRoom };
