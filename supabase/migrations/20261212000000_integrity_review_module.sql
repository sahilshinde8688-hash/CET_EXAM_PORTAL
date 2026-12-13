ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'teacher', 'admin'));

CREATE TABLE IF NOT EXISTS public.integrity_reviewer_scopes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  branch TEXT NOT NULL CHECK (branch IN ('Byculla', 'Worli', 'Prabhadevi')),
  batch INTEGER NOT NULL CHECK (batch > 0),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reviewer_id, branch, batch)
);

CREATE TABLE IF NOT EXISTS public.integrity_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  course_label TEXT NOT NULL CHECK (char_length(course_label) BETWEEN 1 AND 120),
  instructions TEXT NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 4000),
  branch TEXT NOT NULL CHECK (branch IN ('Byculla', 'Worli', 'Prabhadevi')),
  batch INTEGER NOT NULL CHECK (batch > 0),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.integrity_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES public.integrity_assignments(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 60000),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days')
);

CREATE TABLE IF NOT EXISTS public.integrity_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES public.integrity_assignments(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('text', 'pdf')),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 60000),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days')
);

CREATE TABLE IF NOT EXISTS public.integrity_findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.integrity_submissions(id) ON DELETE CASCADE,
  finding_type TEXT NOT NULL CHECK (finding_type IN ('similarity', 'duplicate_answer')),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('submission', 'reference')),
  source_submission_id UUID REFERENCES public.integrity_submissions(id) ON DELETE CASCADE,
  reference_id UUID REFERENCES public.integrity_references(id) ON DELETE CASCADE,
  source_label TEXT NOT NULL,
  overlap_percent SMALLINT NOT NULL CHECK (overlap_percent BETWEEN 0 AND 100),
  engine_version TEXT NOT NULL DEFAULT 'word-shingle-v1',
  evidence JSONB NOT NULL DEFAULT '[]'::JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (source_kind = 'submission' AND source_submission_id IS NOT NULL AND reference_id IS NULL)
    OR (source_kind = 'reference' AND reference_id IS NOT NULL AND source_submission_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.integrity_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.integrity_submissions(id) ON DELETE CASCADE,
  reviewer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  decision TEXT NOT NULL CHECK (decision IN ('no_concern', 'follow_up', 'similarity_confirmed')),
  rationale TEXT NOT NULL CHECK (char_length(rationale) BETWEEN 1 AND 4000),
  follow_up_status TEXT NOT NULL DEFAULT 'none' CHECK (follow_up_status IN ('none', 'student_contacted', 'additional_context_requested', 'resolved')),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.integrity_review_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.integrity_submissions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  explanation TEXT NOT NULL CHECK (char_length(explanation) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'responded')),
  response TEXT,
  responded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.integrity_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_integrity_scopes_reviewer ON public.integrity_reviewer_scopes(reviewer_id);
