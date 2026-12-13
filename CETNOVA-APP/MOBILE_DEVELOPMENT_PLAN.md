# CETNova Mobile Application — Staged Development Plan

**Product:** Android companion app for the existing CETNova platform  
**Proposed stack:** React Native, Expo, Expo Router and TypeScript  
**Plan status:** Stages 1–3 complete; awaiting review before Stage 4.

## Guardrails

- The existing Express API and Supabase project remain authoritative.
- Do not modify the existing website or create a second backend/database.
- Build and validate one stage at a time; stop at each gate for review.

- Use Expo SecureStore for native authentication tokens after the API supports a secure native session.
- Use only student-scoped endpoints and respect server authorization, timing, scoring and result visibility.
- No paid dependencies without explicit approval.
- Do not describe the 500-student scenario as supported until it has been load-tested.

## Stages and acceptance gates

| Stage | Scope | Exit gate |
|---|---|---|
| **1. Repository inspection and API mapping — complete** | Identify website/backend boundaries; map verified routes, request/response behavior, security boundaries and gaps. | Report and plan reviewed by the owner. |
| **2. Expo foundation — implemented** | Create the Expo Router + TypeScript project in `CETNOVA-APP`; configure environment handling, native navigation shell, design tokens, light/dark/system theme choices, reusable empty states, app identity and EAS profiles. No API credentials or exam behavior in this stage. | TypeScript check, Expo package compatibility check and Android Metro export pass. Device/emulator visual review remains pending because Android SDK/ADB is unavailable in this environment. |
| **3. Authentication — implemented** | Native student login + existing MFA/TOTP setup/verification; mandatory temporary-password change; registration and pending-approval state; authenticated profile/session restore; secure logout; SecureStore persistence when “Keep me signed in” is selected. Preserve the existing support instructions for forgotten credentials. | Focused backend tests verify native tokens are returned only after MFA, browser login remains cookie-only, admin accounts cannot use the student app, and native refresh/session/logout work. Android SecureStore and real-device MFA verification remain pending device/EAS validation. |
| **4. Student dashboard** | Load profile, assigned-exam summary, upcoming/completed status, visible result summaries and in-app notification preview from existing endpoints. Add loading, empty, retry and offline states. | Contract-level tests confirm no fabricated/local-only student data and no hidden result leakage. |
| **5. Assigned mock examinations** | Assigned exam list/detail, schedule/status labels, attempt limits, instructions, start/resume, and server-returned question set. | Test upcoming/expired/unavailable/attempt-limit/resume cases against the existing API. |
| **6. Native examination engine** | Native question screen and palette, answer selection, next/previous, mark-for-review, rich text/math/images, app lifecycle handling and display of server-authorized remaining time. | Focused tests confirm selections survive navigation/backgrounding and question/option mapping is stable. |
| **7. Answer synchronization and submission reliability** | Per-attempt pending-answer journal, serialized/coalesced network synchronization, retry/backoff, reconnect behavior, unsynced indicators, duplicate-submit recovery and deadline handling. | Fault-injection tests cover drops, timeouts, retries, restart and deadline. Add server-side revision/conditional progress writes before asserting strict stale-request protection. |
| **8. Results and reports** | Visible scores and breakdowns, authorized question review/explanations, result history and native PDF/share/export if approved. | Tests verify invisible results and answer keys remain inaccessible until the server authorizes review. |
| **9. Notifications, profile and settings** | In-app notifications, read state, student profile details, local theme preference, logout/account actions. Add persistent notification preferences only if an API contract is approved. | API-backed profile and notification ownership verified. Push notifications and student preference storage require a separately approved backend integration because no such API was found. |
| **10. Android release validation** | EAS development/preview build, APK distribution build, production AAB profile, app icon/splash, signing/build documentation, device testing, store metadata and release checks. | APK installs and passes defined device smoke tests; AAB builds successfully. No capacity claims without load evidence. |

## Cross-stage engineering choices

### API client and types

- Centralize base URL, JSON handling, timeout/cancellation, structured HTTP errors and unauthorized-session handling.
- Build TypeScript models from the verified API shapes; do not substitute guessed endpoints.
- Use the `cet-api` origin from an explicit `EXPO_PUBLIC_API_URL`. Never place a service-role key, JWT signing key, mail credentials or other server secret in Expo public variables.
- Avoid direct Supabase reads/writes. The app uses the Express API for every exam-related operation.

### Authentication dependency

The current API's browser session remains HttpOnly-cookie based. The approved native extension accepts `nativeSession: true` on login and MFA verification, then returns the existing server-issued access/refresh credentials only after successful MFA for student accounts. Native refresh accepts the refresh token in the request body; logout revokes the associated server session. The app keeps credentials in Expo SecureStore when “Keep me signed in” is selected and otherwise retains them only in memory. Requests omit cookies and send the existing signed CSRF token in a header. Browser clients that omit the native flag retain the original cookie contract. Native refresh currently reuses the stored refresh token rather than rotating it; it remains revocable through the server session/refresh-token record.

### Exam state and offline behavior

- Maintain answers in in-memory screen state and a small, attempt-scoped local pending journal for recovery; this is not a separate exam database.
- Serialize progress requests. Coalesce queued snapshots so a retry does not intentionally send an older answer snapshot after a newer one.
- Display pending/synced/error status per attempt, retry on connectivity restoration, and keep submission disabled/clearly pending until the server responds.
- Do not use client time or client score as authority. The server start time, schedule, attempt status, submission result and visibility rules win.
- Because the existing progress endpoint has no monotonic revision guard, strict stale-write prevention requires a server-side conditional update. Deliver this in Stage 7 only after approval and focused compatibility tests.

### Native UI and content

- Use native screen layouts, Android back behavior and app navigation, not a WebView wrapper.
- Establish responsive spacing/type/color tokens and light/dark palettes before feature screens.
- Reuse existing CETNova branding assets where suitable; verify transparent/background treatment and Android adaptive-icon requirements during Stage 2.
- Prototype safe native rendering for the current Markdown/HTML/math question content and Cloudinary image URLs before committing to a renderer. Avoid injecting unsanitized HTML.

### Proposed Android identity

- **Application name:** `CETNova`
- **Confirmed application ID:** `com.cetnova.mobile`
- Verify package-ID availability and ownership before the first production release; changing it after publishing would create a different Android app.
- Configure separate EAS development/preview/production profiles. Produce an APK for direct testing and an AAB for production distribution only after Stage 10 approval.

## Approval sequence

1. Stage 2 foundation and Stage 3 authentication are implemented; `com.cetnova.mobile` is confirmed.
2. Review the native auth contract and Stage 3 work before moving to Stage 4 dashboard API integration.
3. Approve server-side monotonic answer synchronization before Stage 7 begins.

The website's source files are unchanged. Stage 3 adds only the opt-in native session contract to `cet-api`; it does not add exam APIs or modify exam behavior.
