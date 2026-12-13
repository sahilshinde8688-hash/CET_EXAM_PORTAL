# CETNova Android App

The companion app is built with Expo, Expo Router, React Native and TypeScript. It will use the existing CETNova Express API; it does not connect directly to Supabase.

## Current stage

Stages 2 and 3 provide the Expo navigation/theme foundation and native student authentication. Login follows the existing MFA/TOTP flow, honors mandatory first-login password changes, and account requests use the existing registration endpoint. Session credentials are kept in Expo SecureStore when “Keep me signed in” is selected. Profile shows the authenticated student and supports logout. Dashboard, assigned exams, results and notification data are not connected yet.

Stage 3 validation completed: `npm run typecheck`, `npx expo install --check`, `npm audit`, Expo web/Android bundle exports, and `node --test cet-api/test/native-auth-routes.test.js`. The API tests cover post-MFA native token issuance, student-only native login, browser cookie compatibility, native refresh, session lookup and logout revocation. The web preview intentionally disables sign-in rather than storing credentials outside SecureStore. Native device/emulator review and APK/AAB builds still require Android tooling or EAS account/project setup.

The API host is configured through `EXPO_PUBLIC_API_URL`. Copy `.env.example` to `.env` for local work and confirm the deployed `cet-api` URL before integrating API calls. Do not put backend secrets or Supabase service-role credentials in Expo public variables.

## Local development

```powershell
npm install
npm start
npm run typecheck
```

Press `a` in Expo CLI to open the Android app on an available emulator/device. No Android emulator or connected device is configured by this repository.

## EAS Android profiles

After authenticating with Expo and linking this app to the intended EAS project:

```powershell
npx eas build --platform android --profile development
npx eas build --platform android --profile preview
npx eas build --platform android --profile production
```

The preview profile produces an installable APK; production produces an AAB. EAS credentials and project linking must be configured by the owner before running cloud builds.

## App identity

- Display name: `CETNova`
- Confirmed Android application ID: `com.cetnova.mobile`

Confirm package-ID availability and ownership before publishing. Changing the ID after publishing creates a different Play Store application.

## Stage 3 scope boundary

The website was not modified. The backend change is limited to opt-in native token delivery after MFA and native refresh/logout support; browser cookies remain the default. Student dashboard/exam/result data is still not integrated. Native refresh reuses the server-revocable refresh token instead of rotating it. The answer-versioning change remains a separate approval gate described in [`API_INTEGRATION_REPORT.md`](./API_INTEGRATION_REPORT.md).
