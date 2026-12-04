import { exec, query } from "../config/database.js";
import { likeEscape } from "../utils/helpers.js";

const DEGREE_KM = 111.045;

function normalizedSpecialty(value) {
  return String(value).trim().toLowerCase().replace(/(?:ist|y)$/, "");
}

function specialtyMatches(specialty, service) {
  if (!specialty) return false;
  return String(specialty).toLowerCase().includes(String(service).toLowerCase()) ||
    normalizedSpecialty(specialty) === normalizedSpecialty(service);
}

export async function findMatchingProviders(conn, { role, service, mode, latitude, longitude, radiusKm, locationMaxAgeMinutes }) {
  const isDoctor = role === "doctor";
  const specialtyJoin = isDoctor ? "JOIN Doctors profile ON profile.user_id = u.user_id" : "JOIN Nurses profile ON profile.user_id = u.user_id";
  const specialtyColumn = isDoctor ? "profile.specialization" : "profile.qualification";
  const params = [role.toUpperCase(), `%${likeEscape(service)}%`, locationMaxAgeMinutes, normalizedSpecialty(service)];
  const where = [
    "u.role = $1::user_role",
    "COALESCE(ls.is_online, false) = true",
    "COALESCE(ls.is_available, false) = true",
    mode === "virtual" ? "ls.updated_at >= NOW() - make_interval(mins => $3::integer)" : "TRUE",
    isDoctor
      ? `(${specialtyColumn} ILIKE $2 OR regexp_replace(lower(${specialtyColumn}), '(ist|y)$', '') = $4)`
      : "$2::text IS NOT NULL",
  ];

  if (mode === "home") {
    const latDelta = radiusKm / DEGREE_KM;
    const lonDelta = Math.min(180, radiusKm / (DEGREE_KM * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01)));
    params.push(latitude, longitude, latDelta, lonDelta);
    where.push(
      "ls.last_location_update >= NOW() - make_interval(mins => $3::integer)",
      "ls.latitude IS NOT NULL AND ls.longitude IS NOT NULL",
      "ls.latitude BETWEEN $5::numeric - $7::numeric AND $5::numeric + $7::numeric",
      "ls.longitude BETWEEN $6::numeric - $8::numeric AND $6::numeric + $8::numeric",
    );
  }
  const rows = await query(
    `SELECT u.user_id AS id, u.user_name AS name, u.role,
            ${specialtyColumn} AS specialty, ls.latitude, ls.longitude, ls.last_location_update
       FROM users u
       ${specialtyJoin}
       JOIN user_live_status ls ON ls.user_id = u.user_id
      WHERE ${where.join(" AND ")}
      ORDER BY u.user_id`,
    params,
    conn,
  );
  if (mode !== "home") return rows;

  return rows
    .map((provider) => ({
      ...provider,
      distanceKm: haversineKm(latitude, longitude, Number(provider.latitude), Number(provider.longitude)),
    }))
    .filter((provider) => isWithinServiceRadius(
      latitude,
      longitude,
      Number(provider.latitude),
      Number(provider.longitude),
      radiusKm,
    ))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export async function getProviderMatchingFunnel(conn, {
  role,
  service,
  mode,
  latitude,
  longitude,
  radiusKm,
  locationMaxAgeMinutes,
  scheduledAt,
  durationMinutes,
}) {
  const rows = await query(
    `SELECT u.user_id, u.role, d.user_id IS NOT NULL AS has_doctor_profile,
            n.user_id IS NOT NULL AS has_nurse_profile, d.specialization, n.qualification,
            ls.is_online, ls.is_available, ls.latitude, ls.longitude,
            ls.last_location_update, ls.updated_at
       FROM users u
       LEFT JOIN doctors d ON d.user_id = u.user_id
       LEFT JOIN nurses n ON n.user_id = u.user_id
       LEFT JOIN user_live_status ls ON ls.user_id = u.user_id
      WHERE u.role IN ('DOCTOR', 'NURSE')`,
    [],
    conn,
  );
  const roleRows = rows.filter((row) => row.role.toLowerCase() === role);
  const serviceRows = role === "doctor"
    ? roleRows.filter((row) => row.has_doctor_profile && specialtyMatches(row.specialization, service))
    : roleRows.filter((row) => row.has_nurse_profile);
  const onlineRows = serviceRows.filter((row) => row.is_online === true);
  const availableRows = onlineRows.filter((row) => row.is_available === true);
  const freshRows = availableRows.filter((row) => {
    const updatedAt = mode === "home" ? row.last_location_update : row.updated_at;
    return updatedAt != null && Date.now() - new Date(updatedAt).getTime() <= locationMaxAgeMinutes * 60_000 &&
      (mode !== "home" || (row.latitude != null && row.longitude != null));
  });
  let boxRows = freshRows;
  let radiusRows = freshRows;
  if (mode === "home") {
    const latDelta = radiusKm / DEGREE_KM;
    const lonDelta = Math.min(180, radiusKm / (DEGREE_KM * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01)));
    boxRows = freshRows.filter((row) =>
      Math.abs(Number(row.latitude) - latitude) <= latDelta &&
      Math.abs(Number(row.longitude) - longitude) <= lonDelta);
    radiusRows = boxRows.filter((row) => isWithinServiceRadius(
      latitude,
      longitude,
      Number(row.latitude),
      Number(row.longitude),
      radiusKm,
    ));
  }

  const scheduleRows = [];
  for (const row of radiusRows) {
    if (await isProviderScheduled(conn, {
      providerId: row.user_id,
      scheduledAt,
      durationMinutes,
      mode,
    })) scheduleRows.push(row);
  }
  const conflictFreeRows = [];
  for (const row of scheduleRows) {
    if (!(await hasScheduleConflict(conn, {
      providerId: row.user_id,
      scheduledAt,
      durationMinutes,
    }))) conflictFreeRows.push(row);
  }
  return {
    doctors: rows.filter((row) => row.role === "DOCTOR").length,
    nurses: rows.filter((row) => row.role === "NURSE").length,
    serviceMatched: serviceRows.length,
    online: onlineRows.length,
    available: availableRows.length,
    freshLocation: freshRows.length,
    inBoundingBox: boxRows.length,
    withinRadius: radiusRows.length,
    schedulePassing: scheduleRows.length,
    conflictFree: conflictFreeRows.length,
    final: conflictFreeRows.length,
  };
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const value =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function isWithinServiceRadius(latitude, longitude, providerLatitude, providerLongitude, radiusKm) {
  return haversineKm(latitude, longitude, providerLatitude, providerLongitude) <= radiusKm;
}

