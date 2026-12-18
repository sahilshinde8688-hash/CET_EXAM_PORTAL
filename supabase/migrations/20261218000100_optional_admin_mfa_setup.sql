-- Branch admins may defer first-time MFA setup. Super Admin setup remains required.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS admin_mfa_skipped_at TIMESTAMPTZ;

NOTIFY pgrst, 'reload schema';
