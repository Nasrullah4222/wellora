/*
 * @feature: Booking API Service
 * @description: All HTTP calls for appointments: list, create, status changes,
 *               patient confirmation/review and free-slot lookup.
 */
import { api, unwrap } from "@/shared/lib/api";
import { appointmentService } from "@/features/appointments/services/appointmentService";
export const bookingService = {
  list: (status) => unwrap(api.get("/appointments", { params: status ? { status } : {} })),
  create: (input) => appointmentService.create(input),
  createDirect: (input) => appointmentService.createDirect(input),
  updateStatus: (id, status) => unwrap(api.patch(`/bookings/${id}/status`, { status })),
  accept: (id) => appointmentService.accept(id),
  decline: (id) => appointmentService.decline(id),
  cancel: (id) => appointmentService.cancel(id),
  confirm: (id, rating, comment) => unwrap(api.post(`/bookings/${id}/confirm`, { rating, comment })),
  slots: (professionalId, date) => unwrap(api.get(`/professionals/${professionalId}/slots`, { params: { date } })),
};
