# CETNova Database Security

## Migrations

- `20261222000000_harden_auth_identity.sql`
  - UUID-only application identity
  - Privilege/account-state trigger protection
  - Account lock-field protection
- `20261222000100_harden_public_rls.sql`
  - Removes permissive policies
  - Enforces RLS on sensitive tables
  - Revokes authenticated writes
  - Adds column-level user SELECT grants
  - Adds select-only branch and exam policies

## Database controls

- Service-role backend retains mutation authority.
- Authenticated REST access is read-only for realtime subscriptions.
- Sensitive user columns are not granted to `authenticated`.
- Public question answer keys remain unavailable; `questions_public` is the safe view.
- Session, refresh-token, and login-history tables have no authenticated privileges.
- Branch-table writes are service-role-only.

## Deployment

1. Back up Supabase.
2. Apply migrations in filename order in staging.
3. Verify `current_app_user_id()` uses `auth.uid()`.
4. Verify authenticated REST writes return permission denied.
5. Verify safe realtime subscriptions still receive updates.
6. Apply in production only after explicit approval.

## Rollback

Restore the database backup or reverse the migration only after reviewing dependent policies and grants. Do not drop tables or user/exam data.
