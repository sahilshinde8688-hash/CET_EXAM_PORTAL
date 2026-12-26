ALTER TABLE public.mock_test_attempts
  ADD COLUMN IF NOT EXISTS question_time_spent jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.test_results
  ADD COLUMN IF NOT EXISTS question_time_spent jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'test_results'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.test_results;
  END IF;
END
$$;
