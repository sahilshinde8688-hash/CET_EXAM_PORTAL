-- Branch-based multi-tenancy for CETNova
-- Unknown existing users remain unassigned (branch_id IS NULL).

CREATE TABLE IF NOT EXISTS public.branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.branches (name, code, status)
VALUES
  ('Worli', 'WORLI', 'active'),
  ('Byculla', 'BYCULLA', 'active'),
  ('Prabhadevi', 'PRABHADEVI', 'active')
ON CONFLICT (name) DO UPDATE
SET code = EXCLUDED.code,
    status = CASE WHEN public.branches.status = 'inactive' THEN public.branches.status ELSE EXCLUDED.status END;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.mock_tests ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.mock_test_assignments ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.mock_test_attempts ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.test_results ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);
ALTER TABLE public.student_achievement_records ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id);

-- Backfill only when the legacy text value is explicitly recognized.
UPDATE public.users u
SET branch_id = b.id
FROM public.branches b
WHERE u.branch_id IS NULL
  AND lower(trim(u.branch)) = lower(b.name);

UPDATE public.mock_test_assignments a
SET branch_id = COALESCE(
  u.branch_id,
  b.id
)
FROM public.users u
LEFT JOIN public.branches b ON lower(trim(a.branch)) = lower(b.name)
WHERE a.created_by = u.id
  AND a.branch_id IS NULL;

UPDATE public.mock_test_assignments a
SET branch_id = b.id
FROM public.branches b
WHERE a.branch_id IS NULL
  AND lower(trim(a.branch)) = lower(b.name);

UPDATE public.mock_tests t
SET branch_id = u.branch_id
FROM public.users u
WHERE t.created_by = u.name
  AND t.branch_id IS NULL
  AND u.branch_id IS NOT NULL;

UPDATE public.mock_tests t
SET branch_id = u.branch_id
FROM public.users u
WHERE t.created_by = u.email
  AND t.branch_id IS NULL
  AND u.branch_id IS NOT NULL;

UPDATE public.mock_test_attempts a
SET branch_id = u.branch_id
FROM public.users u
WHERE a.student_id = u.id
  AND a.branch_id IS NULL;

UPDATE public.test_results r
SET branch_id = u.branch_id
FROM public.users u
WHERE r.user_id = u.id
  AND r.branch_id IS NULL;

UPDATE public.notifications n
SET branch_id = u.branch_id
FROM public.users u
WHERE n.user_id = u.id
  AND n.branch_id IS NULL;

UPDATE public.student_achievement_records r
SET branch_id = u.branch_id
FROM public.users u
WHERE r.user_id = u.id
  AND r.branch_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_users_branch_id ON public.users(branch_id);
CREATE INDEX IF NOT EXISTS idx_mock_tests_branch_id ON public.mock_tests(branch_id);
CREATE INDEX IF NOT EXISTS idx_mock_test_assignments_branch_id ON public.mock_test_assignments(branch_id);
CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_branch_id ON public.mock_test_attempts(branch_id);
CREATE INDEX IF NOT EXISTS idx_test_results_branch_id ON public.test_results(branch_id);
CREATE INDEX IF NOT EXISTS idx_notifications_branch_id ON public.notifications(branch_id);
CREATE INDEX IF NOT EXISTS idx_achievement_records_branch_id ON public.student_achievement_records(branch_id);

-- SECURITY DEFINER helpers avoid recursive RLS policies.
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.id = NULLIF(auth.uid(), '00000000-0000-0000-0000-000000000000')
     OR lower(u.email) = lower(COALESCE(auth.jwt()->>'email', ''))
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_app_user_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_app_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.id = public.current_app_user_id()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_app_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_role() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_app_admin_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.admin_role
  FROM public.users u
  WHERE u.id = public.current_app_user_id()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_app_admin_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_admin_role() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_app_branch_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.branch_id
  FROM public.users u
  WHERE u.id = public.current_app_user_id()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_app_branch_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_branch_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_current_app_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(public.current_app_user_role() = 'admin'
    AND lower((
      SELECT u.email FROM public.users u WHERE u.id = public.current_app_user_id()
    )) = 'cetnova26@gmail.com', FALSE)