export function isScheduleEligible(hasConfiguredSchedule, hasMatchingSlot) {
  return !hasConfiguredSchedule || hasMatchingSlot;
}

export async function isProviderScheduled(conn, { providerId, scheduledAt, durationMinutes, mode }) {
  const scheduleMode = mode === "in_person" ? "virtual" : mode;
  const rows = await query(
    `SELECT
       EXISTS (
         SELECT 1
           FROM provider_availability configured
          WHERE configured.provider_id = $1
            AND (configured.service_mode = $4 OR $4 = 'HOME')
            AND configured.is_active = true
       ) AS has_configured_schedule,
       EXISTS (
         SELECT 1
           FROM provider_availability av
          WHERE av.provider_id = $1
            AND av.service_mode = $4
            AND av.is_active = true
            AND (av.effective_from IS NULL OR av.effective_from <= ($2::timestamptz AT TIME ZONE av.timezone_name)::date)
            AND (av.effective_until IS NULL OR av.effective_until >= ($2::timestamptz AT TIME ZONE av.timezone_name)::date)
            AND av.day_of_week = EXTRACT(ISODOW FROM ($2::timestamptz AT TIME ZONE av.timezone_name))
            AND ($2::timestamptz AT TIME ZONE av.timezone_name)::time >= av.start_time
            AND (($2::timestamptz AT TIME ZONE av.timezone_name)::time + ($3::integer * INTERVAL '1 minute')) <= av.end_time
            AND MOD(
              EXTRACT(EPOCH FROM (($2::timestamptz AT TIME ZONE av.timezone_name)::time - av.start_time)),
              av.slot_interval_minutes * 60
            ) = 0
       ) AS has_matching_slot`,
    [providerId, scheduledAt, durationMinutes, scheduleMode.toUpperCase()],
    conn,
  );
  const schedule = rows[0];
  return isScheduleEligible(schedule?.has_configured_schedule === true, schedule?.has_matching_slot === true);
}

