CREATE INDEX IF NOT EXISTS idx_questions_subject_active_created
  ON public.questions(subject, is_active, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_questions_topic_active_created
  ON public.questions(topic, is_active, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_questions_difficulty_active_created
  ON public.questions(difficulty, is_active, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_assignment_status
  ON public.mock_test_attempts(assignment_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_student_status
  ON public.mock_test_attempts(student_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_result_pending
  ON public.mock_test_attempts(status, result_id, submitted_at);

CREATE INDEX IF NOT EXISTS idx_mock_test_assignments_status_schedule
  ON public.mock_test_assignments(status, scheduling_status, starts_at, ends_at);

CREATE OR REPLACE FUNCTION public.sync_mock_test_attempt_stats(
  p_test_name TEXT,
  p_percentage NUMERIC
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  test_row public.mock_tests;
BEGIN
  IF COALESCE(BTRIM(p_test_name), '') = '' THEN
    RETURN;
  END IF;

  SELECT * INTO test_row
  FROM public.mock_tests
  WHERE LOWER(BTRIM(title)) = LOWER(BTRIM(p_test_name))
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.mock_tests
  SET
    attempts = COALESCE(attempts, 0) + 1,
    avg_score = ROUND(
      (
        (COALESCE(avg_score, 0) * COALESCE(attempts, 0)) + COALESCE(p_percentage, 0)
      ) / (COALESCE(attempts, 0) + 1),
      2
    ),
    updated_at = now()
  WHERE id = test_row.id;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_mock_test_attempt_stats(TEXT, NUMERIC)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_mock_test_attempt_stats(TEXT, NUMERIC)
  TO service_role;

ALTER TABLE public.mock_test_attempts
  ADD COLUMN IF NOT EXISTS evaluation_started_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_expired_pending
  ON public.mock_test_attempts(status, result_id, evaluation_started_at, submitted_at);

CREATE OR REPLACE FUNCTION public.claim_expired_mock_test_attempt(
  p_attempt_id UUID,
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 300
)
RETURNS SETOF public.mock_test_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lease_seconds INTEGER := GREATEST(30, LEAST(COALESCE(p_lease_seconds, 300), 900));
BEGIN
  RETURN QUERY
  UPDATE public.mock_test_attempts
  SET
    evaluation_started_at = now(),
    updated_at = now()
  WHERE id = p_attempt_id
    AND status = 'expired'
    AND result_id IS NULL
    AND (
      evaluation_started_at IS NULL
      OR evaluation_started_at < now() - make_interval(secs => lease_seconds)
    )
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_expired_mock_test_attempt(UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_expired_mock_test_attempt(UUID, TEXT, INTEGER)
  TO service_role;
