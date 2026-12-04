# Wellora API — Node.js + Express + PostgreSQL

**Stack:** Node 18+, Express 4, `pg` (hand-written SQL, no ORM), JWT, bcryptjs, multer, zod, luxon.

## Run
```bash
cp .env.example .env            # set DB_* and JWT_SECRET
npm run db:schema               # psql -f database/schema.sql (only if your database does not have the tables yet)
npm install
npm run dev                     # http://localhost:8080/api/v1/health
```
The API **never creates or alters tables**. On start it checks that the tables and columns it needs exist
(PostgreSQL folds unquoted names to lower case, so `Users` in the SQL is the table `users`)
and exits with a clear message otherwise. `database/schema.sql` is the PostgreSQL version of the
DBML diagram, including `admins`, broadcast appointment recipients, and recurring provider availability.
All date-time columns are `TIMESTAMPTZ`.
For Supabase, enable `DB_SSL=true`. If Node reports an untrusted/self-signed certificate,
download the database CA certificate from the Supabase Dashboard's Database Settings > SSL Configuration
and set `DB_SSL_CA` to its PEM contents. Certificate verification remains enabled; do not disable it.

For an existing Supabase database, do not run the schema creation script. Review and manually apply
[`database/migrations/001_broadcast_appointments.sql`](./database/migrations/001_broadcast_appointments.sql)
then [`database/migrations/002_service_duration.sql`](./database/migrations/002_service_duration.sql),
[`database/migrations/003_patient_health_profiles.sql`](./database/migrations/003_patient_health_profiles.sql),
and [`database/migrations/004_smart_planner.sql`](./database/migrations/004_smart_planner.sql) after taking a backup.
Startup checks that required tables and columns exist; it never runs migrations automatically.

`SEED_DEMO_DATA=true` fills an empty `Users` table with demo accounts (password `Password123!`):
olivia@example.com (patient), ethan.williams@example.com (doctor), ava.thompson@example.com (nurse),
admin@example.com (administrator — use **Administrator? Sign in here** on the login page, or `/auth?portal=admin`).

## Administrators
An admin is a `Users` row with `role = 'ADMIN'` plus an `Admins` row holding `admin_level`, `is_active` and the
CRUD flags `can_create` / `can_read` / `can_update` / `can_delete`. Credentials (email + bcrypt hash) live in `Users`.
* Admins cannot self-register. Create one with
  `ADMIN_PASSWORD='…' npm run admin:create -- --email boss@example.com --name "Boss" [--level SUPPORT] [--permissions read,update]`.
* `POST /auth/login` with `"asAdmin": true` is the admin sign-in. An admin using the normal form gets 403, a non-admin
  using the admin form gets 401, and an inactive admin gets 403. A successful login records `Admins.last_login_at`.
* `GET /dashboard` returns platform totals for an admin with `can_read`. The flags are checked in the database on every
  request (`requireAdminPermission("create" | "read" | "update" | "delete")` in `middlewares/auth.js`), so
  deactivating an admin or removing a flag takes effect immediately, even for tokens already issued.
* Admins cannot open the patient/professional screens (`/bookings`, `/payments`, `/reports` return 403).
* The CRUD flags are enforced by `requireAdminPermission`; no admin CRUD endpoints exist yet. Add them with
  `router.post("/admin/…", requireAdminPermission("create"), …)`.

## Smoke test (48 end-to-end checks against a real PostgreSQL)
```bash
SEED_DEMO_DATA=true npm start                         # terminal 1 (empty database)
API_URL=http://localhost:8080/api/v1 npm run smoke    # terminal 2
```

## Code layout
```
src/config/database.js   pg pool (UTC session), query() / exec() / transaction(), schema check
                         (SQL uses $1, $2 placeholders; lists use `= ANY($n::enum_type[])`)
src/models/*.js          ALL SQL lives here: users, appointments, recipients/availability, payments, reports, validations
src/services/*.js        appointment request matching/lifecycle and meeting provider adapter interface
src/controllers/*.js     request handling + business rules, calling the model functions
src/socket.js             authenticated Socket.IO rooms and provider presence
src/views/index.js       JSON shapes the React app consumes
```

