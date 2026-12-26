-- Remove direct authenticated writes and unsafe permissive policies.
-- The trusted service-role backend remains responsible for mutations.

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS branches_select ON public.branches;
CREATE POLICY branches_select ON public.branches FOR SELECT TO authenticated
  USING (status = 'active');

REVOKE ALL PRIVILEGES ON TABLE public.branches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.branches TO authenticated;

DROP POLICY IF EXISTS "Allow all for users" ON public.users;
DROP POLICY IF EXISTS "Allow all for sessions" ON public.sessions;
DROP POLICY IF EXISTS "Allow all for refresh_tokens" ON public.refresh_tokens;
DROP POLICY IF EXISTS "Allow all for login_history" ON public.login_history;
DROP POLICY IF EXISTS "Allow all for questions" ON public.questions;
DROP POLICY IF EXISTS "Allow all for mock_tests" ON public.mock_tests;
DROP POLICY IF EXISTS "Allow all for test_results" ON public.test_results;
DROP POLICY IF EXISTS "Allow anonymous registrations" ON public.users;
DROP POLICY IF EXISTS "Allow anonymous test submissions" ON public.test_results;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE public.login_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_history FORCE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mock_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_tests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.test_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_results FORCE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.sessions, public.refresh_tokens, public.login_history
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.questions FROM PUBLIC, anon, authenticated;

-- Public question access remains limited to the safe view.
REVOKE ALL PRIVILEGES ON TABLE public.questions_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.questions_public TO anon, authenticated;

-- Users may read only profile fields. Authentication, MFA, lock, password,
-- and account-state columns are intentionally not granted to authenticated.
REVOKE ALL PRIVILEGES ON TABLE public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, name, email, phone, guardian_email, parent_result_email_consent,
  branch, branch_id, class_level, batch, exam_type, role, admin_role,
  status, mhcet_id, photo, approved_at, rejected_at, rejection_reason,
  cluster_id, created_at, updated_at
) ON TABLE public.users TO authenticated;

DROP POLICY IF EXISTS users_branch_update ON public.users;

-- Preserve read-only realtime subscriptions while removing authenticated writes.
DROP POLICY IF EXISTS mock_tests_branch_manage ON public.mock_tests;
CREATE POLICY mock_tests_branch_read ON public.mock_tests FOR SELECT TO authenticated
  USING (public.branch_is_visible(branch_id));

DROP POLICY IF EXISTS mock_assignments_branch_manage ON public.mock_test_assignments;
CREATE POLICY mock_assignments_branch_read ON public.mock_test_assignments FOR SELECT TO authenticated
  USING (
    public.branch_is_visible(branch_id)
    OR public.current_app_user_id() = ANY(student_ids)
  );

DROP POLICY IF EXISTS mock_attempts_branch_manage ON public.mock_test_attempts;
CREATE POLICY mock_attempts_branch_read ON public.mock_test_attempts FOR SELECT TO authenticated
  USING (
    public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
    OR student_id = public.current_app_user_id()
  );

DROP POLICY IF EXISTS test_results_branch_manage ON public.test_results;
CREATE POLICY test_results_branch_read ON public.test_results FOR SELECT TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.branch_is_visible(branch_id)
  );

DROP POLICY IF EXISTS notifications_branch_owner ON public.notifications;
CREATE POLICY notifications_branch_read ON public.notifications FOR SELECT TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  );

DROP POLICY IF EXISTS achievement_records_branch ON public.student_achievement_records;
CREATE POLICY achievement_records_branch_read ON public.student_achievement_records FOR SELECT TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR public.is_current_app_super_admin()
    OR (public.current_app_user_role() = 'admin' AND public.branch_is_visible(branch_id))
  );

REVOKE ALL PRIVILEGES ON TABLE
  public.mock_tests,
  public.mock_test_assignments,
  public.mock_test_attempts,
  public.test_results,
  public.notifications,
  public.student_achievement_records
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.mock_tests,
  public.mock_test_assignments,
  public.mock_test_attempts,
  public.test_results,
  public.notifications,
  public.student_achievement_records
TO authenticated;

NOTIFY pgrst, 'reload schema';
