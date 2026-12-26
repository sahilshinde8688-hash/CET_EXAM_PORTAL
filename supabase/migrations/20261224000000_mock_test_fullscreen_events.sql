CREATE TABLE IF NOT EXISTS public.mock_test_fullscreen_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES public.mock_test_attempts(id) ON DELETE CASCADE,
  assignment_id UUID NOT NULL REFERENCES public.mock_test_assignments(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  exam_name TEXT NOT NULL,
  branch TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('app_background', 'system_ui_visible')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mock_test_fullscreen_events_created
  ON public.mock_test_fullscreen_events (created_at);
CREATE INDEX IF NOT EXISTS idx_mock_test_fullscreen_events_branch_created
  ON public.mock_test_fullscreen_events (branch, created_at);

ALTER TABLE public.mock_test_fullscreen_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mock_test_fullscreen_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.mock_test_fullscreen_events TO service_role;
