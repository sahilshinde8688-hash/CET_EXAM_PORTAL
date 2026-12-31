# CETNova Authentication Hardening

## Implemented controls

- Application identity is matched by Supabase Auth UUID, never email alone.
- Student, teacher, and administrator MFA setup is mandatory before session issuance.
- The MFA setup skip endpoint and frontend skip control were removed.
- New passwords require at least 8 characters, including uppercase, lowercase, number, and symbol.
- Server-side session validation and MFA verification remain required.
- Password hashes, MFA secrets, backup codes, and refresh tokens are not exposed to browser storage.

## Branch authorization

- `canAdminAccessUser()` checks the target student's branch against the authenticated administrator's trusted branch.
- Super-administrator access is explicit and email-controlled.
- Bulk operations pre-authorize every target before any mutation.
- Self-service profile updates no longer accept branch changes.

## Verification

- Full backend suite: 242 passed.
- MFA/native-auth tests: passed.
- Branch authorization tests: passed.
- Frontend typecheck: passed.

## Remaining risk

Live Supabase JWT/RLS penetration testing remains required before production deployment.
