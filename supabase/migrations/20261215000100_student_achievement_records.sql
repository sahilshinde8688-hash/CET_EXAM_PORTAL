CREATE TABLE IF NOT EXISTS public.student_achievement_records (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  badge_id TEXT NOT NULL,
  earned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  xp_awarded INTEGER NOT NULL DEFAULT 100 CHECK (xp_awarded >= 0),
  PRIMARY KEY (user_id, badge_id)
);

ALTER TABLE public.student_achievement_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_achievement_records FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_student_achievement_records_user_earned
  ON public.student_achievement_records (user_id, earned_at DESC);