## How the API maps to your schema
| API concept | Schema |
|---|---|
| Account | `Users` + one of `Patients` / `Doctors` / `Nurses` (+ `User_Live_Status`, `Balances` for providers) |
| Roles | `Users.role` ENUM, exposed lowercase (`patient`, `doctor`, `nurse`, `admin`) |
| Administrator | `Users` (role `ADMIN`) + `Admins` (level, active flag, CRUD permission flags) |
| Appointment request | One `Appointments` row with `provider_id = NULL`, plus one `Appointment_Recipients` row for each eligible provider |
| Appointment mode | `Services.service_type` (`VIRTUAL` or `HOME`); no duplicate appointment-mode column |
| Booking status | `Appointments.status`; API `rejected` = `IGNORED`; `expired` is set when `response_deadline` passes (background timer and booking-list reads) |
| Home-visit address | `Appointments.service_address` (defaults to `Patients.address`) |
| Accept | status `ACCEPTED`, `accepted_at`, `Payments` row `PENDING`; provider balance is unchanged until payment completion |
| Confirm demo payment | Patient-only action marks a pending payment `PAID` and adds it to provider pending balance; this does not charge real money |
| Complete | status `COMPLETED`, `completed_at`, `Service_Validations` `REQUESTED`, balance pending → available + `total_earnings` |
| Patient confirms / disputes | `Service_Validations` `ACCEPTED` / `REJECTED` (+ `patient_feedback`), optional `Ratings` row |
| Cancel after accept | status `CANCELLED`; a pending payment becomes `FAILED`, while a paid payment is `REFUNDED` |
| Rating / review count | computed from `Ratings` via `Appointments.provider_id` (nothing denormalised) |
| "Accepting bookings" | `User_Live_Status.is_available` |
| Report | `Reports` row attached to an appointment; patient = `Appointments.patient_id`, uploader = `Appointments.provider_id`; `file_path` = random stored file name. Doctors can explicitly delete reports for patients they care for; this also removes related Smart Planner analyses/plans. |
| Specialty / bio | doctor: `Doctors.specialization` / `qualification`; nurse: `Nurses.qualification` (no bio) |
| Experience | `Nurses.experience_years` (doctors have no column) |

### Not stored (the schema has no column) — behaviour today
* **Visit fee** — per-role default from `DOCTOR_FEE_CENTS` / `NURSE_FEE_CENTS`. Needs a column to be editable per provider.
* **phone, city** — returned as `""`, ignored on save.
* **Booking notes** — accepted, not stored.
* **Doctor experience / "offers virtual"** — doctors are always virtual-capable, experience is `0`.
* **Video meeting** — the selected Zoom/Google Meet platform is stored. Until a platform API adapter is configured, the assigned doctor enters a real meeting URL; generated/fake URLs are never returned.
* **Payment processing** — patient payment confirmation is currently an explicitly labeled demo action and does not process real money.
* **License numbers** — required by `Doctors` / `Nurses`; if sign-up doesn't send one a placeholder `UNVERIFIED-XXXXXX` is stored and the professional can replace it in Settings.

### Tables not used by any endpoint yet
`Plan_Progress`, `Prescriptions`,
`Prescription_Items`, `Medicine_Reminders`, `Notifications` (the current UI has no screens for them).

## Broadcast appointment workflow

- Patients use `POST /appointments/requests` without a provider ID. Doctors can receive virtual or home requests; nurses receive home requests only.
- Provider matching requires a recent online/available status, a matching specialty for doctors, and a clear appointment interval. A saved weekly schedule in the provider's timezone further restricts matching when present. Home requests additionally require a provider location shared within the last `PROVIDER_LOCATION_MAX_AGE_MINUTES` (15 by default); the patient must be within the provider's `PROVIDER_COVERAGE_RADIUS_KM` circle (1.25 km radius / 2.5 km diameter by default).
- The request, recipients, and persistent notification rows commit before Socket.IO sends `appointment:request:new`. Socket authentication uses the existing JWT via `handshake.auth.token`.
- Providers accept with `POST /appointments/:id/accept`. A conditional database update assigns the first valid recipient, creates a pending payment, and updates recipient states in the same transaction.
- Meeting links are relayed through Socket.IO and stored in each recipient browser's session storage for the current tab session; they are not persisted to the appointment row.
- Providers configure their weekly schedule with `GET/PUT /providers/availability`, view their latest shared location with `GET /providers/location`, share location through `PUT /providers/location`, and toggle request availability with `PUT /providers/availability/status`. While signed in and accepting requests, the client refreshes provider location every five minutes and when the tab becomes visible again.
- Home-service map tiles use OpenStreetMap with attribution. Configure `VITE_GEOCODING_URL` to a geocoder that accepts `q` and returns `lat`, `lon`, and `display_name`; address search is intentionally unavailable until configured. Do not rely on unrestricted public geocoding in production.
- Configure backend and frontend `APP_TIMEZONE` / `VITE_APP_TIMEZONE` consistently. Provider schedules carry their own IANA timezone.
- Zoom/Google API credential variables are placeholders; no automatic meeting creation is active. The doctor-side meeting form accepts only HTTPS links from the platform selected by the patient.

