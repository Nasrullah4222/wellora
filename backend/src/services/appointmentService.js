import { transaction } from "../config/database.js";
import { env } from "../config/env.js";
import { ROLES, fromDbRole, fromDbVisit, toDbVisit } from "../models/constants.js";
import {
  balanceOnRefund,
  createPendingPayment,
  failPendingPayment,
  lockPaidAmountCents,
  refundPayment,
} from "../models/payments.js";
import { findOrCreateService, findBookingById, insertDirectAppointment, lockProvider } from "../models/appointments.js";
import {
  assignAppointment,
  countOpenRecipients,
  createAppointmentNotification,
  hasScheduleConflict,
  createRecipient,
  expireOtherRecipients,
  expireRecipients,
  expireStaleRequests,
  findMatchingProviders,
  getAppointmentRecipientUsers,
  getServiceDuration,
  hasRecipient,
  insertRequestAppointment,
  isProviderScheduled,
  listRecipientsWithNames,
  listPatientsForProviderLocation,
  lockRequestAppointment,
  markAppointmentExpired,
  providerProfileExists,
  providerStatus,
  readProviderAvailability,
  readProviderLocation,
  replaceProviderAvailability,
  setProviderOnline,
  setAppointmentStatus,
  updateProviderAvailabilityStatus,
  updateProviderLocation,
  updateRecipientDecision,
} from "../models/appointmentRequests.js";
import { ApiError } from "../utils/ApiError.js";
import { feeCentsForRole } from "../utils/pricing.js";
import { createMeetingForAppointment } from "./meetingProvider.js";

const userRoom = (id) => `user:${id}`;
const providerRoom = (id) => `provider:${id}`;

function requestDeadline(scheduledAt, isEmergency) {
  const duration = isEmergency ? env.booking.emergencyResponseMinutes * 60_000 : env.booking.responseHours * 3_600_000;
  return new Date(Math.min(Date.now() + duration, scheduledAt.getTime()));
}

function appointmentMode(serviceType) {
  const mode = fromDbVisit(serviceType);
  return mode === "home_service" ? "home" : mode;
}

function radiusForRequest() {
  return env.booking.providerCoverageRadiusKm;
}

export async function createAppointmentRequest({ patientId, input, io }) {
  const scheduledAt = input.scheduledAt;
  const mode = input.mode;
  const providerRole = input.providerType;
  const deadline = requestDeadline(scheduledAt, input.isEmergency);

  const created = await transaction(async (conn) => {
    const candidates = await findMatchingProviders(conn, {
      role: providerRole,
      service: input.service,
      mode,
      latitude: input.serviceLatitude,
      longitude: input.serviceLongitude,
      radiusKm: radiusForRequest(),
      locationMaxAgeMinutes: env.booking.locationMaxAgeMinutes,
    });
    const serviceId = await findOrCreateService(conn, input.service, toDbVisit(mode));
    const durationMinutes = await getServiceDuration(conn, serviceId);
    const eligible = [];
    let scheduleMatched = false;
    for (const candidate of candidates) {
      if (!(await isProviderScheduled(conn, { providerId: candidate.id, scheduledAt, durationMinutes, mode }))) continue;
      scheduleMatched = true;
      if (await hasScheduleConflict(conn, { providerId: candidate.id, scheduledAt, durationMinutes })) continue;
      eligible.push(candidate);
    }

    if (!eligible.length) {
      const message = candidates.length === 0
        ? "No provider is online and available with a recent location inside the service area for this service."
        : !scheduleMatched
          ? "Nearby providers are online, but none have a saved schedule covering this appointment time and service type."
          : "Nearby providers are available at that time, but already have another appointment.";
      throw new ApiError(
        409,
        message,
      );
    }

    const appointmentId = await insertRequestAppointment(conn, {
      patientId,
      serviceId,
      serviceAddress: mode === "home" ? input.serviceAddress : null,
      latitude: mode === "home" ? input.serviceLatitude : null,
      longitude: mode === "home" ? input.serviceLongitude : null,
      meetingPlatform: mode === "virtual" ? input.meetingPlatform.toUpperCase() : null,
      isEmergency: input.isEmergency,
      responseDeadline: deadline,
      scheduledAt,
    });

    for (const candidate of eligible) {
      await createRecipient(conn, appointmentId, candidate.id);
      await createAppointmentNotification(conn, {
        userId: candidate.id,
        appointmentId,
        type: "appointment_request",
        title: "New appointment request",
        message: `A patient is requesting ${input.service} at the scheduled time.`,
      });
    }
    await createAppointmentNotification(conn, {
      userId: patientId,
      appointmentId,
      type: "appointment_searching",
      title: "Finding a provider",
      message: "Your appointment request has been sent to eligible providers.",
    });
    return { appointmentId, recipients: eligible };
  });

  const booking = await findBookingById(created.appointmentId);
  const payload = {
    ...booking,
  };
  for (const recipient of created.recipients) {
    const providerPayload = { ...payload };
    if (mode === "home") providerPayload.distanceKm = Number(recipient.distanceKm.toFixed(1));
    io?.to(providerRoom(recipient.id)).emit("appointment:request:new", providerPayload);
  }
  io?.to(userRoom(patientId)).emit("appointment:searching", booking);
  return booking;
}