export async function getServiceDuration(conn, serviceId) {
  const rows = await query("SELECT duration_minutes FROM services WHERE service_id = $1", [serviceId], conn);
  return Number(rows[0]?.duration_minutes ?? 30);
}

export async function hasScheduleConflict(conn, { providerId, scheduledAt, durationMinutes }) {
  const rows = await query(
    `SELECT 1
       FROM appointments a
       JOIN services s ON s.service_id = a.service_id
      WHERE a.provider_id = $1
        AND a.status = ANY($4::appointment_status[])
        AND a.scheduled_at < $2::timestamptz + ($3::integer * INTERVAL '1 minute')
        AND a.scheduled_at + (s.duration_minutes * INTERVAL '1 minute') > $2::timestamptz
      LIMIT 1`,
    [providerId, scheduledAt, durationMinutes, ["ACCEPTED", "IN_PROGRESS"]],
    conn,
  );
  return rows.length > 0;
}

export async function createRecipient(conn, appointmentId, providerId) {
  await exec(
    `INSERT INTO appointment_recipients (appointment_id, provider_id, status, notified_at)
     VALUES ($1, $2, 'NOTIFIED', NOW())
     ON CONFLICT (appointment_id, provider_id) DO NOTHING`,
    [appointmentId, providerId],
    conn,
  );
}

export async function insertRequestAppointment(conn, appointment) {
  const { rows } = await exec(
    `INSERT INTO appointments
       (patient_id, provider_id, service_id, service_address, service_latitude,
        service_longitude, meeting_platform, is_emergency, status, requested_at,
        response_deadline, scheduled_at)
     VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, 'PENDING', NOW(), $8, $9)
     RETURNING appointment_id`,
    [
      appointment.patientId,
      appointment.serviceId,
      appointment.serviceAddress,
      appointment.latitude,
      appointment.longitude,
      appointment.meetingPlatform,
      appointment.isEmergency,
      appointment.responseDeadline,
      appointment.scheduledAt,
    ],
    conn,
  );
  return rows[0].appointment_id;
}

export async function lockRequestAppointment(conn, appointmentId) {
  const rows = await query(
    `SELECT a.appointment_id, a.patient_id, a.provider_id, a.service_id, a.status,
            a.service_address, a.service_latitude, a.service_longitude,
            a.meeting_platform, a.scheduled_at, a.response_deadline,
            s.service_name, s.service_type, s.duration_minutes
       FROM appointments a
       JOIN services s ON s.service_id = a.service_id
      WHERE a.appointment_id = $1
      FOR UPDATE OF a`,
    [appointmentId],
    conn,
  );
  return rows[0] ?? null;
}

export async function hasRecipient(conn, appointmentId, providerId) {
  const rows = await query(
    `SELECT status FROM appointment_recipients
      WHERE appointment_id = $1 AND provider_id = $2
      FOR UPDATE`,
    [appointmentId, providerId],
    conn,
  );
  return rows[0] ?? null;
}

export async function assignAppointment(conn, appointmentId, providerId) {
  const { rows } = await exec(
    `UPDATE appointments
        SET provider_id = $1, status = 'ACCEPTED', accepted_at = NOW()
      WHERE appointment_id = $2
        AND provider_id IS NULL
        AND status = 'PENDING'
        AND response_deadline > NOW()
      RETURNING appointment_id`,
    [providerId, appointmentId],
    conn,
  );
  return rows[0] ?? null;
}

export async function expireOtherRecipients(conn, appointmentId, winnerId) {
  await exec(
    `UPDATE appointment_recipients
        SET status = 'EXPIRED', responded_at = NOW()
      WHERE appointment_id = $1 AND provider_id <> $2
        AND status IN ('NOTIFIED', 'VIEWED')`,
    [appointmentId, winnerId],
    conn,
  );
}

export async function markAppointmentExpired(conn, appointmentId) {
  const { rows } = await exec(
    `UPDATE appointments
        SET status = 'EXPIRED'
      WHERE appointment_id = $1 AND provider_id IS NULL AND status = 'PENDING'
      RETURNING patient_id`,
    [appointmentId],
    conn,
  );
  return rows[0] ?? null;
}

