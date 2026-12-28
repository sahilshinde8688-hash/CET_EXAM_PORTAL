# CETNova Android App

The companion app is built with Expo, Expo Router, React Native and TypeScript. It will use the existing CETNova Express API; it does not connect directly to Supabase.

## Current stage

The Expo navigation/theme foundation, student authentication and assigned-exam flow work on native and web. Student authenticator MFA is optional unless enabled for the account or required by policy; existing TOTP remains enforced when enabled. Login honors mandatory first-login password changes and account requests use the existing registration endpoint. When student persistence is permitted by policy and selected at sign-in, native session credentials are kept in Expo SecureStore and refreshed while foregrounded; optional biometric unlock gates session restoration. The Profile screen supports authenticator setup, device review/revocation, and sign-out from all devices. Web continues to use the API's HttpOnly cookie session and does not store bearer tokens in browser storage. The Exams tab polls for admin assignments every 15 seconds while active, supports scheduled/available/resumable states, and starts the existing server-authoritative timed exam. Questions and answer choices render LaTeX with KaTeX. Answers autosave to the API and submissions use server-side evaluation and result-visibility rules. Released results include a complete solutions-booklet PDF export generated from the owner-authorized review endpoint; native platforms open the system share/save sheet and web opens the print dialog.

## Flutter migration

A parallel Flutter implementation is being developed in [`CETNOVA-FLUTTER`](../CETNOVA-FLUTTER/README.md). Expo remains the current development and release default; do not treat the Flutter package as a production replacement until its platform/device parity gates pass and cutover is explicitly approved.

Stage 3 validation completed: `npm run typecheck`, `npx expo install --check`, `npm audit`, Expo web/Android bundle exports, and `node --test cet-api/test/native-auth-routes.test.js`. The API tests cover post-MFA native token issuance, student-only native login, browser cookie compatibility, native refresh, session lookup and logout revocation. In local web development, run the API locally; Expo web on localhost uses `http://localhost:5000` by default (or set `EXPO_PUBLIC_WEB_API_URL`). Production web hosting must be an exact allowed origin in the API's `CORS_ORIGINS` configuration; do not allow arbitrary origins for credentialed cookie auth. Native device/emulator review and APK/AAB builds still require Android tooling or EAS account/project setup.

The native API host is configured through `EXPO_PUBLIC_API_URL`. For Expo Go on a physical device, set `.env` to your computer's Wi-Fi IPv4 and the local API port (for example, `http://192.168.1.10:5000`); do not use `localhost`, which would refer to the phone. The computer and phone must be on the same Wi-Fi, and the API must be running. Expo web on localhost uses the local API at port 5000 by default; override it with `EXPO_PUBLIC_WEB_API_URL` if needed. Production web deployments use `EXPO_PUBLIC_API_URL` and require that the exact frontend origin be allowed by the API's credentialed CORS configuration. Local HTTP to private IPv4 addresses is allowed only in Expo development; production builds require HTTPS. Do not put backend secrets or Supabase service-role credentials in Expo public variables.

## Local development

```powershell
npm install
npm start
npm run typecheck
```

Press `a` in Expo CLI to open the Android app on an available emulator/device. No Android emulator or connected device is configured by this repository.

To run the web app, start `cet-api` locally in one terminal and run `npx expo start --web` from this directory in another. The API must be configured for development and listening on port 5000, or `EXPO_PUBLIC_WEB_API_URL` must point to a compatible API whose CORS allowlist includes the web origin.

## EAS Android profiles

The preview APK and production AAB profiles embed the deployed CETNova API origin (`https://cet-exam-portal-1.onrender.com`). Keep this URL pointed at the active `cet-api` deployment; local `.env` values are for development and are not used by these EAS profiles.

After authenticating with Expo and linking this app to the intended EAS project:

```powershell
npx eas build --platform android --profile development
npx eas build --platform android --profile preview
npx eas build --platform android --profile production
```

The preview profile produces an installable APK; production produces an AAB. EAS credentials and project linking must be configured by the owner before running cloud builds.

## APK self-updates

Open **Profile → App Updates** to check the latest non-prerelease GitHub Release. CETNova reads its installed version from `expo.version`, compares it with the release's SemVer tag (for example `v1.0.1`), and downloads the APK asset listed by the GitHub Releases API. Publish exactly one universal `.apk` asset per release. The current published `v1.0.0` release is recognized as the latest for an installed `1.0.0` app.

For a critical security fix, add this exact hidden marker to the GitHub Release notes:

```html
<!-- CETNOVA-MANDATORY-UPDATE: true -->
```

Android builds check for mandatory updates on startup, rechecking GitHub at most once per hour. A newer mandatory release blocks normal navigation (an active exam is allowed to finish) until the user installs the update. **Check for Updates** in Settings always checks GitHub immediately. Release-check failures are shown in Settings; a failed automatic check does not block app startup.

APK installation uses Android's package installer and always requires the user's confirmation. On Android 8 and newer, the user may need to enable **Allow from this source** for CETNova in Android's **Install unknown apps** settings. CETNova cannot grant this permission or install an APK silently. Android also rejects an APK if its package ID or signing certificate does not match the installed app. Use the same EAS project and signing credentials for every APK release.

For each release, update `expo.version` in `app.json` to the same `X.Y.Z` version as the GitHub tag, then build and upload the generated preview APK to that release:

```powershell
Set-Location .\CETNOVA-APP
npm install
npx eas-cli build --platform android --profile preview
```

The preview profile builds an APK and automatically increments the remote Android `versionCode`, which is required for Android to accept an in-place update. Publish the APK as an asset on the matching GitHub Release (for example tag `v1.0.1`). Do not use the production profile for this flow; it produces an AAB, not an installable APK.

## Exam full-screen monitoring

The exam screen hides Android system bars in Expo Go and the standalone app. If a student backgrounds the app or reveals system navigation while an attempt is active, CETNova records an exam alert for the administrator. This reports leaving the exam screen; it cannot determine whether copying occurred.

Expo Go and ordinary standalone installs cannot prevent app switching. Enforced Android Lock Task mode still requires a standalone APK on a dedicated, organization-managed device.

For administrator alerts, apply the root `20261224000000_mock_test_fullscreen_events.sql` and `20261225000000_mock_test_exam_integrity_policy.sql` migrations, then deploy the updated `cet-api` and admin portal. Android screenshot alerts require Android 14 or newer and the standalone app build; Expo Go cannot load the custom native screenshot detector.

For enforced kiosk mode, use a dedicated Android device managed by CETNova or its organization. After installing the APK on a device eligible for device-owner provisioning, run:

```powershell
adb shell dpm set-device-owner com.cetnova.mobile/expo.modules.examkiosk.ExamDeviceAdminReceiver
```

Android device-owner provisioning is restricted (for example, the device generally must be freshly set up without user accounts). Do not run this on a personal device; use your organization's device-management process or a dedicated test device. When Android confirms Lock Task mode, CETNova locks the exam until server-confirmed submission; otherwise, the exam runs fullscreen and exit alerts are sent to the administrator.

## App identity

- Display name: `CETNova`
- Confirmed Android application ID: `com.cetnova.mobile`

Confirm package-ID availability and ownership before publishing. Changing the ID after publishing creates a different Play Store application.

## Authentication session rollout

The authentication rollout requires the Supabase role-policy migration and updated API before new login behavior is available. Do not build or distribute a new Android package until explicitly approved. The answer-versioning change remains a separate approval gate described in [`API_INTEGRATION_REPORT.md`](./API_INTEGRATION_REPORT.md).
