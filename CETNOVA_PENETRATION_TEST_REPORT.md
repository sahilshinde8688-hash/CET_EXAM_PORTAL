# CETNova Penetration Test Report

## Automated tests executed

| Test area | Result |
|---|---|
| Authentication and MFA | Passed |
| Cross-branch student access | Passed |
| Profile branch-change prevention | Passed |
| Unsafe RLS policy removal | Passed |
| Privilege trigger protection | Passed |
| Full backend regression suite | 242/242 passed |
| Frontend typecheck | Passed |

## Safe test cases

- Branch admin requests a Worli student report for a Byculla student: denied.
- Branch admin reveals credentials for a Byculla student: denied.
- Student profile request includes `branch: Byculla`: branch remains unchanged.
- Authenticated REST attempts to modify role/status/password/MFA/lock fields: denied by trigger and grants.
- Authenticated REST attempts to modify attempts/results: denied by read-only policies.
- Account with MFA disabled: must complete setup before session issuance.
- MFA skip endpoint: unavailable.

## Not tested against live production

- Real Supabase Auth JWT-to-`public.users` UUID mapping
- Live PostgREST column grants
- Live RLS behavior with real authenticated JWTs
- Live distributed Redis rate limiting
- Production CORS/cookie behavior

These items require a staging Supabase project and explicit deployment approval.