export async function createDirectAppointment({ patientId, input, io }) {
  const appointmentId = await transaction(async (conn) => {
    const provider = await lockProvider(conn, input.providerId);
    if (!provider || provider.role !== ROLES.DOCTOR) {
      throw new ApiError(404, "Doctor not found.");
    }
    if (!provider.accepting) {
      throw new ApiError(409, "This doctor is not currently accepting appointments.");
    }

    const serviceId = await findOrCreateService(conn, input.service, toDbVisit(input.mode));
    const durationMinutes = await getServiceDuration(conn, serviceId);
    const scheduleMode = input.mode === "in_person" ? "virtual" : input.mode;
    if (!(await isProviderScheduled(conn, {
      providerId: input.providerId,
      scheduledAt: input.scheduledAt,
      durationMinutes,
      mode: scheduleMode,
    }))) {
      throw new ApiError(409, "This doctor is not available during the selected time.");
    }
    if (await hasScheduleConflict(conn, {
      providerId: input.providerId,
      scheduledAt: input.scheduledAt,
      durationMinutes,
    })) {
      throw new ApiError(409, "This doctor already has an appointment during that time.");
    }

    const id = await insertDirectAppointment(conn, {
      patientId,
      providerId: input.providerId,
      serviceId,
      scheduledAt: input.scheduledAt,
    });
    await createPendingPayment(conn, {
      appointmentId: id,
      amountCents: feeCentsForRole(ROLES.DOCTOR),
    });
    await createAppointmentNotification(conn, {
      userId: input.providerId,
      appointmentId: id,
      type: "appointment_scheduled",
      title: "New appointment scheduled",
      message: "A patient scheduled an appointment with you.",
    });
    await createAppointmentNotification(conn, {
      userId: patientId,
      appointmentId: id,
      type: "appointment_scheduled",
      title: "Appointment scheduled",
      message: "Your appointment with the selected doctor is scheduled.",
    });
    return id;
  });

  const booking = await findBookingById(appointmentId);
  io?.to(userRoom(patientId)).emit("appointment:provider:assigned", booking);
  io?.to(providerRoom(input.providerId)).emit("appointment:provider:assigned", booking);
  return booking;
}

