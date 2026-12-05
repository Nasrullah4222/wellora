/*
 * @feature: HTTP Routing
 * @description: Wires middleware and controllers to URLs under /api/v1.
 *               Public: health, register, login (patients/professionals and administrators).
 *               Everything else needs a JWT and write actions are further restricted by role.
 */
import { Router } from "express";
import { authRequired, requireRoles } from "../middlewares/auth.js";
import { uploadSingleFile } from "../middlewares/upload.js";
import { validate } from "../middlewares/validate.js";
import { rateLimit } from "../middlewares/rateLimit.js";
import { ROLES } from "../models/constants.js";
import * as auth from "../controllers/authController.js";
import * as bookings from "../controllers/bookingController.js";
import * as appointments from "../controllers/appointmentController.js";
import * as dashboard from "../controllers/dashboardController.js";
import * as payments from "../controllers/paymentController.js";
import * as pros from "../controllers/professionalController.js";
import * as reports from "../controllers/reportController.js";
import * as smartPlanner from "../controllers/smartPlannerController.js";
import * as users from "../controllers/userController.js";

const router = Router();
const { PATIENT, NURSE, DOCTOR } = ROLES;
const CARE_ROLES = requireRoles(PATIENT, DOCTOR, NURSE); // admins have their own console; these screens are for care users
const PROVIDER_ROLES = requireRoles(DOCTOR, NURSE);

router.get("/health", (_req, res) => res.json({ status: "ok" }));
router.post("/auth/register", validate(auth.registerSchema, "please provide a valid name, email, role and a password of at least 8 characters"), auth.register);
router.post("/auth/login", validate(auth.loginSchema, "email and password are required"), auth.login);

router.use(authRequired);

router.get("/auth/me", auth.me);
router.put("/users/me", validate(users.profileSchema, "please check the highlighted profile fields"), users.updateMe);
router.get("/dashboard", dashboard.show);

// Directory (any signed-in user may browse)
router.get("/professionals", pros.list);
router.get("/professionals/:id", pros.get);
router.get("/professionals/:id/slots", pros.slots);

// Bookings
router.get("/bookings", CARE_ROLES, bookings.list);
router.post("/bookings", requireRoles(PATIENT), rateLimit({ limit: 5, keyPrefix: "booking-request" }), validate(appointments.requestSchema, "please complete all appointment details"), appointments.createRequest);
router.patch("/bookings/:id/status", CARE_ROLES, validate(bookings.statusSchema, "status is required"), bookings.updateStatus);
router.post("/bookings/:id/confirm", requireRoles(PATIENT), validate(bookings.confirmSchema, "rating must be between 1 and 5"), bookings.confirm);
router.post("/bookings/:id/dispute", requireRoles(PATIENT), validate(bookings.disputeSchema, "please describe what went wrong"), bookings.dispute);

router.post("/appointments/requests", requireRoles(PATIENT), rateLimit({ limit: 5, keyPrefix: "appointment-request" }), validate(appointments.requestSchema, "please complete all appointment details"), appointments.createRequest);
router.post("/appointments/direct", requireRoles(PATIENT), rateLimit({ limit: 5, keyPrefix: "direct-appointment" }), validate(appointments.directRequestSchema, "please complete all appointment details"), appointments.createDirect);
router.get("/appointments", CARE_ROLES, bookings.list);
router.get("/appointments/:id", CARE_ROLES, appointments.get);
router.post("/appointments/:id/accept", PROVIDER_ROLES, appointments.accept);
router.post("/appointments/:id/decline", PROVIDER_ROLES, appointments.decline);
router.post("/appointments/:id/cancel", requireRoles(PATIENT), appointments.cancel);
router.post("/appointments/:id/meeting", requireRoles(DOCTOR), validate(appointments.meetingSchema, "enter a valid Zoom or Google Meet URL"), appointments.setMeeting);

router.get("/providers/availability", PROVIDER_ROLES, appointments.getAvailability);
router.get("/providers/location", PROVIDER_ROLES, appointments.getProviderLocation);
router.put("/providers/availability", PROVIDER_ROLES, validate(appointments.availabilitySchema, "please provide a valid weekly schedule"), appointments.putAvailability);
router.put("/providers/location", PROVIDER_ROLES, rateLimit({ limit: 30, keyPrefix: "provider-location" }), validate(appointments.locationSchema, "provide valid location coordinates"), appointments.updateLocation);
router.put("/providers/availability/status", PROVIDER_ROLES, validate(appointments.providerStatusSchema, "provide valid online and availability status"), appointments.updateProviderStatus);

// Reports
router.get("/reports", CARE_ROLES, reports.list);
router.get("/reports/:id/download", CARE_ROLES, reports.download);
router.delete("/reports/:id", requireRoles(DOCTOR), reports.remove);
router.post("/reports", requireRoles(DOCTOR, NURSE), uploadSingleFile, reports.upload);
// Patient-only Smart Planner; the report must belong to the authenticated patient.
router.get("/smart-planner", requireRoles(PATIENT), smartPlanner.history);
router.post("/smart-planner/reports/:reportId/preview", requireRoles(PATIENT), rateLimit({ limit: 5, keyPrefix: "planner-preview" }), smartPlanner.previewReport);
router.post("/smart-planner/reports/:reportId/analyze", requireRoles(PATIENT), rateLimit({ limit: 3, keyPrefix: "planner-analysis" }), smartPlanner.analyze);
router.post("/smart-planner/analyses/:analysisId/plans", requireRoles(PATIENT), rateLimit({ limit: 3, keyPrefix: "planner-plan" }), smartPlanner.generatePlan);
router.patch("/smart-planner/plans/:planId/tasks/:taskId", requireRoles(PATIENT), smartPlanner.setTaskCompletion);
router.put("/smart-planner/plans/:planId/reflections/:day", requireRoles(PATIENT), smartPlanner.reflect);

// Payments & patients
router.get("/payments", CARE_ROLES, payments.list);
router.post("/payments/:bookingId/confirm-demo", requireRoles(PATIENT), payments.confirmDemo);
router.get("/patients", requireRoles(DOCTOR, NURSE), users.patients);

export default router;