export async function setAppointmentStatus(conn, appointmentId, status) {
  await exec("UPDATE appointments SET status = $2 WHERE appointment_id = $1", [appointmentId, status], conn);
}

export async function getAppointmentRecipientUsers(appointmentId, db) {
  return query(
    `SELECT provider_id FROM appointment_recipients WHERE appointment_id = $1`,
    [appointmentId],
    db,
  );
}

export async function expireStaleRequests(conn) {
  const { rows } = await exec(
    `UPDATE appointments
        SET status = 'EXPIRED'
      WHERE status = 'PENDING'
        AND response_deadline IS NOT NULL AND response_deadline <= NOW()
      RETURNING appointment_id, patient_id, provider_id`,
    [],
    conn,
  );
  for (const appointment of rows) {
    await expireRecipients(conn, appointment.appointment_id);
    await createAppointmentNotification(conn, {
      userId: appointment.patient_id,
      appointmentId: appointment.appointment_id,
      type: "appointment_expired",
      title: "Appointment request expired",
      message: "No provider accepted your appointment request before it expired.",
    });
  }
  return rows;
}

export async function listRecipientsWithNames(appointmentId) {
  return query(
    `SELECT r.provider_id, r.status, u.user_name
       FROM appointment_recipients r
       JOIN users u ON u.user_id = r.provider_id
      WHERE r.appointment_id = $1`,
    [appointmentId],
  );
}

export async function canAccessAppointment(userId, role, appointmentId) {
  const rows = await query(
    `SELECT 1
       FROM appointments a
      WHERE a.appointment_id = $1
        AND (
          ($2 = 'patient' AND a.patient_id = $3::integer)
          OR ($2 IN ('doctor', 'nurse') AND (
            a.provider_id = $3::integer
            OR (a.provider_id IS NULL AND EXISTS (
              SELECT 1 FROM appointment_recipients r
               WHERE r.appointment_id = a.appointment_id AND r.provider_id = $3::integer
            ))
          ))
        )
      LIMIT 1`,
    [appointmentId, role, userId],
  );
  return rows.length > 0;
}

export async function listRecipients(conn, appointmentId) {
  return query(
    `SELECT provider_id, status FROM appointment_recipients
      WHERE appointment_id = $1 ORDER BY provider_id`,
    [appointmentId],
    conn,
  );
}

export async function createAppointmentNotification(conn, { userId, appointmentId, type, title, message }) {
  await exec(
    `INSERT INTO notifications
       (user_id, appointment_id, notification_type, notification_title, notification_message, notification_status, created_at)
     VALUES ($1, $2, $3, $4, $5, 'PENDING', NOW())`,
    [userId, appointmentId, type, title, message],
    conn,
  );
}

export async function listProviderRequests(providerId) {
  return query(
    `SELECT a.appointment_id
       FROM appointment_recipients r
       JOIN appointments a ON a.appointment_id = r.appointment_id
      WHERE r.provider_id = $1
        AND r.status IN ('NOTIFIED', 'VIEWED')
        AND a.status = 'PENDING'
        AND a.provider_id IS NULL
        AND a.response_deadline > NOW()
      ORDER BY a.scheduled_at`,
    [providerId],
  );
}

export async function providerStatus(conn, providerId) {
  const rows = await query(
    `SELECT u.role, ls.latitude, ls.longitude, ls.last_location_update,
            ls.is_online, ls.is_available
       FROM users u
       JOIN user_live_status ls ON ls.user_id = u.user_id
      WHERE u.user_id = $1
       FOR UPDATE OF ls`,
    [providerId],
    conn,
  );
  return rows[0] ?? null;
}

export async function providerProfileExists(conn, providerId) {
  const rows = await query(
    "SELECT 1 FROM users WHERE user_id = $1 AND role IN ('DOCTOR', 'NURSE') FOR UPDATE",
    [providerId],
    conn,
  );
  return rows.length > 0;
}

