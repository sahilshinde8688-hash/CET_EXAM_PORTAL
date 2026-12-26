# CETNova Critical and High Vulnerabilities

## 1. Privilege escalation through email identity

- Severity: Critical
- Root cause: `current_app_user_id()` matched an application user by email as well as UUID.
- Risk: A separate Supabase Auth account with the same email could receive another user's application identity.
- Fix: UUID-only `auth.uid()` matching.
- Test: `auth-security-migration.test.js` verifies email matching is absent.
- Result: Passed.

## 2. Cross-branch student access

- Severity: High
- Affected endpoints: student report, temporary-password status/reveal/reset, approve, reject, resend credentials, bulk approve/reject.
- Root cause: `adminOnly` did not verify the target student's branch.
- Risk: A branch administrator could disclose or modify another branch's student account.
- Fix: Central `canAdminAccessUser()` authorization and pre-validation of every bulk target.
- Test: `student-report-route.test.js` verifies cross-branch report and credential access is denied.
- Result: Passed.

## 3. Direct REST privilege changes

- Severity: High
- Root cause: Authenticated REST users could update authorization and account-state fields.
- Risk: Role, status, password, MFA, branch, and lock-state manipulation.
- Fix: Privilege-change trigger and restricted table grants.
- Test: `auth-security-migration.test.js` verifies protected fields.
- Result: Passed.

## 4. Direct REST result/attempt mutation

- Severity: High
- Root cause: `FOR ALL` authenticated policies allowed writes to attempts and results.
- Risk: Score, answer, attempt, or result tampering.
- Fix: Read-only policies and revoked authenticated write privileges.
- Test: `public-rls-migration.test.js` verifies unsafe policies are removed.
- Result: Passed.

## 5. Unsafe branch-table access

- Severity: High
- Root cause: `public.branches` lacked RLS and privilege revocation.
- Risk: Unauthorized branch creation or modification.
- Fix: Forced RLS, active-branch SELECT policy, and select-only grant.
- Test: `public-rls-migration.test.js`.
- Result: Passed.
