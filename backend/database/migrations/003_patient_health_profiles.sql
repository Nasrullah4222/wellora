BEGIN;

CREATE TABLE IF NOT EXISTS public.patient_health_profiles (
    patient_id           INTEGER PRIMARY KEY,
    height_cm            NUMERIC(5,2),
    weight_kg            NUMERIC(5,2),
    dietary_preferences  TEXT,
    activity_level       VARCHAR(50),
    medical_conditions   TEXT,
    fitness_goals        TEXT,
    updated_at           TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_health_profiles_patient
        FOREIGN KEY (patient_id) REFERENCES public.patients (user_id) ON DELETE CASCADE
);

COMMIT;
