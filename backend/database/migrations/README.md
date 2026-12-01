# Appointment migrations

## `001_broadcast_appointments.sql`

This migration adapts the deployed schema inspected for this feature. The live database has an existing `appointments` table with a non-null `provider_id`, existing location columns, and the original appointment status ENUM. It has no `appointment_recipients` or provider schedule table, and it has no meeting fields.

The migration:

- Makes `appointments.provider_id` nullable so a pending request can be unassigned.
- Adds meeting platform/link columns and location columns only if missing.
- Creates `appointment_recipients`, or upgrades an existing nurse-only recipient table by preserving its rows and changing its provider reference to `users(user_id)`.
- Creates weekly provider availability with explicit `VIRTUAL`/`HOME` service modes and notification linkage fields.
- Adds indexes used by matching, recipient lookup, expiry, and notification history.
- Leaves the appointment/payment/reminder records and appointment status ENUM intact. Notification rows are retained if an appointment is later deleted (`ON DELETE SET NULL`).

The script is transactional and uses guarded additions. It does not update or delete existing appointment, payment, recipient, or notification records. If an old recipient table contains duplicate `(appointment_id, provider_id)` rows or unexpected recipient status values, the unique index may fail; resolve those duplicates explicitly after a backup rather than deleting records automatically.

## `002_service_duration.sql`

Adds `services.duration_minutes` with a 30-minute default and a 5–480 minute check. Existing services keep working with the default, and appointment matching uses the duration for schedule and conflict checks. Apply this migration after `001_broadcast_appointments.sql`; it is safe to rerun.

## Applying in Supabase

1. Take a Supabase backup and verify that the target project is the database used by the backend.
2. Compare the current `public` schema to the assumptions above. These migrations are designed for the inspected legacy schema, not a substitute for that comparison.
3. Open Supabase **SQL Editor** and run the complete `001_broadcast_appointments.sql`, then the complete `002_service_duration.sql`. Keep each file's `BEGIN` and `COMMIT`; neither migration runs automatically at application startup.
4. Confirm each transaction succeeds. If one fails, PostgreSQL rolls it back; inspect the error and actual schema before adapting it.

## Verification

Verify that:

- `appointments.provider_id` is nullable and `appointment_status` has not changed.
- `appointment_recipients.provider_id` references `users(user_id)` and recipient rows remain present.
- `provider_availability` exists with its provider, weekday, time, interval, and timezone fields.
- `appointments.meeting_platform` and `appointments.meeting_link` exist.
- `services.duration_minutes` exists with a default of 30.
- `notifications.appointment_id` is nullable and its foreign key uses `ON DELETE SET NULL`.
- Existing appointment, payment, notification, and medicine reminder row counts are unchanged.

The migration must not be run automatically against production. The application does not create or alter database objects at startup.
