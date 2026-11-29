# CET NOVA Load Testing Plan

## Planned scenarios

Run separate 100, 500, and 1,000 concurrent-student scenarios in a staging environment with production-like Supabase and Redis services.

1. Login burst: concurrent credential and MFA workflows.
2. Exam start: assigned mock-test lookup, attempt claim, question fetch, and option randomization.
3. Answer saving: repeated answer updates during an active attempt.
4. Submission burst: simultaneous manual and deadline-triggered submissions.
5. Duplicate submission: retries of the same attempt/submission key.
6. Result review: authorized student review and result-history pagination.

## Measurements

- API p50/p95/p99 latency and error rate.
- Login, exam-start, answer-save, and submission throughput.
- Supabase query count and p95 latency.
- Active and waiting database connections.
- Redis hit rate and fallback activation.
- Worker claims, duplicate evaluations, and evaluation latency.
- API CPU, memory, event-loop delay, and HTTP connection pressure.
- Frontend bundle load and exam countdown stability.

## Suggested run profile

- 10-minute ramp to 100 users; hold 10 minutes.
- 15-minute ramp to 500 users; hold 15 minutes.
- 15-minute ramp to 1,000 users; hold 10 minutes.
- Repeat submission and answer-save bursts 3 times.
- Re-run with Redis disconnected and Supabase read latency introduced.

## Pass criteria

No result loss or duplicate result creation.
No unauthorized result access.
Submission p95 remains within the approved exam deadline budget.
No database connection exhaustion.
Error rate stays below 1% for normal flows and under 0.1% for submissions.
At least 99.9% of attempts produce exactly one result.

Actual 100/500/1,000-user support must not be claimed until these measurements are recorded against the deployed environment.
