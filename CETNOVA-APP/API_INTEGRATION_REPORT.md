# CETNova Mobile App — Stage 1 API Integration Report

**Status:** Stage 1 source inspection complete; Stage 3 native authentication is implemented and focused API contract tests pass. Website files remain unchanged.

## 1. Repository and system map

| Area | Finding |
|---|---|
| Current website | `cet-prep-pro` is the React 19/Vite student and admin web client. Its API wrapper and response types are in [`src/lib/api.ts`](../cet-prep-pro/src/lib/api.ts). |
| Production Node API | `cet-api` is the Express API mounted by the root [`render.yaml`](../render.yaml) service `cet-portal-api`. API routes use Supabase through the server-side `services/dbService.js`. |
| Supabase | The API uses the service-role key server-side. The mobile app should call the Node API only; it must not connect using a service-role key or recreate examination data in a separate database. |
| Other server code | [`cet-prep-pro/server/index.js`](../cet-prep-pro/server/index.js) is a small legacy Supabase sample server with different, unauthenticated `/api/tests` handlers. It is not the Render production API and must not be used by the companion app. |
| API contract documentation | No OpenAPI/Swagger contract was found. The route handlers in `cet-api` and the existing web API wrapper are the available contract sources. |

The website's API URL is selected from `VITE_API_URL`, with a source fallback of `https://cet-portal-api.onrender.com`. For mobile, use a separately configured `EXPO_PUBLIC_API_URL` pointing at the same production API origin. Confirm that deployed origin against the live deployment before configuring builds; `GET /health` is the API liveness check. The mobile client must not contain backend-only environment values.

## 2. Verified student API surface

All paths below are relative to `/api`. Student routes are protected by the existing session middleware; mutations also use CSRF validation where noted. Most errors are JSON with `success: false` and `message`, but response envelopes are not completely uniform.

| Capability | Method and path | Verified behavior and response |
|---|---|---|
| CSRF bootstrap | `GET /auth/csrf` | Returns `{ success, csrfToken }` and sets the CSRF cookie used by the current browser session flow. |
| Login | `POST /auth/login` | Browser body: `{ email, password, rememberMe? }`; the identifier may be an email or an `MHC-...` student ID. A successful credential check returns an MFA challenge (`requiresMfa`, `challengeToken`, expiry/setup fields); it does not immediately return an authenticated student session. The approved mobile contract adds `nativeSession: true`; this skips the MFA cookie, returns the challenge in JSON, and is restricted to student accounts. |
| Complete MFA | `POST /auth/mfa/verify` | Browser body includes `{ challengeToken, code }` and creates the existing cookie session. Mobile adds `nativeSession: true`; only after successful MFA for a student does the response include `accessToken` and `refreshToken` in JSON. Admin/browser flows without the flag keep the existing behavior. First-time setup can require TOTP enrollment. |
| Read pending MFA challenge | `GET /auth/mfa/pending` | Cookie-based challenge recovery. |
| Refresh session / logout | `POST /auth/refresh`, `POST /auth/logout` | Browser refresh/logout continue to use cookies. Mobile refresh sends `{ nativeSession: true, refreshToken }`; it returns a short-lived access token and the same server-revocable refresh token. Mobile logout sends the refresh token in JSON plus the access token as a bearer credential; the API revokes the associated session and refresh-token record. Mutations continue to use the signed CSRF token header. |
| Current user | `GET /auth/me` | Returns the safe login/session user summary (name, email, branch, batch, phone, photo, student ID and account status). |
| Register | `POST /auth/register` | Body: `{ name, email, phone, branch, batch }`. Supported branches are Byculla, Worli and Prabhadevi; batch is 1 or 2. Success is `201` with a pending account; administrator approval is required before login. |
| Set initial password | `POST /auth/setup-password` | Body: `{ token, newPassword }`. This consumes an emailed account-setup token; it is not a self-service forgot-password request. |
| Change password | `POST /users/reset-password` | Authenticated and CSRF-protected; body includes the current and new password. |
| Full student profile | `GET /users/me` | Returns the authenticated user record after password fields are removed; includes profile fields such as exam type and guardian/parent-result-email settings. |
| Update profile | `PUT /users/profile` | Authenticated and CSRF-protected. Supports name, email, phone, branch, batch, exam type, guardian email and parent-result-email consent; response is `{ success, message, user }`. |
| Assigned exams | `GET /student/mock-tests/assigned` | Returns `{ success, assignments }`, including availability/status, attempt counts/remaining, active attempt ID, schedule, duration and only results allowed by the assignment's visibility policy. |
| Assignment detail | `GET /student/mock-tests/assigned/:id` | Returns assignment and student attempts. Answers and question ordering are omitted; score/result identifiers are included only when currently visible. |
| Start/resume exam | `POST /student/mock-tests/:assignmentId/start` | CSRF-protected; the server checks assignment, schedule and attempt limit, resumes only when allowed, and returns `{ success, assignment, attempt, questions, resumed }`. Returned questions omit `correctIndex` and `solution`; option order can be randomized. Question images use question image URLs. |
| Save answers | `PUT /student/mock-tests/attempts/:attemptId/progress` | CSRF-protected; body `{ answers: Record<questionId, optionIndex>, timeSpent }`. The server validates question/option indexes, derives elapsed time from `startedAt`, and returns the updated attempt. The `timeSpent` client value is not authoritative. |
| Submit exam | `POST /student/mock-tests/attempts/:attemptId/submit` | CSRF-protected. The API evaluates against server-side answer keys, atomically claims submission, and returns an attempt plus a `result` only when visibility permits. Repeated submission can recover/return an already completed submission; duplicate scoring is guarded server-side. |
| Student results | `GET /tests/my` | Returns an array by default. `?view=history&page=…&limit=…` returns `{ results, hasMore }`. Results assigned with hidden or not-yet-open visibility are filtered out server-side. |
| Result review | `GET /tests/:id/review` | Owner-checked and visibility-checked. Returns `{ result, questions }`, including answer-key/solution data only after review access is authorized. |
| Notifications | `GET /notifications?limit=…&offset=…` | Returns `{ success, notifications, unreadCount, total, hasMore }`; student-scoped. |
| Notification actions | `PATCH /notifications/:id/read`, `POST /notifications/read-all`, `DELETE /notifications/:id`, `DELETE /notifications` | Student-scoped, CSRF-protected mutations. Existing API supports in-app notifications; no student preference endpoint, Expo/FCM device-token registration or push-delivery API was found. |

