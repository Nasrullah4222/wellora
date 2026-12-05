import assert from "node:assert/strict";
import test from "node:test";
import { requestSchema, directRequestSchema, availabilitySchema, meetingSchema } from "../src/controllers/appointmentController.js";
import {
  haversineKm,
  isScheduleEligible,
  isWithinServiceRadius,
} from "../src/models/appointmentRequests.js";
import { canCompleteAppointment, ROLES } from "../src/models/constants.js";
import { createMeetingForAppointment } from "../src/services/meetingProvider.js";
import { parseLocal } from "../src/utils/helpers.js";

test("home appointment requires an address and valid coordinates", () => {
  const result = requestSchema.safeParse({
    providerType: "nurse",
    mode: "home",
    service: "Wound care",
    date: "2030-01-03",
    time: "10:00",
    serviceAddress: "1 Test Street",
    serviceLatitude: 91,
    serviceLongitude: 90,
  });
  assert.equal(result.success, false);
});

test("virtual doctor request requires a selected meeting platform", () => {
  const result = requestSchema.safeParse({
    providerType: "doctor",
    mode: "virtual",
    service: "General Physician",
    date: "2030-01-03",
    time: "10:00",
  });
  assert.equal(result.success, false);
});

test("direct doctor appointment requires a selected provider and supports in-person visits", () => {
  const result = directRequestSchema.safeParse({
    providerId: 12,
    mode: "in_person",
    service: "Follow-up consultation",
    date: "2030-01-03",
    time: "10:00",
  });
  assert.equal(result.success, true);
  assert.equal(directRequestSchema.safeParse({
    providerId: 0,
    mode: "in_person",
    service: "Follow-up consultation",
    date: "2030-01-03",
    time: "10:00",
  }).success, false);
});

test("appointment local times are interpreted in the submitted timezone", () => {
  const scheduledAt = parseLocal("2026-12-03", "11:30", "Asia/Dhaka");
  assert.equal(scheduledAt.toISO(), "2026-12-03T11:30:00.000+06:00");
});

test("nurses cannot submit a virtual appointment request", () => {
  const result = requestSchema.safeParse({
    providerType: "nurse",
    mode: "virtual",
    service: "Wound care",
    date: "2030-01-03",
    time: "10:00",
    meetingPlatform: "zoom",
  });
  assert.equal(result.success, false);
});

test("provider schedule rejects overlapping intervals for the same mode", () => {
  const result = availabilitySchema.safeParse({
    entries: [
      { dayOfWeek: 1, serviceMode: "home", startTime: "09:00", endTime: "12:00", timezone: "UTC" },
      { dayOfWeek: 1, serviceMode: "home", startTime: "11:00", endTime: "13:00", timezone: "UTC" },
    ],
  });
  assert.equal(result.success, false);
});

test("Haversine distance returns a useful home-service distance", () => {
  const distance = haversineKm(23.8103, 90.4125, 23.8103, 90.4225);
  assert.ok(distance > 1 && distance < 1.2);
});

test("home-service matching uses a circular radius boundary", () => {
  assert.equal(isWithinServiceRadius(23.8103, 90.4125, 23.8103, 90.4245, 1.25), true);
  assert.equal(isWithinServiceRadius(23.8103, 90.4125, 23.8103, 90.4255, 1.25), false);
});

test("providers without saved schedules can receive requests, while saved schedules constrain them", () => {
  assert.equal(isScheduleEligible(false, false), true);
  assert.equal(isScheduleEligible(true, false), false);
  assert.equal(isScheduleEligible(true, true), true);
});

test("doctors cannot complete appointments until payment is paid", () => {
  assert.equal(canCompleteAppointment(ROLES.DOCTOR, false), false);
  assert.equal(canCompleteAppointment(ROLES.DOCTOR, true), true);
  assert.equal(canCompleteAppointment(ROLES.NURSE, false), true);
});

test("meeting links must be secure and use a supported meeting host", () => {
  assert.equal(meetingSchema.safeParse({ meetingLink: "https://meet.google.com/abc-defg-hij" }).success, true);
  assert.equal(meetingSchema.safeParse({ meetingLink: "http://meet.google.com/abc-defg-hij" }).success, false);
  assert.equal(meetingSchema.safeParse({ meetingLink: "https://example.com/meeting" }).success, false);
});

test("meeting integration reports manual setup without inventing a URL", async () => {
  const meeting = await createMeetingForAppointment({ platform: "ZOOM", appointmentId: 1, scheduledAt: new Date() });
  assert.equal(meeting.status, "manual_required");
  assert.equal(meeting.meetingLink, null);
});
