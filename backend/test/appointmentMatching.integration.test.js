import assert from "node:assert/strict";
import test from "node:test";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

test("provider matching and schedules against PostgreSQL schema", {
  skip: testDatabaseUrl ? false : "Set TEST_DATABASE_URL to a dedicated database loaded from database/schema.sql.",
}, async () => {
  const databaseUrl = new URL(testDatabaseUrl);
  process.env.DB_HOST = databaseUrl.hostname;
  process.env.DB_PORT = databaseUrl.port || "5432";
  process.env.DB_USER = decodeURIComponent(databaseUrl.username);
  process.env.DB_PASSWORD = decodeURIComponent(databaseUrl.password);
  process.env.DB_NAME = decodeURIComponent(databaseUrl.pathname.slice(1));
  process.env.DB_SSL = databaseUrl.searchParams.get("sslmode") === "require" ? "true" : "false";

  const { assertSchema, exec, pool, query, transaction } = await import("../src/config/database.js");
  const { findMatchingProviders, hasScheduleConflict, haversineKm, isProviderScheduled } =
    await import("../src/models/appointmentRequests.js");
  const { createAppointmentRequest } = await import("../src/services/appointmentService.js");
  const userIds = [];
  const patientIds = [];
  const serviceIds = [];
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  async function createUser(role, name) {
    const { rows } = await exec(
      `INSERT INTO users (user_name, email, password_hash, role)
       VALUES ($1, $2, 'integration-test-only', $3::user_role)
       RETURNING user_id`,
      [name, `${name.toLowerCase().replace(/[^a-z]+/g, ".")}.${suffix}@test.invalid`, role.toUpperCase()],
    );
    userIds.push(rows[0].user_id);
    if (role === "patient") {
      await exec("INSERT INTO patients (user_id) VALUES ($1)", [rows[0].user_id]);
      patientIds.push(rows[0].user_id);
    }
    return rows[0].user_id;
  }

  async function createProvider({
    role,
    name,
    specialty,
    latitude,
    longitude,
    online = true,
    available = true,
    locationAgeMinutes = 0,
    updatedAgeMinutes = 0,
  }) {
    const id = await createUser(role, name);
    if (role === "doctor") {
      await exec(
        "INSERT INTO doctors (user_id, medical_license, specialization) VALUES ($1, $2, $3)",
        [id, `test-med-${id}-${suffix}`, specialty],
      );
    } else {
      await exec(
        "INSERT INTO nurses (user_id, nursing_license, qualification) VALUES ($1, $2, $3)",
        [id, `test-nurse-${id}-${suffix}`, specialty],
      );
    }
    await exec(
      `INSERT INTO user_live_status
         (user_id, latitude, longitude, is_online, is_available, last_location_update, updated_at)
       VALUES ($1, $2, $3, $4, $5,
               CASE WHEN $2::numeric IS NULL THEN NULL ELSE NOW() - ($6::integer * INTERVAL '1 minute') END,
               NOW() - ($7::integer * INTERVAL '1 minute'))`,
      [id, latitude ?? null, longitude ?? null, online, available, locationAgeMinutes, updatedAgeMinutes],
    );
    return id;
  }

  async function createService(name, type) {
    const { rows } = await exec(
      "INSERT INTO services (service_name, service_type, duration_minutes) VALUES ($1, $2, 30) RETURNING service_id",
      [name, type],
    );
    serviceIds.push(rows[0].service_id);
    return rows[0].service_id;
  }

  async function createSchedule(providerId, mode, dayOfWeek) {
    await exec(
      `INSERT INTO provider_availability
         (provider_id, day_of_week, start_time, end_time, slot_interval_minutes,
          timezone_name, service_mode, is_active)
       VALUES ($1, $2, '09:00', '12:00', 30, 'UTC', $3, true)`,
      [providerId, dayOfWeek, mode.toUpperCase()],
    );
  }

  try {
    await assertSchema();
    const patientId = await createUser("patient", `integration-patient-${suffix}`);
    const homeServiceId = await createService("Cardiologist", "HOME_SERVICE");
    const virtualServiceId = await createService("Cardiologist", "VIRTUAL");
    const directRequestServiceId = await createService("New health concern", "IN_PERSON");
    const scheduledAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    scheduledAt.setUTCHours(10, 0, 0, 0);
    const dayOfWeek = scheduledAt.getUTCDay() || 7;
    const longitudeAtBoundary = (1.25 / 6371.0088) * (180 / Math.PI);

    const doctorInside = await createProvider({
      role: "doctor", name: `inside-doctor-${suffix}`, specialty: "Cardiology", latitude: 0, longitude: 0.01,
    });
    const doctorOutside = await createProvider({
      role: "doctor", name: `outside-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: 0.02,
    });
    const doctorBoundary = await createProvider({
      role: "doctor", name: `boundary-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: longitudeAtBoundary,
    });
    const doctorStale = await createProvider({
      role: "doctor", name: `stale-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: 0.005, locationAgeMinutes: 60,
    });
    const doctorOldStatusRecentLocation = await createProvider({
      role: "doctor", name: `old-status-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: 0.005, updatedAgeMinutes: 60,
    });
    const doctorMissing = await createProvider({
      role: "doctor", name: `missing-doctor-${suffix}`, specialty: "Cardiologist",
    });
    const doctorUnavailable = await createProvider({
      role: "doctor", name: `unavailable-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: 0.005, available: false,
    });
    const virtualOnlyDoctor = await createProvider({
      role: "doctor", name: `virtual-only-doctor-${suffix}`, specialty: "Cardiologist",
    });
    const doctorWithoutSchedule = await createProvider({
      role: "doctor", name: `unscheduled-doctor-${suffix}`, specialty: "Cardiologist", latitude: 0, longitude: 0.005,
    });
    const nurseInside = await createProvider({
      role: "nurse", name: `inside-nurse-${suffix}`, specialty: "Wound care", latitude: 0, longitude: 0.01,
    });
    const nurseOutside = await createProvider({
      role: "nurse", name: `outside-nurse-${suffix}`, specialty: "Wound care", latitude: 0, longitude: 0.02,
    });

    await createSchedule(doctorInside, "home", dayOfWeek);
    await createSchedule(virtualOnlyDoctor, "virtual", dayOfWeek);
    await createSchedule(nurseInside, "home", dayOfWeek);

    const matchingDoctors = await findMatchingProviders(pool, {
      role: "doctor", service: "Cardiologist", mode: "home", latitude: 0, longitude: 0,
      radiusKm: 1.25, locationMaxAgeMinutes: 15,
    });
    const doctorIds = matchingDoctors.map(({ id }) => id);
    assert.ok(doctorIds.includes(doctorInside), "doctor using Cardiology matches Cardiologist");
    assert.ok(doctorIds.includes(doctorBoundary), "exact-radius provider is included");
    assert.ok(doctorIds.includes(doctorOldStatusRecentLocation), "home matching uses location freshness, not presence updated_at");
    assert.ok(!doctorIds.includes(doctorOutside), "provider outside the radius is excluded");
    assert.ok(!doctorIds.includes(doctorStale), "stale location is excluded");
    assert.ok(!doctorIds.includes(doctorMissing), "missing location is excluded");
    assert.ok(!doctorIds.includes(doctorUnavailable), "online but unavailable provider is excluded");

    const matchingNurses = await findMatchingProviders(pool, {
      role: "nurse", service: "Wound care", mode: "home", latitude: 0, longitude: 0,
      radiusKm: 1.25, locationMaxAgeMinutes: 15,
    });
    const nurseIds = matchingNurses.map(({ id }) => id);
    assert.ok(nurseIds.includes(nurseInside));
    assert.ok(!nurseIds.includes(nurseOutside));

    assert.equal(await isProviderScheduled(pool, {
      providerId: doctorInside, scheduledAt, durationMinutes: 30, mode: "home",
    }), true);
    assert.equal(await isProviderScheduled(pool, {
      providerId: nurseInside, scheduledAt, durationMinutes: 30, mode: "home",
    }), true);
    assert.equal(await isProviderScheduled(pool, {
      providerId: virtualOnlyDoctor, scheduledAt, durationMinutes: 30, mode: "home",
    }), false);
    assert.equal(await isProviderScheduled(pool, {
      providerId: virtualOnlyDoctor, scheduledAt, durationMinutes: 30, mode: "virtual",
    }), true);
    assert.equal(await isProviderScheduled(pool, {
      providerId: virtualOnlyDoctor, scheduledAt, durationMinutes: 30, mode: "in_person",
    }), true);
    assert.equal(await isProviderScheduled(pool, {
      providerId: doctorWithoutSchedule, scheduledAt, durationMinutes: 30, mode: "home",
    }), true);

    const virtualDoctors = await findMatchingProviders(pool, {
      role: "doctor", service: "Cardiologist", mode: "virtual", latitude: null, longitude: null,
      radiusKm: 1.25, locationMaxAgeMinutes: 15,
    });
    assert.ok(virtualDoctors.some(({ id }) => id === virtualOnlyDoctor), "virtual doctor matching remains available without location");

    const virtualBooking = await createAppointmentRequest({
      patientId,
      input: {
        providerType: "doctor",
        mode: "virtual",
        service: "Cardiologist",
        scheduledAt,
        meetingPlatform: "zoom",
        isEmergency: false,
      },
    });
    assert.equal(virtualBooking.visitType, "virtual", "virtual doctor booking remains functional");
    assert.equal(virtualBooking.status, "pending");

    const directBooking = await createAppointmentRequest({
      patientId,
      input: {
        providerType: "doctor",
        providerId: virtualOnlyDoctor,
        mode: "in_person",
        service: "New health concern",
        scheduledAt,
        isEmergency: false,
      },
    });
    const directRecipients = await query(
      "SELECT provider_id FROM appointment_recipients WHERE appointment_id = $1 ORDER BY provider_id",
      [directBooking.id],
    );
    assert.deepEqual(directRecipients.map(({ provider_id }) => provider_id), [virtualOnlyDoctor]);

    await assert.rejects(
      createAppointmentRequest({
        patientId,
        input: {
          providerType: "doctor",
          providerId: doctorUnavailable,
          mode: "in_person",
          service: "New health concern",
          scheduledAt,
          isEmergency: false,
        },
      }),
      /not currently receiving requests or is unavailable/,
    );

    await exec(
      `INSERT INTO appointments (patient_id, provider_id, service_id, status, scheduled_at)
       VALUES ($1, $2, $3, 'ACCEPTED', $4)`,
      [patientId, doctorInside, homeServiceId, scheduledAt],
    );
    assert.equal(await hasScheduleConflict(pool, {
      providerId: doctorInside, scheduledAt, durationMinutes: 30,
    }), true);
    assert.equal(haversineKm(0, 0, 0, longitudeAtBoundary), 1.25);
    assert.ok(virtualServiceId);
    assert.ok(directRequestServiceId);
  } finally {
    try {
      await transaction(async (conn) => {
        if (patientIds.length || userIds.length) {
          await exec(
            "DELETE FROM appointments WHERE patient_id = ANY($1::integer[]) OR provider_id = ANY($2::integer[])",
            [patientIds, userIds],
            conn,
          );
        }
        if (serviceIds.length) await exec("DELETE FROM services WHERE service_id = ANY($1::integer[])", [serviceIds], conn);
        if (userIds.length) await exec("DELETE FROM users WHERE user_id = ANY($1::integer[])", [userIds], conn);
      });
    } finally {
      await pool.end();
    }
  }
});
