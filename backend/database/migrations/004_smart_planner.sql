BEGIN;

ALTER TYPE public.plan_type ADD VALUE IF NOT EXISTS 'WELLNESS';

ALTER TABLE public.ai_analyses
    ADD COLUMN IF NOT EXISTS analysis_data JSONB,
    ADD COLUMN IF NOT EXISTS analysis_stage VARCHAR(40) NOT NULL DEFAULT 'queued',
    ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN IF NOT EXISTS idempotency_key UUID;

ALTER TABLE public.ai_plans
    ADD COLUMN IF NOT EXISTS analysis_id BIGINT,
    ADD COLUMN IF NOT EXISTS plan_data JSONB,
    ADD COLUMN IF NOT EXISTS plan_version INTEGER,
    ADD COLUMN IF NOT EXISTS idempotency_key UUID;

WITH numbered_plans AS (
    SELECT plan_id, ROW_NUMBER() OVER (PARTITION BY patient_id ORDER BY generated_at, plan_id)::INTEGER AS version
      FROM public.ai_plans
     WHERE plan_version IS NULL
)
UPDATE public.ai_plans p
   SET plan_version = n.version
  FROM numbered_plans n
 WHERE p.plan_id = n.plan_id;

ALTER TABLE public.ai_plans
    ALTER COLUMN plan_version SET DEFAULT 1,
    ALTER COLUMN plan_version SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.ai_plans'::regclass
           AND conname = 'fk_ai_plans_analysis'
    ) THEN
        ALTER TABLE public.ai_plans
            ADD CONSTRAINT fk_ai_plans_analysis
            FOREIGN KEY (analysis_id) REFERENCES public.ai_analyses (analysis_id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.ai_plans'::regclass
           AND conname = 'chk_ai_plans_version'
    ) THEN
        ALTER TABLE public.ai_plans
            ADD CONSTRAINT chk_ai_plans_version CHECK (plan_version > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.ai_plans'::regclass
           AND conname = 'uq_ai_plans_patient_version'
    ) THEN
        ALTER TABLE public.ai_plans
            ADD CONSTRAINT uq_ai_plans_patient_version UNIQUE (patient_id, plan_version);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.ai_plans'::regclass
           AND conname = 'uq_ai_plans_idempotency_key'
    ) THEN
        ALTER TABLE public.ai_plans
            ADD CONSTRAINT uq_ai_plans_idempotency_key UNIQUE (idempotency_key);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_plans_analysis ON public.ai_plans (analysis_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_analyses_idempotency_key
    ON public.ai_analyses (idempotency_key);

CREATE TABLE IF NOT EXISTS public.wellness_plan_tasks (
    task_id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    plan_id          BIGINT NOT NULL,
    day_number       SMALLINT NOT NULL CHECK (day_number BETWEEN 1 AND 7),
    task_order       SMALLINT NOT NULL CHECK (task_order > 0),
    category         VARCHAR(32) NOT NULL CHECK (category IN ('nutrition', 'physical_activity', 'hydration', 'sleep', 'mental_wellness')),
    title            VARCHAR(200) NOT NULL,
    description      TEXT NOT NULL,
    scheduled_time   TIME NOT NULL,
    duration_minutes SMALLINT CHECK (duration_minutes BETWEEN 0 AND 480),
    reasoning        TEXT NOT NULL,
    safety_note      TEXT NOT NULL,
    is_completed     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at       TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_wellness_tasks_plan
        FOREIGN KEY (plan_id) REFERENCES public.ai_plans (plan_id) ON DELETE CASCADE,
    CONSTRAINT uq_wellness_task_order UNIQUE (plan_id, day_number, task_order)
);

CREATE INDEX IF NOT EXISTS idx_wellness_tasks_plan_day ON public.wellness_plan_tasks (plan_id, day_number);

CREATE TABLE IF NOT EXISTS public.wellness_daily_reflections (
    reflection_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    plan_id       BIGINT NOT NULL,
    day_number    SMALLINT NOT NULL CHECK (day_number BETWEEN 1 AND 7),
    feeling       VARCHAR(16) NOT NULL CHECK (feeling IN ('great', 'good', 'okay', 'not_well')),
    created_at    TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_wellness_reflections_plan
        FOREIGN KEY (plan_id) REFERENCES public.ai_plans (plan_id) ON DELETE CASCADE,
    CONSTRAINT uq_wellness_reflection_day UNIQUE (plan_id, day_number)
);

CREATE INDEX IF NOT EXISTS idx_wellness_reflections_plan ON public.wellness_daily_reflections (plan_id);

COMMIT;
