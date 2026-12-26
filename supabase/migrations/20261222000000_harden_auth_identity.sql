-- Bind public REST identity to the Supabase Auth UUID. Email is not a safe
-- identity key because a separate Supabase Auth account can share it.
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.id = auth.uid()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_app_user_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS admin_mfa_skipped_at TIMESTAMPTZ;

-- Authenticated REST callers may update profile fields, but cannot alter
-- authorization, authentication, MFA, or account-state columns. The service
-- role backend remains trusted for administrative and account workflows.
CREATE OR REPLACE FUNCTION public.prevent_authenticated_privilege_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role'
     AND (
       NEW.role IS DISTINCT FROM OLD.role
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.password IS DISTINCT FROM OLD.password
       OR NEW.admin_role IS DISTINCT FROM OLD.admin_role
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.totp_enabled IS DISTINCT FROM OLD.totp_enabled
       OR NEW.totp_secret_encrypted IS DISTINCT FROM OLD.totp_secret_encrypted
       OR NEW.totp_last_counter IS DISTINCT FROM OLD.totp_last_counter
       OR NEW.backup_code_hashes IS DISTINCT FROM OLD.backup_code_hashes
       OR NEW.admin_mfa_skipped_at IS DISTINCT FROM OLD.admin_mfa_skipped_at
       OR NEW.must_reset_password IS DISTINCT FROM OLD.must_reset_password
       OR NEW.initial_password_ciphertext IS DISTINCT FROM OLD.initial_password_ciphertext
       OR NEW.is_locked IS DISTINCT FROM OLD.is_locked
       OR NEW.locked_reason IS DISTINCT FROM OLD.locked_reason
       OR NEW.locked_at IS DISTINCT FROM OLD.locked_at
       OR NEW.locked_by IS DISTINCT FROM OLD.locked_by
     ) THEN
    RAISE EXCEPTION 'Authentication and authorization fields cannot be changed by an end user.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_authenticated_privilege_changes ON public.users;
CREATE TRIGGER prevent_authenticated_privilege_changes
BEFORE UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.prevent_authenticated_privilege_changes();