export async function replaceProviderAvailability(conn, providerId, entries) {
  await exec("DELETE FROM provider_availability WHERE provider_id = $1", [providerId], conn);
  for (const entry of entries) {
    await exec(
      `INSERT INTO provider_availability
         (provider_id, day_of_week, start_time, end_time, slot_interval_minutes,
          timezone_name, effective_from, effective_until, is_active, service_mode, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
      [
        providerId,
        entry.dayOfWeek,
        entry.startTime,
        entry.endTime,
        entry.slotIntervalMinutes,
        entry.timezone,
        entry.effectiveFrom || null,
        entry.effectiveUntil || null,
        entry.isActive,
        entry.serviceMode.toUpperCase(),
      ],
      conn,
    );
  }
}

export async function readProviderAvailability(providerId) {
  return query(
    `SELECT availability_id AS id, day_of_week AS "dayOfWeek",
            start_time::text AS "startTime", end_time::text AS "endTime",
            slot_interval_minutes AS "slotIntervalMinutes", timezone_name AS timezone,
            effective_from AS "effectiveFrom", effective_until AS "effectiveUntil",
            is_active AS "isActive", service_mode AS "serviceMode"
       FROM provider_availability WHERE provider_id = $1
      ORDER BY day_of_week, start_time`,
    [providerId],
  );
}

export async function readProviderLocation(providerId) {
  const rows = await query(
    `SELECT latitude, longitude, last_location_update AS "updatedAt"
       FROM user_live_status
      WHERE user_id = $1 AND latitude IS NOT NULL AND longitude IS NOT NULL`,
    [providerId],
  );
  return rows[0] ?? null;
}

export async function updateProviderLocation(conn, providerId, { latitude, longitude }) {
  const { rows } = await exec(
    `INSERT INTO user_live_status
       (user_id, latitude, longitude, last_location_update, updated_at)
     VALUES ($1, $2, $3, NOW(), NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude,
           last_location_update = NOW(),
           updated_at = NOW()
     RETURNING latitude, longitude, last_location_update AS "updatedAt"`,
    [providerId, latitude, longitude],
    conn,
  );
  return rows[0];
}

export async function updateProviderAvailabilityStatus(conn, providerId, { isOnline, isAvailable }) {
  await exec(
    `INSERT INTO user_live_status (user_id, is_online, is_available, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET is_online = $2, is_available = $3, updated_at = NOW()`,
    [providerId, isOnline, isAvailable],
    conn,
  );
}

export async function setProviderOnline(conn, providerId, isOnline) {
  const rows = await query(
    `SELECT is_available FROM user_live_status WHERE user_id = $1 FOR UPDATE`,
    [providerId],
    conn,
  );
  const isAvailable = Boolean(rows[0]?.is_available);
  await updateProviderAvailabilityStatus(conn, providerId, { isOnline, isAvailable });
}

export async function listPatientsForProviderLocation(providerId) {
  return query(
    `SELECT DISTINCT patient_id FROM appointments
      WHERE provider_id = $1 AND status IN ('ACCEPTED', 'IN_PROGRESS')`,
    [providerId],
  );
}

export async function markRecipientViewed(appointmentId, providerId) {
  await exec(
    `UPDATE appointment_recipients SET status = 'VIEWED', viewed_at = COALESCE(viewed_at, NOW())
      WHERE appointment_id = $1 AND provider_id = $2 AND status = 'NOTIFIED'`,
    [appointmentId, providerId],
  );
}

export async function expireRecipients(conn, appointmentId, status = "EXPIRED") {
  await exec(
    `UPDATE appointment_recipients
        SET status = $2, responded_at = NOW()
      WHERE appointment_id = $1 AND status IN ('NOTIFIED', 'VIEWED')`,
    [appointmentId, status],
    conn,
  );
}

export async function updateRecipientDecision(conn, appointmentId, providerId, status) {
  const { rows } = await exec(
    `UPDATE appointment_recipients
        SET status = $3, responded_at = NOW()
      WHERE appointment_id = $1 AND provider_id = $2 AND status IN ('NOTIFIED', 'VIEWED')
      RETURNING provider_id`,
    [appointmentId, providerId, status],
    conn,
  );
  return rows[0] ?? null;
}

export async function countOpenRecipients(conn, appointmentId) {
  const rows = await query(
    `SELECT COUNT(*)::integer AS total FROM appointment_recipients
      WHERE appointment_id = $1 AND status IN ('NOTIFIED', 'VIEWED')`,
    [appointmentId],
    conn,
  );
  return rows[0].total;
}
