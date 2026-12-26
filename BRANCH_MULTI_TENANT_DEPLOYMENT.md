# CETNova Branch Multi-Tenancy Deployment

## Migration

1. Back up the Supabase project before deployment.
2. Apply migrations through the Supabase CLI or SQL Editor in filename order.
3. Apply `supabase/migrations/20261218000000_branch_multi_tenant.sql`.
4. Apply `supabase/migrations/20261222000000_harden_auth_identity.sql`.
5. Verify that `Worli`, `Byculla`, and `Prabhadevi` exist in `public.branches`.
6. Review records where `branch_id IS NULL`; these remain unassigned and must not be assumed to belong to a branch.

The hardening migration binds public REST identity to the Supabase Auth UUID
and blocks authenticated REST callers from changing role, status, password,
branch, MFA, and account-state columns. The service-role backend remains
authorized for these fields.

## Existing-data migration

The migration backfills recognized legacy `branch` text values only. Unknown or missing branches remain `branch_id = NULL`. Admins must review unassigned users separately. Existing relationships and history are retained.

## Backend deployment

Deploy `cet-api` and `cet-prep-pro` together. The backend requires the server-only `SUPABASE_SERVICE_ROLE_KEY`; never expose it in the frontend or Supabase publishable environment.

The backend now enforces branch authorization for:

- Student listings and student updates/deletion
- Mock-test create, update, delete, and assignment
- Exam results and test reviews
- Admin dashboard and Super Admin branch filtering

## Supabase verification

Confirm:

- Branch-aware policies exist on `users`, `mock_tests`, `mock_test_assignments`, `mock_test_attempts`, `test_results`, `notifications`, and `student_achievement_records`.
- Direct updates to `users.branch_id` are blocked outside the service role.
- Super Admin is the configured `cetnova26@gmail.com` account.
- Service-role key is configured only in the backend environment.

Recommended manual checks:

1. Worli admin cannot read or mutate Byculla users and exams.
2. Byculla admin cannot read or mutate Worli users and results.
3. Direct REST requests for a cross-branch record return no record.
4. Students cannot update `branch_id`.
5. Students submit only exams assigned to their branch.
6. Super Admin can filter all views by Worli, Byculla, or All Branches.
