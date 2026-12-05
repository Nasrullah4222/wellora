import { z } from "zod";
import { env } from "../config/env.js";
import { ROLES, VISIT } from "../models/constants.js";
import { canAccessAppointment } from "../models/appointmentRequests.js";
import { findBookingById } from "../models/appointments.js";
import { ok, bookingView } from "../views/index.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  acceptAppointmentRequest,
  addMeetingLink,
  cancelAppointmentRequest,
  createDirectAppointment,
  createAppointmentRequest,
  declineAppointmentRequest,
  getAvailability as loadAvailability,
  getProviderLocation as loadProviderLocation,
  saveAvailability,
  setProviderAvailabilityStatus,
  setProviderLocation,
} from "../services/appointmentService.js";
import { nowLocal, parseLocal } from "../utils/helpers.js";

const coordinate = (min, max) => z.number().finite().min(min).max(max);

const validTimezone = (timezone) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
};

export const requestSchema = z
  .object({
    providerType: z.enum([ROLES.DOCTOR, ROLES.NURSE]),
    mode: z.enum([VISIT.VIRTUAL, VISIT.HOME]),
    service: z.string().trim().min(2).max(100),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    timezone: z.string().min(1).max(64).default(env.timezone).refine(validTimezone, "Invalid timezone."),
    meetingPlatform: z.enum(["zoom", "google_meet"]).optional(),
    serviceAddress: z.string().trim().min(5).max(255).optional(),
    serviceLatitude: coordinate(-90, 90).optional(),
    serviceLongitude: coordinate(-180, 180).optional(),
    isEmergency: z.boolean().optional().default(false),
  })
  .superRefine((request, context) => {
    if (request.providerType === ROLES.NURSE && request.mode !== VISIT.HOME) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["mode"], message: "Nurses provide home service only." });
    }
    if (request.mode === VISIT.VIRTUAL && !request.meetingPlatform) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["meetingPlatform"], message: "Choose Zoom or Google Meet." });
    }
    if (request.mode === VISIT.HOME && request.meetingPlatform) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["meetingPlatform"], message: "Meeting platform is only used for virtual appointments." });
    }
    if (request.mode === VISIT.HOME) {
      if (!request.serviceAddress) context.addIssue({ code: z.ZodIssueCode.custom, path: ["serviceAddress"], message: "A service address is required." });
      if (request.serviceLatitude === undefined || request.serviceLongitude === undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["serviceLatitude"], message: "Confirm the map location." });
      }
    }
  });

export const directRequestSchema = z.object({
  providerId: z.number().int().positive(),
  mode: z.enum([VISIT.VIRTUAL, VISIT.IN_PERSON]),
  service: z.string().trim().min(2).max(100),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  timezone: z.string().min(1).max(64).default(env.timezone).refine(validTimezone, "Invalid timezone."),
});

const availabilityEntry = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  serviceMode: z.enum([VISIT.VIRTUAL, VISIT.HOME]),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  slotIntervalMinutes: z.number().int().min(5).max(240).default(30),
  timezone: z.string().min(1).max(64).default(env.timezone).refine(validTimezone, "Invalid timezone."),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  effectiveUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  isActive: z.boolean().default(true),
}).refine((entry) => entry.startTime < entry.endTime, {
  path: ["endTime"],
  message: "End time must be after start time.",
});

export const availabilitySchema = z.object({ entries: z.array(availabilityEntry).max(28) }).superRefine(({ entries }, context) => {
  for (let index = 0; index < entries.length; index += 1) {
    const current = entries[index];
    if (current.effectiveFrom && current.effectiveUntil && current.effectiveUntil < current.effectiveFrom) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["entries", index, "effectiveUntil"], message: "End date must not precede the start date." });
    }
    for (let otherIndex = index + 1; otherIndex < entries.length; otherIndex += 1) {
      const other = entries[otherIndex];
      if (current.dayOfWeek === other.dayOfWeek && current.serviceMode === other.serviceMode &&
          current.startTime < other.endTime && other.startTime < current.endTime) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["entries", otherIndex], message: "Availability ranges for the same day and mode cannot overlap." });
      }
    }
  }
});
export const locationSchema = z.object({
  latitude: coordinate(-90, 90),
  longitude: coordinate(-180, 180),
});
export const providerStatusSchema = z.object({
  isOnline: z.boolean(),
  isAvailable: z.boolean(),
});
export const meetingSchema = z.object({
  meetingLink: z.string().url().max(500).refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "zoom.us" || url.hostname.endsWith(".zoom.us") ||
       url.hostname === "meet.google.com" || url.hostname.endsWith(".meet.google.com"));
  }, "Enter a secure Zoom or Google Meet URL."),
});