$$;

REVOKE ALL ON FUNCTION public.is_current_app_super_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_current_app_super_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.branch_is_visible(target_branch_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_current_app_super_admin()
    OR target_branch_id IS NOT NULL
       AND public.current_app_branch_id() IS NOT NULL
       AND target_branch_id = public.current_app_branch_id()
$$;

REVOKE ALL ON FUNCTION public.branch_is_visible(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_is_visible(UUID) TO authenticated, service_role;

-- Direct REST updates cannot change branch_id. The service-role backend is trusted
-- and may use the assignment RPC below.
CREATE OR REPLACE FUNCTION public.prevent_student_branch_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id
     AND COALESCE(auth.jwt()->>'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Branch assignment cannot be changed by an end user.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_student_branch_change ON public.users;
CREATE TRIGGER prevent_student_branch_change
BEFORE UPDATE OF branch_id ON public.users
FOR EACH ROW EXECUTE FUNCTION public.prevent_student_branch_change();

CREATE OR REPLACE FUNCTION public.assign_user_branch(p_user_id UUID, p_branch_code TEXT)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_branch public.branches;
  target_user public.users;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role'
     AND NOT public.is_current_app_super_admin() THEN
    RAISE EXCEPTION 'Only a Super Admin can assign a branch.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target_branch
  FROM public.branches
  WHERE lower(code) = lower(p_branch_code)
    AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown or inactive branch.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.users
  SET branch_id = target_branch.id,
      branch = target_branch.name,
      updated_at = NOW()
  WHERE id = p_user_id
  RETURNING * INTO target_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found.' USING ERRCODE = 'P0002';
  END IF;
  RETURN target_user;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_user_branch(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_user_branch(UUID, TEXT) TO service_role;

-- Drop broad legacy policies before installing branch-aware RLS.
DO $$
DECLARE
  policy_record record;
BEGIN
  FOR policy_record IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'users','mock_tests','mock_test_assignments','mock_test_attempts',
        'test_results','notifications','student_achievement_records'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',
      policy_record.policyname, policy_record.tablename);
  END LOOP;
END $$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_test_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_test_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_achievement_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_branch_select ON public.users FOR SELECT TO authenticated
  USING (
    id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (
      public.current_app_user_role() = 'admin'
      AND public.branch_is_visible(branch_id)
    )
  );

CREATE POLICY users_branch_update ON public.users FOR UPDATE TO authenticated
  USING (
    id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  )
  WITH CHECK (
    id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  );

CREATE POLICY mock_tests_branch_select ON public.mock_tests FOR SELECT TO authenticated
  USING (public.branch_is_visible(branch_id));

CREATE POLICY mock_tests_branch_manage ON public.mock_tests FOR ALL TO authenticated
  USING (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ))
  WITH CHECK (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ));

CREATE POLICY mock_assignments_branch_select ON public.mock_test_assignments FOR SELECT TO authenticated
  USING (
    public.branch_is_visible(branch_id)
    OR (public.current_app_user_role() = 'student'
        AND public.current_app_user_id() = ANY(student_ids))
  );

CREATE POLICY mock_assignments_branch_manage ON public.mock_test_assignments FOR ALL TO authenticated
  USING (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ))
  WITH CHECK (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ));

CREATE POLICY mock_attempts_branch_select ON public.mock_test_attempts FOR SELECT TO authenticated
  USING (
    student_id = public.current_app_user_id()
    OR public.branch_is_visible(branch_id)
  );

CREATE POLICY mock_attempts_branch_manage ON public.mock_test_attempts FOR ALL TO authenticated
  USING (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ))
  WITH CHECK (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ));

CREATE POLICY test_results_branch_select ON public.test_results FOR SELECT TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.branch_is_visible(branch_id)
  );

CREATE POLICY test_results_branch_manage ON public.test_results FOR ALL TO authenticated
  USING (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ))
  WITH CHECK (public.is_current_app_super_admin() OR (
    public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id)
  ));

CREATE POLICY notifications_branch_owner ON public.notifications FOR ALL TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  )
  WITH CHECK (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  );

CREATE POLICY achievement_records_branch ON public.student_achievement_records FOR ALL TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  )
  WITH CHECK (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  );