export async function acceptAppointmentRequest({ appointmentId, providerId, providerRole, io }) {
  const accepted = await transaction(async (conn) => {
    const liveStatus = await providerStatus(conn, providerId);
    if (!liveStatus || fromDbRole(liveStatus.role) !== providerRole || !liveStatus.is_online || !liveStatus.is_available) {
      throw new ApiError(409, "You must be online and available to accept appointment requests.");
    }
    const appointment = await lockRequestAppointment(conn, appointmentId);
    if (!appointment || appointment.provider_id !== null || appointment.status !== "PENDING" || !appointment.response_deadline || new Date(appointment.response_deadline) <= new Date()) {
      throw new ApiError(409, "This appointment request is no longer available.");
    }
    const recipient = await hasRecipient(conn, appointmentId, providerId);
    if (!recipient || !["NOTIFIED", "VIEWED"].includes(recipient.status)) {
      throw new ApiError(404, "Appointment request not found.");
    }

    const mode = appointmentMode(appointment.service_type);
    if ((mode === "home" && providerRole !== ROLES.DOCTOR && providerRole !== ROLES.NURSE) ||
        (mode === "virtual" && providerRole !== ROLES.DOCTOR)) {
      throw new ApiError(403, "You are not eligible for this appointment type.");
    }
    const candidates = await findMatchingProviders(conn, {
      role: providerRole,
      service: appointment.service_name,
      mode,
      latitude: appointment.service_latitude == null ? null : Number(appointment.service_latitude),
      longitude: appointment.service_longitude == null ? null : Number(appointment.service_longitude),
      radiusKm: radiusForRequest(),
      locationMaxAgeMinutes: env.booking.locationMaxAgeMinutes,
    });
    if (!candidates.some((candidate) => candidate.id === providerId)) {
      throw new ApiError(409, "You are no longer eligible for this appointment request.");
    }
    const durationMinutes = Number(appointment.duration_minutes);
    if (!(await isProviderScheduled(conn, { providerId, scheduledAt: appointment.scheduled_at, durationMinutes, mode }))) {
      throw new ApiError(409, "You are no longer available at the requested appointment time.");
    }
    if (await hasScheduleConflict(conn, { providerId, scheduledAt: appointment.scheduled_at, durationMinutes })) {
      throw new ApiError(409, "You already have an appointment during that time.");
    }

    const assigned = await assignAppointment(conn, appointmentId, providerId);
    if (!assigned) throw new ApiError(409, "Another provider has already accepted this appointment.");

    await updateRecipientDecision(conn, appointmentId, providerId, "ACCEPTED");
    await expireOtherRecipients(conn, appointmentId, providerId);
    const paidAmount = await lockPaidAmountCents(conn, appointmentId);
    if (paidAmount == null) {
      const fee = feeCentsForRole(providerRole);
      await createPendingPayment(conn, { appointmentId, amountCents: fee });
    }
    await createAppointmentNotification(conn, {
      userId: appointment.patient_id,
      appointmentId,
      type: "appointment_assigned",
      title: "Provider assigned",
      message: "A healthcare professional accepted your appointment request.",
    });

    const recipients = await getAppointmentRecipientUsers(appointmentId, conn);
    for (const recipientRow of recipients) {
      if (recipientRow.provider_id === providerId) continue;
      await createAppointmentNotification(conn, {
        userId: recipientRow.provider_id,
        appointmentId,
        type: "appointment_already_accepted",
        title: "Request accepted by another provider",
        message: "This appointment has already been accepted by another provider.",
      });
    }
    return {
      appointmentId,
      patientId: appointment.patient_id,
      recipients,
      meetingPlatform: appointment.meeting_platform,
      scheduledAt: appointment.scheduled_at,
    };
  });

  let meeting = { status: "not_applicable" };
  if (accepted.meetingPlatform) {
    try {
      meeting = await createMeetingForAppointment({
        platform: accepted.meetingPlatform,
        appointmentId: accepted.appointmentId,
        scheduledAt: accepted.scheduledAt,
      });
    } catch (error) {
      console.error("virtual meeting setup failed:", error.name);
      meeting = { status: "failed" };
    }
  }
  const booking = meeting.status === "ready"
    ? await addMeetingLink({
        appointmentId: accepted.appointmentId,
        providerId,
        meetingLink: meeting.meetingLink,
        io,
      })
    : await findBookingById(accepted.appointmentId);
  booking.meetingStatus = meeting.status;
  io?.to(userRoom(accepted.patientId)).emit("appointment:provider:assigned", booking);
  io?.to(providerRoom(providerId)).emit("appointment:request:accepted", booking);
  for (const recipient of accepted.recipients) {
    if (recipient.provider_id !== providerId) {
      io?.to(providerRoom(recipient.provider_id)).emit("appointment:request:already_accepted", {
        appointmentId: accepted.appointmentId,
        message: "This appointment has already been accepted by another provider.",
      });
    }
  }
  return booking;
}

