# CETNova Security Audit

Audit date: 2026-12-22

## Scope

- Supabase PostgreSQL schema, RLS, grants, functions, triggers, and migrations
- Node.js/Express authentication, authorization, MFA, sessions, cookies, CSRF, and rate limiting
- Frontend authentication API calls and route guards
- Student, administrator, super-administrator, branch, and exam-result access

## Findings and status

| Severity | Finding | Status |
|---|---|---|
| Critical | Email-only application identity matching could permit privilege escalation | Fixed by UUID-only identity matching |
| High | Branch administrators could access or mutate another branch's users | Fixed with server-side target-user branch authorization |
| High | Authenticated REST users could modify role, status, password, MFA, branch, or account state | Fixed with privilege-change trigger and direct grants |
| High | Authenticated REST users could modify exam attempts or results | Fixed by removing `FOR ALL` policies and revoking write grants |
| High | `public.branches` lacked RLS and direct privileges | Fixed with forced RLS, select-only policy, and grants |
| High | MFA setup could be skipped or a session issued before MFA | Fixed in prior remediation; verified by tests |
| Medium | Sensitive user columns were visible through authenticated table queries | Fixed with column-level SELECT grants |
| Medium | Account lock fields were not protected by the privilege trigger | Fixed |

## Verification

- Full backend suite: 242 tests passed, 0 failed.
- Focused branch/RLS suite: 29 tests passed, 0 failed.
- Frontend TypeScript check: passed.
- Migration static security checks: passed.

## Remaining risks

- Supabase migrations must be applied in staging and verified with real JWTs before production.
- Full database-level penetration testing was not performed against a live Supabase project.
- Redis distributed rate limiting remains deployment-dependent.
- Production secrets and CORS/origin settings require deployment verification.
- No perfect security score is claimed.
