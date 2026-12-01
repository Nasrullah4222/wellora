BEGIN;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS duration_minutes SMALLINT NOT NULL DEFAULT 30;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.services'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%duration_minutes%'
    ) THEN
        ALTER TABLE public.services
            ADD CONSTRAINT chk_services_duration
            CHECK (duration_minutes BETWEEN 5 AND 480);
    END IF;
END $$;

COMMIT;
