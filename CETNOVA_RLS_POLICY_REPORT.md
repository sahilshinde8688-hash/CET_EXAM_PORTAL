# CETNova RLS Policy Report

## Removed or replaced

- `"Allow all for users"`
- `"Allow all for sessions"`
- `"Allow all for refresh_tokens"`
- `"Allow all for login_history"`
- `"Allow all for questions"`
- `"Allow all for mock_tests"`
- `"Allow all for test_results"`
- `mock_tests_branch_manage`
- `mock_assignments_branch_manage`
- `mock_attempts_branch_manage`
- `test_results_branch_manage`
- `notifications_branch_owner`
- `achievement_records_branch`
- `users_branch_update`

## Retained or added read-only controls

- `users_branch_select`: profile rows only, with safe column grants
- `branches_select`: active branches
- `mock_tests_branch_read`
- `mock_assignments_branch_read`
- `mock_attempts_branch_read`
- `test_results_branch_read`
- `notifications_branch_read`
- `achievement_records_branch_read`

## Sensitive columns excluded from authenticated grants

- Password hashes
- MFA secrets
- TOTP counters
- Backup-code hashes
- Initial-password ciphertext
- MFA skip timestamp
- Password-reset state
- Account lock state

## Test result

The static migration test passed and confirmed unsafe policy removal, direct-write revocation, forced RLS, and safe user column grants.
