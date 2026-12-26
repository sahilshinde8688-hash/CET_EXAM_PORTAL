# CETNova Production Deployment Checklist

## Before deployment

- [ ] Back up Supabase.
- [ ] Apply `20261222000000_harden_auth_identity.sql` in staging.
- [ ] Apply `20261222000100_harden_public_rls.sql` in staging.
- [ ] Verify migrations are in filename order.
- [ ] Verify every `public.users.id` has a matching Supabase Auth UUID where direct REST auth is expected.
- [ ] Verify no unsafe permissive policies remain.
- [ ] Verify authenticated REST writes are denied.
- [ ] Verify safe realtime subscriptions still work.
- [ ] Verify branch-admin cross-branch requests return 403.
- [ ] Verify MFA setup is mandatory.
- [ ] Verify cookies are Secure and HttpOnly in production.
- [ ] Verify CORS origins and CSRF checks.
- [ ] Verify Redis is configured for distributed rate limiting.
- [ ] Run full backend tests.
- [ ] Run frontend typecheck/build.

## Production deployment

1. Deploy migrations in staging.
2. Run live RLS and JWT tests.
3. Deploy the updated API.
4. Deploy the updated frontend.
5. Monitor authentication failures, MFA failures, unauthorized access, and database errors.
6. Roll back the application deployment if a security-control regression is detected.

## Rollback

- Restore the database backup if migration rollback is required.
- Redeploy the previous API/frontend artifacts if application behavior regresses.
- Do not delete users, sessions, attempts, results, or exam data during rollback.