function scheduledAtFromBody(body) {
  const parsed = parseLocal(body.date, body.time, body.timezone);
  if (!parsed.isValid || parsed <= nowLocal()) {
    throw new ApiError(400, "Choose a valid appointment date and time in the future.");
  }
  return parsed.toJSDate();
}

export const createRequest = asyncHandler(async (req, res) => {
  const scheduledAt = scheduledAtFromBody(req.body);
  const appointment = await createAppointmentRequest({
    patientId: req.user.id,
    input: { ...req.body, scheduledAt, mode: req.body.mode },
    io: req.app.get("io"),
  });
  return ok(res, bookingView(appointment), 201);
});

export const createDirect = asyncHandler(async (req, res) => {
  const scheduledAt = scheduledAtFromBody(req.body);
  const appointment = await createDirectAppointment({
    patientId: req.user.id,
    input: { ...req.body, scheduledAt },
    io: req.app.get("io"),
  });
  return ok(res, bookingView(appointment), 201);
});

export const get = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.id);
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0 ||
      !(await canAccessAppointment(req.user.id, req.user.role, appointmentId))) {
    throw new ApiError(404, "Appointment not found.");
  }
  const appointment = await findBookingById(appointmentId);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  return ok(res, bookingView(appointment));
});
export const accept = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.id);
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0) throw new ApiError(400, "Invalid appointment id.");
  const appointment = await acceptAppointmentRequest({
    appointmentId,
    providerId: req.user.id,
    providerRole: req.user.role,
    io: req.app.get("io"),
  });
  return ok(res, bookingView(appointment));
});

export const decline = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.id);
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0) throw new ApiError(400, "Invalid appointment id.");
  return ok(res, await declineAppointmentRequest({
    appointmentId,
    providerId: req.user.id,
    providerRole: req.user.role,
    io: req.app.get("io"),
  }));
});

export const cancel = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.id);
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0) throw new ApiError(400, "Invalid appointment id.");
  const appointment = await cancelAppointmentRequest({
    appointmentId,
    patientId: req.user.id,
    io: req.app.get("io"),
  });
  return ok(res, bookingView(appointment));
});

export const getAvailability = asyncHandler(async (req, res) => {
  return ok(res, await loadAvailability(req.user.id));
});

export const getProviderLocation = asyncHandler(async (req, res) => {
  return ok(res, await loadProviderLocation(req.user.id));
});

export const putAvailability = asyncHandler(async (req, res) => {
  if (req.user.role === ROLES.NURSE && req.body.entries.some((entry) => entry.serviceMode !== VISIT.HOME)) {
    throw new ApiError(400, "Nurses can provide home service only.");
  }
  const entries = req.body.entries.map((entry) => ({
    ...entry,
    timezone: entry.timezone || env.timezone,
  }));
  return ok(res, await saveAvailability(req.user.id, entries));
});

export const updateLocation = asyncHandler(async (req, res) => {
  return ok(res, await setProviderLocation(req.user.id, req.body, req.app.get("io")));
});

export const updateProviderStatus = asyncHandler(async (req, res) => {
  return ok(res, await setProviderAvailabilityStatus(req.user.id, req.body, req.app.get("io")));
});

export const setMeeting = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.id);
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0) throw new ApiError(400, "Invalid appointment id.");
  const appointment = await addMeetingLink({
    appointmentId,
    providerId: req.user.id,
    meetingLink: req.body.meetingLink,
    io: req.app.get("io"),
  });
  return ok(res, bookingView(appointment));
});