### Appointment API

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/appointments/requests` | patient | Create one provider-less request and broadcast to eligible recipients |
| GET | `/appointments`, `/appointments/:id` | patient, doctor, nurse | Scoped appointment list/details |
| POST | `/appointments/:id/accept`, `/decline` | doctor, nurse | Accept atomically or decline only the caller's recipient row |
| POST | `/appointments/:id/cancel` | patient | Cancel and apply existing refund rules when already accepted |
| POST | `/appointments/:id/meeting` | assigned doctor | Save a real Zoom/Google Meet URL as a fallback |
| GET/PUT | `/providers/availability` | doctor, nurse | Read/update weekly working intervals and modes |
| PUT | `/providers/location` | doctor, nurse | Update private live location |
| PUT | `/providers/availability/status` | doctor, nurse | Toggle online/available state |

## Patient Smart Planner

The patient-only Smart Planner lets a patient select a report uploaded by a doctor or nurse, review an AI-assisted summary, and optionally generate a seven-day wellness plan. Apply [`database/migrations/004_smart_planner.sql`](./database/migrations/004_smart_planner.sql) after the earlier migrations before deploying the feature. Set `WELLORA_AI` to a fine-grained Hugging Face token with **Make calls to Inference Providers** permission on the backend only; accept the Gemma license on Hugging Face. `HUGGINGFACE_MODEL` defaults to `google/gemma-3-27b-it`. Hugging Face Inference Providers may require available provider credits. Never add the token to frontend environment variables.

The report preview uses local PDF text extraction and English OCR for scanned PDFs and images. Report file bytes are not sent to Hugging Face. The patient can edit the extracted text and must explicitly consent before the backend sends it for analysis. Automatic identifier redaction is limited and may miss details, so the patient should review the text. If they request a plan, their saved health-profile fields and the structured analysis summary/findings are sent for personalization after limited identifier redaction. OCR language data is downloaded from jsDelivr on first use; the backend needs outbound network access to that host and the Hugging Face Inference Providers router.

Analysis results, generated plan versions, task completion, and one daily feeling per plan day are saved in PostgreSQL. The API validates the model's JSON before saving it. The output is general wellness education, not a diagnosis or substitute for care; the UI directs patients to discuss concerns with a clinician.

### Persistent report files on Render

PostgreSQL stores report metadata, but the report bytes are stored under `UPLOAD_DIR`. Render's service filesystem is ephemeral unless a persistent disk is attached, so files can disappear after a restart or deploy while their database rows remain. Attach a persistent disk to the backend service with mount path `/var/data`, then set `UPLOAD_DIR=/var/data/uploads`. Render persistent disks require a paid service and are limited to a single service instance. Files already missing from the filesystem cannot be recovered by attaching a disk; restore them from a backup or upload them again.

Use the isolated test database and credentials before running the appointment lifecycle smoke script. It writes appointments, payments, provider presence, and schedules.

Run `npm run appointment:smoke` with `API_URL`, `APP_TIMEZONE`, `TEST_PATIENT_EMAIL`, `TEST_PATIENT_PASSWORD`,
`TEST_DOCTOR_ONE_EMAIL`, `TEST_DOCTOR_ONE_PASSWORD`, `TEST_DOCTOR_TWO_EMAIL`, `TEST_DOCTOR_TWO_PASSWORD`, and
`TEST_SPECIALTY` set for that isolated database. It tests recipient broadcasts, concurrent acceptance, assignment,
and payment creation; it does not clean up the created appointment or payment records.
