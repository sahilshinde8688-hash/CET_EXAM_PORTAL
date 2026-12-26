# CETNova Android App

The companion app is built with Expo, Expo Router, React Native and TypeScript. It will use the existing CETNova Express API; it does not connect directly to Supabase.

## Current stage

The Expo navigation/theme foundation, native student authentication and assigned-exam flow are implemented. Login follows the existing MFA/TOTP flow, honors mandatory first-login password changes, and account requests use the existing registration endpoint. Session credentials are kept in Expo SecureStore when “Keep me signed in” is selected. The Exams tab polls for admin assignments every 15 seconds while active, supports scheduled/available/resumable states, and starts the existing server-authoritative timed exam. Questions and answer choices render LaTeX with KaTeX. Answers autosave to the API and submissions use server-side evaluation and result-visibility rules. Results history and notification data are not connected yet.

## Flutter migration

A parallel Flutter implementation is being developed in [`CETNOVA-FLUTTER`](../CETNOVA-FLUTTER/README.md). Expo remains the current development and release default; do not treat the Flutter package as a production replacement until its platform/device parity gates pass and cutover is explicitly approved.

Stage 3 validation completed: `npm run typecheck`, `npx expo install --check`, `npm audit`, Expo web/Android bundle exports, and `node --test cet-api/test/native-auth-routes.test.js`. The API tests cover post-MFA native token issuance, student-only native login, browser cookie compatibility, native refresh, session lookup and logout revocation. The web preview intentionally disables sign-in rather than storing credentials outside SecureStore. Native device/emulator review and APK/AAB builds still require Android tooling or EAS account/project setup.

The API host is configured through `EXPO_PUBLIC_API_URL`. For Expo Go on a physical device, set `.env` to your computer's Wi-Fi IPv4 and the local API port (for example, `http://192.168.1.10:5000`); do not use `localhost`, which would refer to the phone. The computer and phone must be on the same Wi-Fi, and the API must be running. Local HTTP to private IPv4 addresses is allowed only in Expo development; production builds require HTTPS. The production API origin must be active before using it. Do not put backend secrets or Supabase service-role credentials in Expo public variables.

## Local development

```powershell
npm install
npm start
npm run typecheck
```

Press `a` in Expo CLI to open the Android app on an available emulator/device. No Android emulator or connected device is configured by this repository.

## EAS Android profiles

The preview APK and production AAB profiles embed the deployed CETNova API origin (`https://cet-exam-portal-1.onrender.com`). Keep this URL pointed at the active `cet-api` deployment; local `.env` values are for development and are not used by these EAS profiles.

After authenticating with Expo and linking this app to the intended EAS project:

```powershell
npx eas build --platform android --profile development
npx eas build --platform android --profile preview
npx eas build --platform android --profile production
```

The preview profile produces an installable APK; production produces an AAB. EAS credentials and project linking must be configured by the owner before running cloud builds.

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

## Stage 3 scope boundary

The website was not modified. The backend change is limited to opt-in native token delivery after MFA and native refresh/logout support; browser cookies remain the default. Student dashboard/exam/result data is still not integrated. Native refresh reuses the server-revocable refresh token instead of rotating it. The answer-versioning change remains a separate approval gate described in [`API_INTEGRATION_REPORT.md`](./API_INTEGRATION_REPORT.md).
