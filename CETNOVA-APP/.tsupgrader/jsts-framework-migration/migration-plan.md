# React Native to Flutter Migration Plan

## Paths and guardrails

- Source: `CETNOVA-APP/` (Expo/React Native).
- Target: `CETNOVA-FLUTTER/` (Flutter/Dart), a sibling package so both native toolchains remain independent during review.
- The existing Express API, Supabase project, web portal, student-only native authorization, MFA rules, app identity, and server-side exam authority remain unchanged.
- Keep the source package, EAS profiles, and commands intact until the Flutter target passes parity checks and the user approves cutover.
- Official references: [Flutter for React Native developers](https://docs.flutter.dev/flutter-for/react-native-devs) and [Flutter app architecture](https://docs.flutter.dev/app-architecture). The Updater has no curated guide for this framework pair.

## Dependency-ordered work

| ID | Work item | Source evidence | Target design | Depends on | Validation | Status |
|---|---|---|---|---|---|---|
| M0 | Capture a trustworthy Expo source baseline | 12 route files, 7 shared components, `services/apiClient.ts`, Expo 58 config; lockfile preflight is aligned | Run the source eval plan before Flutter implementation; preserve the exact source tree and label failures | None | `typescript_validate_runtime` in standalone mode; 5 source checks passed; `npm ci` reproducibility assertion failed because required lockfile entries are missing | complete with pre-existing source install limitation |
| M1 | Create independent Flutter package and theme/navigation foundation | Expo app identity, light/dark/system palette, root route guards, 4 tabs | Flutter Android/iOS projects; preserve release ID/name/branding; responsive Material shell and loading/error navigation | M0 | Android package ID and app labels inspected; Flutter analyze and tests passed; debug APK build still pending | in progress |
| M2 | Port API client and session/auth state | API client and AuthProvider; login/MFA/session/refresh/logout/register/password reset contracts | Typed Dart API models/client with HTTPS validation, CSRF, timeouts, user-facing errors, secure session storage, and explicit auth states | M1 | Focused tests cover login payload/CSRF, MFA-only session creation, and invalid-code pending state; restore/refresh/logout integration remains incomplete | in progress |
| M3 | Port public auth screens | Login, MFA setup/verify, registration, mandatory reset and recovery-code screens | Native Flutter forms, validation, busy/error feedback, and guarded navigation | M2 | Flutter auth screens implemented; automated flow coverage and device review remain incomplete | in progress |
| M4 | Port shared appearance and student tabs | Home, assigned exams, results placeholder, profile/theme; reusable components | Equivalent native layouts, tab selection, system/light/dark theme persistence, refresh/loading/empty/error UI | M1, M2 | Flutter tabs and theme preference implemented; visual/device parity and broader widget tests remain incomplete | in progress |
| M5 | Port assigned-exam/question experience | Assigned-exam route and `MathQuestionContent.tsx` | Server start/resume, subject grouping, math/image content, answer palette, local attempt state, progress autosave, submission and server result | M2 | Core Flutter exam experience implemented; edge-case/API lifecycle coverage and device verification remain incomplete | in progress |
| M6 | Port native exam-integrity behavior | Eight-unit Expo Android kiosk module; lifecycle/network/navigation/screenshot callbacks | Flutter method/event channels and Android native implementation; keep the server event vocabulary and queue/retry semantics; implement iOS equivalent if the source-supported surface is retained | M2, M5 | Android/iOS channel implementations exist; Android build and device checks plus iOS toolchain validation remain blocked/pending | in progress |
| M7 | Cross-cutting parity and target validation | Expo app config, 4 branded assets, HTTPS origin, Expo/EAS workflow | Flutter build config, branding, accessibility, links, error boundaries, secure storage, Android/iOS platform declarations | M1–M6 | Target standalone eval plan added; Dart analyze and 7 tests passed; APK build and platform/API/device parity gates pending | in progress |
| M8 | Review target and request cutover approval | Expo package remains production/default | Provide target run/build commands and known platform/environment gaps; do not alter default commands or remove Expo without approval | M7, all parity gates | User review and explicit approval | blocked |
| M9 | Cut over scripts/CI/release and remove Expo only after approval | `package.json`, EAS profiles, `app.json`, source/native module | Make Flutter the default, update all real consumers, validate repository consumers, then remove Expo | M8 approval | Clean-terminal Flutter install/build/test/run; repository consumer checks; final standalone runtime result | blocked |

## Contract changes

| Contract | Source value | Target value | Why required | Alternatives considered | Validation evidence | Approval status |
|---|---|---|---|---|---|---|
| Android application identity | `CETNova` / `com.cetnova.mobile` | Preserve for release; debug suffix only for side-by-side review if needed | Preserve installed app identity | New production ID is a different app and is not acceptable by default | Inspect Flutter manifest and build output | preserved |
| API origin | `EXPO_PUBLIC_API_URL`; EAS profiles use `https://cet-exam-portal-1.onrender.com` | Keep `EXPO_PUBLIC_API_URL` name and same HTTPS origin via Dart compile-time define | Maintain deployed API contract without secrets | New API or changed origin would alter deployment behavior | Config/request tests and target build evidence | preserved |
| Auth/security | Student-only sessions; backend MFA before token issuance; opt-in secure persistence | Same API policy and flow using Flutter secure storage | Preserve user access and security | MFA bypass, local auth, direct Supabase, or plaintext storage are prohibited | Auth tests, secure-storage tests, source parity evidence | preserved |
| Exam integrity and authority | API controls timing/scoring/attempts; native integrity alerts and managed Android kiosk | Preserve server authority/event schema and port supported native behaviors | Keep existing exams and security expectations | Client authority or removing alerts is a product/security change | API tests, Flutter tests, Android device test evidence | preserved |
| Empty result/dashboard functionality | Existing app displays placeholders; no mobile results/history/notification endpoint is wired | Preserve the placeholders unless a verified API contract already exists | Avoid fabricated user-visible data or backend scope expansion | Inventing data/endpoints is not accepted | Source/target screen comparison | preserved |
| Development/release commands | Expo `npm` commands and EAS APK/AAB profiles | Flutter CLI build/run/test; Expo remains default during review | Flutter owns its native build and plugin integration | Keep Expo default until approved cutover | Target builds and real consumer review | unapproved |
| Build configuration/toolchain | Expo `.env`/EAS injection; Node engine unspecified | Dart `--dart-define`; Flutter SDK required | Flutter compile-time values and SDK are distinct from Expo/Node | Preserve runtime-loaded config or alter variable name only if required | Config tests, target build, SDK compatibility check | unapproved |

## Gate

No cutover work may begin until all source-baseline checks pass on the target (or a user-approved intentional difference is recorded), no migration item is partial, material contract changes are approved, and all repository-level consumers have been run or explicitly marked blocked with evidence.