export async function declineAppointmentRequest({ appointmentId, providerId, providerRole, io }) {
  const result = await transaction(async (conn) => {
    const appointment = await lockRequestAppointment(conn, appointmentId);
    if (!appointment || appointment.status !== "PENDING" || appointment.provider_id !== null ||
        !appointment.response_deadline || new Date(appointment.response_deadline) <= new Date()) {
      throw new ApiError(409, "This appointment request is no longer available.");
    }
    const recipient = await hasRecipient(conn, appointmentId, providerId);
    if (!recipient || !["NOTIFIED", "VIEWED"].includes(recipient.status)) {
      throw new ApiError(404, "Appointment request not found.");
    }
    const declined = await updateRecipientDecision(conn, appointmentId, providerId, "DECLINED");
    if (!declined) throw new ApiError(409, "This request has already been answered.");
    const remaining = await countOpenRecipients(conn, appointmentId);
    let expired = false;
    if (remaining === 0) {
      const marked = await markAppointmentExpired(conn, appointmentId);
      if (marked) {
        expired = true;
        await createAppointmentNotification(conn, {
          userId: marked.patient_id,
          appointmentId,
          type: "appointment_expired",
          title: "No providers available",
          message: "All providers who received your appointment request declined it.",
        });
      }
    }
    return { patientId: appointment.patient_id, expired };
  });

  io?.to(userRoom(result.patientId)).emit(
    result.expired ? "appointment:request:expired" : "appointment:request:declined",
    { appointmentId },
  );
  if (result.expired) {
    const recipients = await getAppointmentRecipientUsers(appointmentId);
    for (const recipient of recipients) {
      io?.to(providerRoom(recipient.provider_id)).emit("appointment:request:expired", { appointmentId });
    }
  }
  return { appointmentId, status: result.expired ? "expired" : "pending" };
}

export async function cancelAppointmentRequest({ appointmentId, patientId, io }) {
  const cancelled = await transaction(async (conn) => {
    const appointment = await lockRequestAppointment(conn, appointmentId);
    if (!appointment || appointment.patient_id !== patientId) throw new ApiError(404, "Appointment not found.");
    if (!["PENDING", "ACCEPTED"].includes(appointment.status)) {
      throw new ApiError(409, "This appointment can no longer be cancelled.");
    }

    if (appointment.provider_id) {
      const paidAmount = await lockPaidAmountCents(conn, appointmentId);
      if (paidAmount != null) {
        await refundPayment(conn, appointmentId);
        await balanceOnRefund(conn, appointment.provider_id, paidAmount);
      }
      await failPendingPayment(conn, appointmentId);
    }
    await setAppointmentStatus(conn, appointmentId, "CANCELLED");
    await expireRecipients(conn, appointmentId);
    const recipients = await getAppointmentRecipientUsers(appointmentId, conn);
    for (const recipient of recipients) {
      await createAppointmentNotification(conn, {
        userId: recipient.provider_id,
        appointmentId,
        type: "appointment_cancelled",
        title: "Appointment cancelled",
        message: "The patient cancelled this appointment request.",
      });
    }
    return { providerId: appointment.provider_id, recipients };
  });

  io?.to(userRoom(patientId)).emit("appointment:request:cancelled", { appointmentId });
  for (const recipient of cancelled.recipients) {
    io?.to(providerRoom(recipient.provider_id)).emit("appointment:request:cancelled", { appointmentId });
  }
  if (cancelled.providerId) {
    io?.to(userRoom(cancelled.providerId)).emit("appointment:request:cancelled", { appointmentId });
  }
  return findBookingById(appointmentId);
}

