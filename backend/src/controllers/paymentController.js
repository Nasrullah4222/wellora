/*
 * @feature: Payment Controller
 * @description: Read-only ledger for "Payments" (patients) and "Earnings"
 *               (professionals) with lifetime / this-month totals. Providers also get
 *               their Balances row (available / pending / total earnings).
 */
import { BOOKING, fromDbStatus, isProfessional } from "../models/constants.js";
import { lockAppointment } from "../models/appointments.js";
import { balanceOnAccept, getBalance, listPayments, markPendingPaymentPaid } from "../models/payments.js";
import { transaction } from "../config/database.js";
import { ok, paymentView } from "../views/index.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { nowLocal } from "../utils/helpers.js";
import { ApiError } from "../utils/ApiError.js";

const providerRoom = (id) => `provider:${id}`;

/*
 * @feature: Payment History
 * @description: GET /payments. Only PAID payments count toward the totals (REFUNDED ones are
 *               listed but not counted). "This month" is evaluated in the application time zone.
 */
export const list = asyncHandler(async (req, res) => {
  const payments = await listPayments(req.user.role, req.user.id);

  const monthStart = nowLocal().startOf("month").toMillis();
  let totalCents = 0;
  let thisMonthCents = 0;
  for (const p of payments) {
    if (p.status !== "paid") continue;
    totalCents += p.amountCents;
    if (new Date(p.createdAt).getTime() >= monthStart) thisMonthCents += p.amountCents;
  }
  const balance = isProfessional(req.user.role) ? { balance: await getBalance(req.user.id) } : {};
  return ok(res, { totalCents, thisMonthCents, count: payments.length, transactions: payments.map(paymentView), ...balance });
});

export const confirmDemo = asyncHandler(async (req, res) => {
  const appointmentId = Number(req.params.bookingId);
  if (!Number.isSafeInteger(appointmentId) || appointmentId < 1) {
    throw new ApiError(400, "invalid booking id");
  }

  const providerId = await transaction(async (conn) => {
    const appointment = await lockAppointment(conn, appointmentId);
    if (!appointment || appointment.patient_id !== req.user.id) {
      throw new ApiError(404, "payment not found");
    }
    if (fromDbStatus(appointment.status) !== BOOKING.ACCEPTED || !appointment.provider_id) {
      throw new ApiError(409, "only an accepted appointment can be paid");
    }

    const payment = await markPendingPaymentPaid(conn, appointmentId);
    if (!payment) throw new ApiError(409, "this payment is no longer pending");
    await balanceOnAccept(conn, payment.providerId, payment.amountCents);
    return payment.providerId;
  });

  req.app.get("io")?.to(providerRoom(providerId)).emit("appointment:payment:paid", { appointmentId });
  return ok(res, { status: "paid", method: "Manual (demo)" });
});
