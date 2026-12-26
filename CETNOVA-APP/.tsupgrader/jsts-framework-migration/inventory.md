# CETNova Mobile Migration Inventory

## Scope and topology

- Repository: `CET_EXAM_PORTAL` monorepo.
- Source package: `CETNOVA-APP` (Expo, React Native, TypeScript).
- Target package: `CETNOVA-FLUTTER` (Flutter/Dart), to be created beside the source package.
- Reason for a sibling package: Expo prebuild and Flutter each own incompatible Android/iOS project roots and plugin registries. Keeping both runtimes independently buildable avoids sharing generated native projects or replacing the working app before parity review.
- Backend: `cet-api` remains the authoritative Express API; the Flutter app must not connect directly to Supabase or change server authorization.
- Framework guidance: Flutter's official [React Native developers guide](https://docs.flutter.dev/flutter-for/react-native-devs) documents the Dart/widget/runtime mapping; Flutter's [app architecture guide](https://docs.flutter.dev/app-architecture) recommends separation of UI and data concerns. Neither is a project-specific automated migration guide. No curated React Native-to-Flutter pair guide exists in the Updater.

## Source framework and build

- Expo SDK `~58.1.5`, React Native `0.88.2`, React `19.3.0`, TypeScript `~6.0.3`, Expo Router `~58.1.2`.
- Android application ID: `com.cetnova.mobile`; display name: `CETNova`; URL scheme: `cetnova`.
- EAS preview builds an APK and production builds an AAB. Both profiles inject `https://cet-exam-portal-1.onrender.com`.
- Local source commands: `npm start`, `npm run android`, `npm run ios`, `npm run web`, `npm run typecheck`.
- The source originally had no test script or test runner. To make the baseline reproducible, a focused Vitest 4.1.12 suite and `npm test` command now exercise the native login/MFA HTTP contract; these tests were run against the unported source and pass (3 tests). The README also documents `npm run typecheck`, `npx expo install --check`, Android/web Expo exports, and focused backend native-auth tests.
- `package.json` and `package-lock.json` have matching direct dependency specifications (24 runtime dependencies and 3 dev dependencies after adding Vitest), and no git/file/workspace dependencies or lifecycle-script packages were found in the lock graph. **Clean-install preflight failed:** `npm ci` reported that the lockfile omits `react-native-gesture-handler@3.5.2`, `@types/react-test-renderer@19.3.1`, multiple `@react-native/*@0.89.1` packages, and their Babel/Flow transitive packages. The lockfile is already modified in the worktree; it will not be rewritten as a baseline workaround. Native Expo modules are present, but install hooks were not found.
- No `.github/workflows` files were found for this package. The repository has no declared Node `engines` floor.
- The worktree already contains extensive unrelated, uncommitted changes. The baseline will capture the current source-package snapshot without reverting or absorbing those changes.

## Discovered source units

Counts are based on the package tree; generated `node_modules`, Expo cache, and Gradle build output are excluded.

| Family | Exact count | Source evidence and behavior |
|---|---:|---|
| Expo Router files | 12 | 10 screens (`login`, `mfa`, `register`, `reset-password`, home, exams, results, profile, assigned exam, not-found) plus root and tab layouts. |
| Shared React components | 7 | Auth/session/theme components, empty state, choice pill, and math-question WebView renderer. |
| API client | 1 | `services/apiClient.ts`; CSRF, timeout/error handling, native auth, assigned exams, progress, integrity events, and submission. |
| Theme definition | 1 | `constants/theme.ts`; light/dark palette and shared spacing. |
| Image assets | 4 | CETNova brand logo, app icon, adaptive icon, and splash image. |
| Custom exam-kiosk module | 8 | Expo module manifest/package/source, Android manifest/resources, device-admin receiver, and Kotlin module. Generated Gradle intermediates are excluded. |

### Behavior and integration inventory

1. **Authentication and routing:** student-only login; password verification is followed by backend TOTP/recovery-code verification; setup-required QR/manual secret; optional SecureStore persistence; restore/refresh/logout; mandatory password reset; account registration; route guards distinguish loading, signed-out, MFA-in-progress, and signed-in.
2. **API contract:** HTTPS origin from `EXPO_PUBLIC_API_URL`; requests omit cookies, obtain/attach CSRF tokens for writes, and use bearer access tokens. The native-session flag is used only on the established login/MFA/refresh endpoints. Errors are surfaced to the user.
3. **Tabs and settings:** home quick links, assigned-exam overview, intentionally empty results placeholder (no results API is connected), profile/session display, sign-out, and local light/dark/system appearance choice.
4. **Assigned-exam list:** polls every 15 seconds while active, refreshes on foreground, displays schedule/attempt state, and supports available/resumable server assignments.
5. **Exam engine:** server starts or resumes attempts and owns time, order, grading, and submission. The client restores server answers, stores attempt-scoped question status and pending integrity events securely, debounces and serializes progress saves, retries submission, and shows server submission results.
6. **Question interaction:** subject sections, question navigation, status palette (answered/marked/not answered/answered-marked/not visited), review marking, answer clearing, report issue guidance, text scaling, images, HTML text cleanup, and KaTeX math display.
7. **Exam integrity:** tracks app background/foreground, visible system UI, screenshot/screen-recording events where supported, network changes, and unexpected exits. Events are queued locally and sent to the API; server violation counts and auto-submission policy are authoritative. Android uses `FLAG_SECURE`, Android 14 screenshot callbacks, Android 15 screen-recording callbacks, immersive system bars, and optional managed-device Lock Task mode.
8. **Platform surface:** Expo config declares Android and iOS; iOS uses Expo screen-capture prevention and app-switcher protection. Android native device-owner behavior and the generated Android app are not interchangeable with Flutter's generated native project.

## Baseline status

- **Current status:** source-baseline-blocked pending the independent assertions; clean-install reproducibility is a known source-graph failure, not a Flutter regression.
- Planned source checks: TypeScript no-emit, focused Vitest tests, Android/web Expo bundle exports, and Expo dependency compatibility.
- Required baseline state: capture the current checked-out source package before Flutter implementation edits; report any harness/environment failure separately from an application failure.
- The first validator run stopped at the lock-preserving `npm ci` setup step. The plan now records clean-install reproducibility as an assertion so other independent checks can still run against the already installed, tested dependency tree.

## Contract changes

| Contract | Source value | Target value | Why required | Alternatives considered | Validation evidence | Approval status |
|---|---|---|---|---|---|---|
| Android application identity | `CETNova`, `com.cetnova.mobile` | Preserve both for release; use a distinct debug suffix only if needed for side-by-side installation | Preserve app update identity and installed-user data | New application ID would create a separate Play Store app | Flutter Android build and manifest inspection; release ID must match source | preserved |
| API origin | `EXPO_PUBLIC_API_URL`; EAS preview/production use `https://cet-exam-portal-1.onrender.com` | Preserve the same compile-time variable name and origin for Flutter builds | Keep the app connected to the existing public CETNova API without embedding server secrets | A different build-time variable or API service would break current deployment configuration | API URL parsing and authenticated contract tests; build configuration inspection | preserved |
| Authentication and authorization | Student-only native login; mandatory backend MFA; tokens persisted only with explicit remember choice in SecureStore | Preserve backend MFA and student-only policy; use Flutter secure storage | Maintain the established security contract and native session lifecycle | Password-only login, direct Supabase access, or local authentication are not acceptable | API contract tests plus secure-storage/session tests; no credentials in logs | preserved |
| Exam authority and integrity | Server-authoritative schedule, timer, attempts, answers, scoring, visibility, integrity counts; Android/iOS native protection | Preserve API requests and supported native protections; no client-side scoring or bypass | Keep existing exam/security behavior and backend policy | Client-only timing/scoring or removing alerts/protection would change product/security behavior | Unit tests, Android build, native/emulator test; device-owner provisioning remains environment-dependent | preserved |
| Results, dashboard, notifications | Results screen is an empty placeholder; profile notes dashboard/results/notification data are not connected | Preserve existing empty-state behavior; do not invent endpoints/data | The current API surface does not expose these screens in this native app | Guessing endpoints or showing local/demo data | Source/target behavior comparison and API inventory | preserved |
| Development and release commands | `npm start`, Expo Android/iOS commands, EAS preview APK and production AAB | Flutter `flutter run`, `flutter build apk`, `flutter build appbundle`; source commands remain intact during review | Flutter owns its own build/runtime and native project structure | Keep Expo as the default until explicit cutover review | Target build/runtime validation; repository consumer and release workflow review | unapproved |
| Build configuration | Expo `.env` plus EAS `env` injection; no Node `engines` declaration | `--dart-define=EXPO_PUBLIC_API_URL=...`; Flutter SDK required for target build | Flutter compile-time configuration differs from Expo bundling | Runtime-loaded config or a new variable name changes shipped/configuration behavior | Target API-config tests and build with the production origin; Flutter minimum-version evidence | unapproved |