### Results and downloadable reports

The website obtains authorized review data through `GET /tests/:id/review` and generates report/booklet PDFs in the client. No student-facing PDF download endpoint was found in the Node API. The mobile app can build a native share/download flow from authorized API data in the results stage, but must retain the server's visibility gates. An admin-only student report endpoint is not a substitute for a student endpoint.

## 3. Stage 3 authentication compatibility — implemented

The backend's access middleware accepts either its `accessToken` cookie or an `Authorization: Bearer ...` access token. However:

1. Login/MFA currently sets **HttpOnly cookies** and returns the user/challenge payload, not access and refresh tokens in JSON.
2. The refresh route reads the refresh token from a cookie; there is no verified native bearer refresh contract.
3. Mutations use double-submit CSRF validation, which expects the CSRF token header to match the CSRF cookie.

The owner approved a narrowly scoped native-session extension in `cet-api`. It returns server-signed access/refresh credentials only after successful MFA for student accounts, preserves the browser cookie contract when `nativeSession` is omitted, and supports native refresh/logout through the existing session and refresh-token records. The app stores credentials in Expo SecureStore only when the student selects “Keep me signed in”; otherwise credentials remain in memory. It deliberately omits cookies and sends the existing signed CSRF token in mutation headers. The refresh token is currently reused until server-side expiry/revocation rather than rotated. Do not sign tokens in the app, embed `JWT_SECRET`, or treat the `nativeSession` field as device attestation.

The mobile app does not use SecureStore in the web preview. Web preview sign-in is disabled rather than storing credentials in browser storage; use an Android build/device for the actual native auth flow.

### Recovery-flow limitation

No public forgot-password endpoint exists. The web client's “Forgot password?” UI gives support/contact instructions; the API supports administrator-issued setup links and authenticated password changes. A mobile screen should preserve that existing support flow unless a new account-recovery API is separately approved.

The profile API exposes parent-result email consent, but no general student notification-preference API was found. Theme preference can be stored on-device; persistent notification preferences require an approved backend contract. Existing in-app notification settings are administrator-controlled system settings.

## 4. Exam and reliability findings

