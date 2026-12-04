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

## `003_patient_health_profiles.sql`

Creates `patient_health_profiles` for the patient health details already defined in `database/schema.sql`. It is safe to rerun and preserves any existing rows. The application stores height, weight, dietary preferences, activity level, medical conditions, and fitness goals through the patient's own Settings form.

## `004_smart_planner.sql`

Extends the existing `ai_analyses` and `ai_plans` tables with validated JSON results, patient consent, analysis linkage, versioning, and idempotency. Creates task-completion and daily-reflection tables with ownership inherited through `ai_plans`. Existing analyses, plans, and plan progress are preserved.

The backend also requires a server-side fine-grained Hugging Face token in `WELLORA_AI` with **Make calls to Inference Providers** permission; accept the Gemma license before using the default `HUGGINGFACE_MODEL` (`google/gemma-3-27b-it`). Provider credits may be required. Keep credentials out of frontend variables. Local OCR uses English Tesseract data downloaded from jsDelivr on first use, so the backend needs outbound access to jsDelivr and the Hugging Face Inference Providers router. Patients review and can edit the extracted report text, then explicitly consent before it is sent for analysis. Automatic identifier redaction may miss details.

## Applying in Supabase

1. Take a Supabase backup and verify that the target project is the database used by the backend.
2. Compare the current `public` schema to the assumptions above. These migrations are designed for the inspected legacy schema, not a substitute for that comparison.
3. Open Supabase **SQL Editor** and run the complete `001_broadcast_appointments.sql`, then `002_service_duration.sql`, `003_patient_health_profiles.sql`, and `004_smart_planner.sql`. Keep each file's `BEGIN` and `COMMIT`; neither migration runs automatically at application startup.
4. Confirm each transaction succeeds. If one fails, PostgreSQL rolls it back; inspect the error and actual schema before adapting it.

## Verification

Verify that:

- `appointments.provider_id` is nullable and `appointment_status` has not changed.
- `appointment_recipients.provider_id` references `users(user_id)` and recipient rows remain present.
- `provider_availability` exists with its provider, weekday, time, interval, and timezone fields.
- `appointments.meeting_platform` and `appointments.meeting_link` exist.
- `services.duration_minutes` exists with a default of 30.
- `patient_health_profiles` exists and references `patients(user_id)` with `ON DELETE CASCADE`.
- `ai_analyses.analysis_data` and `ai_plans.analysis_id`/`plan_data` exist.
- `wellness_plan_tasks` and `wellness_daily_reflections` exist and reference `ai_plans`.
- `notifications.appointment_id` is nullable and its foreign key uses `ON DELETE SET NULL`.
- Existing appointment, payment, notification, and medicine reminder row counts are unchanged.

The migration must not be run automatically against production. The application does not create or alter database objects at startup.
