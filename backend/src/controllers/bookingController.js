/*
 * @feature: Booking Controller
 * @description: Appointment lifecycle on the Appointments table:
 *   patient requests (PENDING, with a response_deadline)
 *     -> provider accepts (ACCEPTED + PENDING payment)
 *        or rejects (IGNORED)  or the deadline passes (EXPIRED)
 *     -> provider optionally starts (IN_PROGRESS) and completes (COMPLETED;
 *        a Service_Validations row is REQUESTED, balance moves pending -> available)
 *     -> patient ACCEPTS the service (+ optional Ratings row) or REJECTS it with feedback.
 *   Patients may cancel while pending/accepted (an accepted booking's payment is REFUNDED).
 *   Every multi-table change runs in one transaction on locked rows.
 */
import { z } from "zod";
import { transaction } from "../config/database.js";
import { BOOKING, ROLES, canCompleteAppointment, canTransition, fromDbStatus, isProfessional, toDbStatus } from "../models/constants.js";
import {
  findBookingById, listBookings, lockAppointment, lockProvider, setStatus,
} from "../models/appointments.js";
import {
  balanceOnComplete,
  balanceOnRefund,
  createPendingPayment,
  failPendingPayment,
  lockPaidAmountCents,
  refundPayment,
} from "../models/payments.js";
import { insertRating, lockValidationStatus, requestValidation, respondToValidation } from "../models/validations.js";
import { bookingView, ok } from "../views/index.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { feeCentsForRole } from "../utils/pricing.js";
import { sweepExpiredAppointments, cancelAppointmentRequest } from "../services/appointmentService.js";

export const statusSchema = z.object({ status: z.enum(Object.values(BOOKING)) });
export const confirmSchema = z.object({
  rating: z.number().int().min(1).max(5).optional(),
  comment: z.string().max(1000).optional().default(""),
});
export const disputeSchema = z.object({ feedback: z.string().trim().min(1).max(1000) });

/*
 * @feature: List My Bookings
 * @description: GET /bookings?status=pending. Patients get their own appointments;
 *               providers get requests/assignments addressed to them.
 */
export const list = asyncHandler(async (req, res) => {
  await sweepExpiredAppointments(req.app.get("io"));
  const status = req.query.status ? String(req.query.status) : null;
  if (status && !Object.values(BOOKING).includes(status)) throw new ApiError(400, "unknown status filter");
  const bookings = await listBookings(req.user.role, req.user.id, status && toDbStatus(status));
  return ok(res, bookings.map(bookingView));
});

/** Locks :id and verifies the caller is the patient/provider on it (404 otherwise, so ids are not discoverable). */
async function loadOwned(conn, req) {
  const row = await lockAppointment(conn, Number(req.params.id));
  const ownerId = row && (isProfessional(req.user.role) ? row.provider_id : row.patient_id);
  if (!row || ownerId !== req.user.id) throw new ApiError(404, "booking not found");
  return row;
}

/*
 * @feature: Update Booking Status
 * @description: PATCH /bookings/:id/status. Enforces ownership and canTransition, then
 *               applies the money / validation side effects described at the top of this file.
 */
export const updateStatus = asyncHandler(async (req, res) => {
  const next = req.body.status;
  await sweepExpiredAppointments(req.app.get("io"));

  if (next === BOOKING.CANCELLED && req.user.role === ROLES.PATIENT) {
    return ok(res, bookingView(await cancelAppointmentRequest({
      appointmentId: Number(req.params.id),
      patientId: req.user.id,
      io: req.app.get("io"),
    })));
  }

  await transaction(async (conn) => {
    const row = await loadOwned(conn, req);
    const current = fromDbStatus(row.status);
    if (!canTransition(req.user.role, current, next)) {
      throw new ApiError(422, `this booking is ${current.replace("_", " ")} and cannot be changed to ${next.replace("_", " ")}`);
    }
    const paidAmount = next === BOOKING.COMPLETED
      ? await lockPaidAmountCents(conn, row.appointment_id)
      : null;
    if (next === BOOKING.COMPLETED && !canCompleteAppointment(req.user.role, paidAmount !== null)) {
      throw new ApiError(409, "The patient must complete payment before this appointment can be marked completed.");
    }
    await setStatus(conn, row.appointment_id, toDbStatus(next));

    if (next === BOOKING.ACCEPTED) {
      const pro = await findFee(conn, row.provider_id);
      await createPendingPayment(conn, { appointmentId: row.appointment_id, amountCents: pro });
    } else if (next === BOOKING.COMPLETED) {
      await requestValidation(conn, row.appointment_id);
      if (paidAmount != null) await balanceOnComplete(conn, row.provider_id, paidAmount);
    } else if (next === BOOKING.CANCELLED) {
      const paid = await lockPaidAmountCents(conn, row.appointment_id);
      if (paid != null) {
        await refundPayment(conn, row.appointment_id);
        await balanceOnRefund(conn, row.provider_id, paid);
      }
      await failPendingPayment(conn, row.appointment_id);
    }
  });
  return ok(res, bookingView(await findBookingById(Number(req.params.id))));
});

/** Fee charged when a provider accepts: the provider's role default (the schema stores no fee). */
async function findFee(conn, providerId) {
  const pro = await lockProvider(conn, providerId);
  return feeCentsForRole(pro.role);
}

/** Shared guard for the two patient responses to a completed service. */
async function loadCompletedForPatient(conn, req) {
  const row = await loadOwned(conn, req);
  if (fromDbStatus(row.status) !== BOOKING.COMPLETED) throw new ApiError(422, "only completed services can be confirmed");
  if ((await lockValidationStatus(conn, row.appointment_id)) === "ACCEPTED") throw new ApiError(409, "this service was already confirmed");
  return row;
}

/*
 * @feature: Service Confirmation & Review
 * @description: POST /bookings/:id/confirm (patients only). Marks the Service_Validations
 *               row ACCEPTED and, when a rating is given, inserts the Ratings row. The
 *               provider's average rating is computed from Ratings, so nothing else to update.
 */
export const confirm = asyncHandler(async (req, res) => {
  await transaction(async (conn) => {
    const row = await loadCompletedForPatient(conn, req);
    await respondToValidation(conn, row.appointment_id, "ACCEPTED", req.body.comment);
    if (req.body.rating) await insertRating(conn, row.appointment_id, req.body.rating, req.body.comment);
  });
  return ok(res, bookingView(await findBookingById(Number(req.params.id))));
});

/*
 * @feature: Dispute Service
 * @description: POST /bookings/:id/dispute (patients only). The patient rejects the
 *               provider's completion with written feedback (Service_Validations REJECTED).
 */
export const dispute = asyncHandler(async (req, res) => {
  await transaction(async (conn) => {
    const row = await loadCompletedForPatient(conn, req);
    await respondToValidation(conn, row.appointment_id, "REJECTED", req.body.feedback);
  });
  return ok(res, bookingView(await findBookingById(Number(req.params.id))));
});