- The assigned-exam endpoints are the correct mobile integration path. Do not use generic question-bank reads or `POST /tests` as an assigned-exam substitute.
- The server controls start eligibility, attempt limits, answer validation, evaluation, result visibility and the deadline. The effective deadline is the earlier of assignment close or `startedAt + duration`.
- Questions delivered at start omit answer keys and solutions. Evaluation maps randomized displayed options back to the original option order on the server.
- Progress is sent as a **whole answer snapshot** and replaces saved answers; the endpoint has no revision/sequence precondition. A client-side serialized queue and “latest snapshot wins” retry policy can reduce races, but cannot provide a strict stale-write guarantee if requests overlap across a timeout/restart or multiple clients. Add a server-enforced monotonic revision/conditional update before claiming that guarantee.
- The backend preserves server-saved answers and has persisted scheduling/attempt processing. It cannot save answers that remain only on an offline device at the deadline. The app must clearly show unsynced state and retry promptly; a submission is not complete until the server confirms it.
- The website serializes assigned-test progress requests and debounces answer saves. That is useful prior art, not a durable offline queue.
- Assignment result policies are `immediate`, `after_close`, `admin_only` and `hidden`; the API applies these when listing assignments/results, submitting and reviewing. The mobile app must not infer visibility from a local timer or cached result.
- Questions include rich text/Markdown, mathematical notation and optional image URLs. The web uses KaTeX and sanitization; native math rendering and safe rich-content rendering need a dedicated compatibility test.
- Existing rate limits, authentication and route semantics should be exercised with mobile traffic before release. The repository's stated 500-simultaneous-student target is not evidence of tested capacity; no load-test results were verified in this inspection.

## 5. Recommended integration boundary

```text
Expo app ── HTTPS JSON API ── cet-api (Express) ── Supabase
                                      └────────── Cloudinary question images
```

Use the Node API as the only source of truth for users, assignments, attempts, answers, scoring, results and notifications. Keep Supabase service-role access, signing keys, scheduler credentials, SMTP secrets and provider keys on the server. Keep local exam persistence limited to a per-attempt pending-answer journal needed for recovery; do not make it an independent database or scoring authority.

## 6. Stage 1 inspection checklist

- [x] Identified the production Express API and the existing React/Vite client.
- [x] Mapped student authentication, profile, assignments, exam attempt, result and notification routes.
- [x] Verified the answer-key/result-visibility boundary and server timing/evaluation behavior.
- [x] Identified native authentication, password recovery, offline synchronization and push-notification gaps.
- [x] Stage 1 inspection itself made no changes to the existing website or backend. Stage 3 later added only the approved native auth contract to `cet-api`; the website remains unchanged.

**Stage 3 validation:** `node --test cet-api/test/native-auth-routes.test.js` passes. It verifies native tokens appear only after MFA, browser sessions remain cookie-only, admin accounts cannot use the student native flow, and native refresh/session/logout use server-side revocation. No production API credentials or live student accounts were used.

## Source files inspected

- [`cet-api/server.js`](../cet-api/server.js)
- [`cet-api/routes/authRoutes.js`](../cet-api/routes/authRoutes.js)
- [`cet-api/routes/mockTestAssignmentRoutes.js`](../cet-api/routes/mockTestAssignmentRoutes.js)
- [`cet-api/routes/testRoutes.js`](../cet-api/routes/testRoutes.js)
- [`cet-api/routes/userRoutes.js`](../cet-api/routes/userRoutes.js)
- [`cet-api/routes/notificationRoutes.js`](../cet-api/routes/notificationRoutes.js)
- [`cet-api/middleware/auth.js`](../cet-api/middleware/auth.js)
- [`cet-api/services/mockTestEvaluation.js`](../cet-api/services/mockTestEvaluation.js)
- [`cet-prep-pro/src/lib/api.ts`](../cet-prep-pro/src/lib/api.ts)
- [`cet-prep-pro/src/components/AssignedMockTests.tsx`](../cet-prep-pro/src/components/AssignedMockTests.tsx)
- [`cet-prep-pro/src/components/TestInterface.tsx`](../cet-prep-pro/src/components/TestInterface.tsx)
- [`cet-prep-pro/src/components/RichQuestionContent.tsx`](../cet-prep-pro/src/components/RichQuestionContent.tsx)
- [`render.yaml`](../render.yaml)
