import "dotenv/config";
import { DateTime } from "luxon";
import { io as createSocket } from "socket.io-client";

const BASE = process.env.API_URL ?? "http://localhost:8080/api/v1";
const ORIGIN = new URL(BASE).origin;
const timezone = process.env.APP_TIMEZONE ?? "UTC";
const required = ["TEST_PATIENT_EMAIL", "TEST_PATIENT_PASSWORD", "TEST_DOCTOR_ONE_EMAIL", "TEST_DOCTOR_ONE_PASSWORD", "TEST_DOCTOR_TWO_EMAIL", "TEST_DOCTOR_TWO_PASSWORD", "TEST_SPECIALTY"];

for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is required; run this only against an isolated appointment test database.`);
}

async function call(method, path, { token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json();
  return { status: response.status, data: json.data, error: json.error };
}

async function login(email, password) {
  const result = await call("POST", "/auth/login", { body: { email, password } });
  if (result.status !== 200) throw new Error(`Test account login failed (${result.status}).`);
  return result.data.token;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const socket = createSocket(ORIGIN, { auth: { token }, reconnection: false, timeout: 5000 });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", () => {
      socket.disconnect();
      reject(new Error("Socket authentication or connection failed."));
    });
  });
}

function waitFor(socket, event, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for ${event}.`));
    }, timeout);
    const onEvent = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, onEvent);
  });
}

function check(name, passed) {
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}`);
  if (!passed) throw new Error(`Appointment smoke check failed: ${name}`);
}

const patientToken = await login(process.env.TEST_PATIENT_EMAIL, process.env.TEST_PATIENT_PASSWORD);
const firstToken = await login(process.env.TEST_DOCTOR_ONE_EMAIL, process.env.TEST_DOCTOR_ONE_PASSWORD);
const secondToken = await login(process.env.TEST_DOCTOR_TWO_EMAIL, process.env.TEST_DOCTOR_TWO_PASSWORD);
const [patientMe, firstMe, secondMe] = await Promise.all([
  call("GET", "/auth/me", { token: patientToken }),
  call("GET", "/auth/me", { token: firstToken }),
  call("GET", "/auth/me", { token: secondToken }),
]);
check("test accounts have patient and distinct doctor roles", patientMe.data.role === "patient" &&
  firstMe.data.role === "doctor" && secondMe.data.role === "doctor" && firstMe.data.id !== secondMe.data.id);

const scheduled = DateTime.now().setZone(timezone).plus({ days: 14 }).set({ hour: 10, minute: 0, second: 0, millisecond: 0 });
const availability = [{
  dayOfWeek: scheduled.weekday,
  serviceMode: "virtual",
  startTime: "09:00",
  endTime: "17:00",
  slotIntervalMinutes: 30,
  timezone,
  isActive: true,
}];
for (const token of [firstToken, secondToken]) {
  const schedule = await call("PUT", "/providers/availability", { token, body: { entries: availability } });
  const status = await call("PUT", "/providers/availability/status", {
    token,
    body: { isOnline: true, isAvailable: true },
  });
  check("doctor schedule and online availability saved", schedule.status === 200 && status.status === 200);
}

const sockets = await Promise.all([patientToken, firstToken, secondToken].map(connect));
try {
  const searching = waitFor(sockets[0], "appointment:searching");
  const firstRequest = waitFor(sockets[1], "appointment:request:new");
  const secondRequest = waitFor(sockets[2], "appointment:request:new");
  const created = await call("POST", "/appointments/requests", {
    token: patientToken,
    body: {
      providerType: "doctor",
      mode: "virtual",
      service: process.env.TEST_SPECIALTY,
      date: scheduled.toFormat("yyyy-MM-dd"),
      time: "10:00",
      meetingPlatform: "zoom",
    },
  });
  check("one provider-less request created", created.status === 201 && created.data.professional === null);
  const [patientSearching, firstIncoming, secondIncoming] = await Promise.all([searching, firstRequest, secondRequest]);
  check("private socket rooms receive the same appointment", patientSearching.id === created.data.id &&
    firstIncoming.id === created.data.id && secondIncoming.id === created.data.id);

  const assigned = waitFor(sockets[0], "appointment:provider:assigned");
  const accepts = await Promise.all([
    call("POST", `/appointments/${created.data.id}/accept`, { token: firstToken }),
    call("POST", `/appointments/${created.data.id}/accept`, { token: secondToken }),
  ]);
  const winners = accepts.filter((result) => result.status === 200);
  const losers = accepts.filter((result) => result.status === 409);
  check("concurrent acceptance has exactly one winner", winners.length === 1 && losers.length === 1);
  const assignedEvent = await assigned;
  check("patient receives assignment over Socket.IO", assignedEvent.id === created.data.id && assignedEvent.status === "accepted");

  const appointment = await call("GET", `/appointments/${created.data.id}`, { token: patientToken });
  check("patient sees the single assigned provider", appointment.status === 200 &&
    appointment.data.status === "accepted" && [firstMe.data.id, secondMe.data.id].includes(appointment.data.professional.id));
  const providerToken = appointment.data.professional.id === firstMe.data.id ? firstToken : secondToken;
  const payments = await call("GET", "/payments", { token: providerToken });
  const appointmentPayments = payments.data.transactions.filter((payment) => payment.bookingId === created.data.id);
  check("assignment creates exactly one payment", appointmentPayments.length === 1);
} finally {
  for (const socket of sockets) socket.disconnect();
  await Promise.all([firstToken, secondToken].map((token) =>
    call("PUT", "/providers/availability/status", { token, body: { isOnline: false, isAvailable: false } }),
  ));
}

console.log("\nAPPOINTMENT SMOKE CHECKS PASSED");