export async function addMeetingLink({ appointmentId, providerId, meetingLink, io }) {
  const patientId = await transaction(async (conn) => {
    const appointment = await lockRequestAppointment(conn, appointmentId);
    if (!appointment || appointment.provider_id !== providerId || appointment.status !== "ACCEPTED" || fromDbVisit(appointment.service_type) !== "virtual") {
      throw new ApiError(404, "Accepted virtual appointment not found.");
    }
    const url = new URL(meetingLink);
    const isZoom = appointment.meeting_platform === "ZOOM";
    if (url.protocol !== "https:" ||
        (isZoom && !(url.hostname === "zoom.us" || url.hostname.endsWith(".zoom.us"))) ||
        (!isZoom && !(url.hostname === "meet.google.com" || url.hostname.endsWith(".meet.google.com")))) {
      throw new ApiError(400, "The meeting link must match the platform selected by the patient.");
    }
    await createAppointmentNotification(conn, {
      userId: appointment.patient_id,
      appointmentId,
      type: "appointment_meeting_ready",
      title: "Meeting link ready",
      message: "Your provider has added the meeting link for your virtual appointment.",
    });
    return appointment.patient_id;
  });
  const booking = await findBookingById(appointmentId);
  if (!booking) throw new ApiError(404, "Appointment not found.");
  const bookingWithMeetingLink = { ...booking, meetingUrl: meetingLink, meetingStatus: "ready" };
  io?.to(userRoom(patientId)).emit("appointment:meeting:ready", bookingWithMeetingLink);
  io?.to(userRoom(providerId)).emit("appointment:meeting:ready", bookingWithMeetingLink);
  return bookingWithMeetingLink;
}

export async function getAvailability(providerId) {
  return readProviderAvailability(providerId);
}

export async function getProviderLocation(providerId) {
  const location = await readProviderLocation(providerId);
  return {
    latitude: location ? Number(location.latitude) : null,
    longitude: location ? Number(location.longitude) : null,
    updatedAt: location?.updatedAt ?? null,
    coverageRadiusKm: env.booking.providerCoverageRadiusKm,
    locationMaxAgeMinutes: env.booking.locationMaxAgeMinutes,
  };
}

export async function saveAvailability(providerId, entries) {
  await transaction(async (conn) => {
    if (!(await providerProfileExists(conn, providerId))) throw new ApiError(404, "Provider profile not found.");
    await replaceProviderAvailability(conn, providerId, entries);
  });
  return readProviderAvailability(providerId);
}

export async function setProviderLocation(providerId, location, io) {
  const saved = await transaction((conn) => updateProviderLocation(conn, providerId, location));
  const payload = {
    providerId,
    latitude: Number(saved.latitude),
    longitude: Number(saved.longitude),
    updatedAt: saved.updatedAt,
  };
  let broadcastFailed = false;
  try {
    const patients = await listPatientsForProviderLocation(providerId);
    for (const patient of patients) {
      try {
        io?.to(userRoom(patient.patient_id)).emit("appointment:provider:location", payload);
      } catch (error) {
        broadcastFailed = true;
        console.error(`provider location broadcast failed for patient ${patient.patient_id}:`, error.message);
      }
    }
  } catch (error) {
    broadcastFailed = true;
    console.error("provider location recipients could not be loaded:", error.message);
  }
  return {
    latitude: payload.latitude,
    longitude: payload.longitude,
    updatedAt: payload.updatedAt,
    coverageRadiusKm: env.booking.providerCoverageRadiusKm,
    locationMaxAgeMinutes: env.booking.locationMaxAgeMinutes,
    broadcastFailed,
  };
}

export async function setProviderAvailabilityStatus(providerId, status, io) {
  await transaction((conn) => updateProviderAvailabilityStatus(conn, providerId, status));
  io?.to(providerRoom(providerId)).emit("provider:availability:update", status);
  return status;
}

export async function setSocketProviderOnline(providerId, isOnline) {
  return transaction((conn) => setProviderOnline(conn, providerId, isOnline));
}

export async function sweepExpiredAppointments(io) {
  const expired = await transaction((conn) => expireStaleRequests(conn));
  for (const appointment of expired) {
    io?.to(userRoom(appointment.patient_id)).emit("appointment:request:expired", { appointmentId: appointment.appointment_id });
    const recipients = await listRecipientsWithNames(appointment.appointment_id);
    for (const recipient of recipients) {
      io?.to(providerRoom(recipient.provider_id)).emit("appointment:request:expired", { appointmentId: appointment.appointment_id });
    }
    if (appointment.provider_id) {
      io?.to(providerRoom(appointment.provider_id)).emit("appointment:request:expired", { appointmentId: appointment.appointment_id });
    }
  }
  return expired.length;
}
