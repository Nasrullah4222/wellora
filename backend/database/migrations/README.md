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

## Applying in Supabase

1. Take a Supabase backup and verify that the target project is the intended environment.
2. Compare the current `public` schema to the assumptions above. This migration is designed for the inspected legacy schema, not a substitute for that comparison.
3. Open Supabase **SQL Editor**, paste `001_broadcast_appointments.sql`, and run it manually during a maintenance window. It is not applied by application startup.
4. Confirm the transaction succeeds. If it fails, PostgreSQL rolls back the migration; inspect the error and actual schema before adapting it.

## Verification

Verify that:

- `appointments.provider_id` is nullable and `appointment_status` has not changed.
- `appointment_recipients.provider_id` references `users(user_id)` and recipient rows remain present.
- `provider_availability` exists with its provider, weekday, time, interval, and timezone fields.
- `appointments.meeting_platform` and `appointments.meeting_link` exist.
- `notifications.appointment_id` is nullable and its foreign key uses `ON DELETE SET NULL`.
- Existing appointment, payment, notification, and medicine reminder row counts are unchanged.

The migration must not be run automatically against production. The application does not create or alter database objects at startup.
