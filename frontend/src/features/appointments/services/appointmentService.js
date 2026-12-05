import { api, unwrap } from "@/shared/lib/api";

export const appointmentService = {
  create: (input) => unwrap(api.post("/appointments/requests", input)),
  createDirect: (input) => unwrap(api.post("/appointments/direct", input)),
  get: (id) => unwrap(api.get(`/appointments/${id}`)),
  list: (status) => unwrap(api.get("/appointments", { params: status ? { status } : {} })),
  cancel: (id) => unwrap(api.post(`/appointments/${id}/cancel`)),
  accept: (id) => unwrap(api.post(`/appointments/${id}/accept`)),
  decline: (id) => unwrap(api.post(`/appointments/${id}/decline`)),
  setMeeting: (id, meetingLink) => unwrap(api.post(`/appointments/${id}/meeting`, { meetingLink })),
  availability: () => unwrap(api.get("/providers/availability")),
  getProviderLocation: () => unwrap(api.get("/providers/location")),
  saveAvailability: (entries) => unwrap(api.put("/providers/availability", { entries })),
  updateLocation: (location) => unwrap(api.put("/providers/location", location)),
  updateStatus: (status) => unwrap(api.put("/providers/availability/status", status)),
};
