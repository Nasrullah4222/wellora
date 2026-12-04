import assert from "node:assert/strict";
import test from "node:test";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

test("deleting a report removes its Smart Planner analyses", {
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
  const { deleteReportById } = await import("../src/models/reports.js");
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const userIds = [];
  const serviceIds = [];
  const appointmentIds = [];
  const reportIds = [];

  async function createUser(role, name) {
    const { rows } = await exec(
      `INSERT INTO users (user_name, email, password_hash, role)
       VALUES ($1, $2, 'integration-test-only', $3::user_role)
       RETURNING user_id`,
      [name, `${name.toLowerCase().replace(/[^a-z]+/g, ".")}.${suffix}@test.invalid`, role.toUpperCase()],
    );
    const id = rows[0].user_id;
    userIds.push(id);
    if (role === "patient") await exec("INSERT INTO patients (user_id) VALUES ($1)", [id]);
    if (role === "doctor") {
      await exec(
        "INSERT INTO doctors (user_id, medical_license, specialization) VALUES ($1, $2, $3)",
        [id, `test-med-${id}-${suffix}`, "General practice"],
      );
    }
    return id;
  }

  try {
    await assertSchema();
    const patientId = await createUser("patient", `report-delete-patient-${suffix}`);
    const doctorId = await createUser("doctor", `report-delete-doctor-${suffix}`);
    const { rows: services } = await exec(
      "INSERT INTO services (service_name, service_type, duration_minutes) VALUES ($1, 'VIRTUAL', 30) RETURNING service_id",
      [`report-delete-service-${suffix}`],
    );
    const serviceId = services[0].service_id;
    serviceIds.push(serviceId);

    const { rows: appointments } = await exec(
      `INSERT INTO appointments (patient_id, provider_id, service_id, status, scheduled_at)
       VALUES ($1, $2, $3, 'ACCEPTED', NOW()) RETURNING appointment_id`,
      [patientId, doctorId, serviceId],
    );
    const appointmentId = appointments[0].appointment_id;
    appointmentIds.push(appointmentId);

    const { rows: reports } = await exec(
      `INSERT INTO reports (appointment_id, report_title, file_name, file_path)
       VALUES ($1, 'Deletion test report', 'test.pdf', 'report-deletion-test.pdf')
       RETURNING report_id`,
      [appointmentId],
    );
    const reportId = reports[0].report_id;
    reportIds.push(reportId);
    await exec(
      "INSERT INTO ai_analyses (report_id, file_name, file_path) VALUES ($1, 'test.pdf', 'report-deletion-test.pdf')",
      [reportId],
    );

    assert.equal(await deleteReportById(reportId), true);
    assert.equal((await query("SELECT report_id FROM reports WHERE report_id = $1", [reportId])).length, 0);
    assert.equal((await query("SELECT analysis_id FROM ai_analyses WHERE report_id = $1", [reportId])).length, 0);
    assert.equal(await deleteReportById(reportId), false);
  } finally {
    try {
      await transaction(async (client) => {
        if (reportIds.length) {
          await exec("DELETE FROM ai_analyses WHERE report_id = ANY($1::bigint[])", [reportIds], client);
          await exec("DELETE FROM reports WHERE report_id = ANY($1::bigint[])", [reportIds], client);
        }
        if (appointmentIds.length) {
          await exec("DELETE FROM appointments WHERE appointment_id = ANY($1::bigint[])", [appointmentIds], client);
        }
        if (serviceIds.length) {
          await exec("DELETE FROM services WHERE service_id = ANY($1::integer[])", [serviceIds], client);
        }
        if (userIds.length) {
          await exec("DELETE FROM users WHERE user_id = ANY($1::integer[])", [userIds], client);
        }
      });
    } finally {
      await pool.end();
    }
  }
});