CREATE INDEX IF NOT EXISTS idx_integrity_assignments_cohort ON public.integrity_assignments(branch, batch, is_active);
CREATE INDEX IF NOT EXISTS idx_integrity_submissions_cohort ON public.integrity_submissions(assignment_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrity_submissions_student ON public.integrity_submissions(student_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrity_submissions_expiry ON public.integrity_submissions(expires_at);
CREATE INDEX IF NOT EXISTS idx_integrity_findings_submission ON public.integrity_findings(submission_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_integrity_references_expiry ON public.integrity_references(expires_at);
CREATE INDEX IF NOT EXISTS idx_integrity_review_requests_submission ON public.integrity_review_requests(submission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrity_audit_target ON public.integrity_audit_events(target_id, created_at DESC);

ALTER TABLE public.integrity_reviewer_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_review_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrity_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.integrity_reviewer_scopes FROM anon, authenticated;
REVOKE ALL ON public.integrity_assignments FROM anon, authenticated;
REVOKE ALL ON public.integrity_references FROM anon, authenticated;
REVOKE ALL ON public.integrity_submissions FROM anon, authenticated;
REVOKE ALL ON public.integrity_findings FROM anon, authenticated;
REVOKE ALL ON public.integrity_reviews FROM anon, authenticated;
REVOKE ALL ON public.integrity_review_requests FROM anon, authenticated;
REVOKE ALL ON public.integrity_audit_events FROM anon, authenticated;

GRANT ALL ON public.integrity_reviewer_scopes TO service_role;
GRANT ALL ON public.integrity_assignments TO service_role;
GRANT ALL ON public.integrity_references TO service_role;
GRANT ALL ON public.integrity_submissions TO service_role;
GRANT ALL ON public.integrity_findings TO service_role;
GRANT ALL ON public.integrity_reviews TO service_role;
GRANT ALL ON public.integrity_review_requests TO service_role;
GRANT ALL ON public.integrity_audit_events TO service_role;

CREATE OR REPLACE FUNCTION public.create_integrity_submission(
  p_submission_id UUID,
  p_assignment_id UUID,
  p_student_id UUID,
  p_source_type TEXT,
  p_content TEXT,
  p_findings JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  finding JSONB;
BEGIN
  INSERT INTO public.integrity_submissions (
    id, assignment_id, student_id, source_type, content
  ) VALUES (
    p_submission_id, p_assignment_id, p_student_id, p_source_type, p_content
  );

  FOR finding IN SELECT value FROM jsonb_array_elements(COALESCE(p_findings, '[]'::JSONB))
  LOOP
    INSERT INTO public.integrity_findings (
      submission_id, finding_type, source_kind, source_submission_id, reference_id,
      source_label, overlap_percent, engine_version, evidence, expires_at
    ) VALUES (
      p_submission_id,
      finding->>'finding_type',
      finding->>'source_kind',
      NULLIF(finding->>'source_submission_id', '')::UUID,
      NULLIF(finding->>'reference_id', '')::UUID,
      finding->>'source_label',
      (finding->>'overlap_percent')::SMALLINT,
      COALESCE(finding->>'engine_version', 'word-shingle-v1'),
      COALESCE(finding->'evidence', '[]'::JSONB),
      (finding->>'expires_at')::TIMESTAMPTZ
    );
  END LOOP;

  INSERT INTO public.integrity_audit_events (actor_id, action, target_id, metadata)
  VALUES (
    p_student_id,
    'submission_created',
    p_submission_id,
    jsonb_build_object(
      'assignmentId', p_assignment_id,
      'sourceType', p_source_type,
      'findingCount', jsonb_array_length(COALESCE(p_findings, '[]'::JSONB))
    )
  );

  RETURN p_submission_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_integrity_submission(UUID, UUID, UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_integrity_submission(UUID, UUID, UUID, TEXT, TEXT, JSONB)
  TO service_role;

CREATE OR REPLACE FUNCTION public.assign_integrity_reviewer_scope(
  p_reviewer_id UUID,
  p_branch TEXT,
  p_batch INTEGER,
  p_created_by UUID
)
RETURNS public.integrity_reviewer_scopes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_user public.users;
  scope_row public.integrity_reviewer_scopes;
BEGIN
  SELECT * INTO target_user
  FROM public.users
  WHERE id = p_reviewer_id
  FOR UPDATE;

  IF NOT FOUND OR target_user.status <> 'approved' OR target_user.role NOT IN ('student', 'teacher') THEN
    RAISE EXCEPTION 'Reviewer account is not an approved student or teacher.'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.users
  SET role = 'teacher', updated_at = NOW()
  WHERE id = p_reviewer_id;

  INSERT INTO public.integrity_reviewer_scopes (reviewer_id, branch, batch, created_by)
  VALUES (p_reviewer_id, p_branch, p_batch, p_created_by)
  ON CONFLICT (reviewer_id, branch, batch)
  DO UPDATE SET created_by = EXCLUDED.created_by
  RETURNING * INTO scope_row;

  INSERT INTO public.integrity_audit_events (actor_id, action, target_id, metadata)
  VALUES (
    p_created_by,
    'reviewer_scope_assigned',
    scope_row.id,
    jsonb_build_object('branch', p_branch, 'batch', p_batch)
  );

  RETURN scope_row;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_integrity_reviewer_scope(UUID, TEXT, INTEGER, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_integrity_reviewer_scope(UUID, TEXT, INTEGER, UUID)
  TO service_role;
