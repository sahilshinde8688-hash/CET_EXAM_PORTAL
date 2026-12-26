# CETNova Flutter app

This package is the parallel Flutter implementation of the CETNova student
mobile app. The existing Expo package remains the current release and
development default; this migration is not yet a production cutover.

The Flutter app uses the existing CETNova API and does not connect directly to
Supabase. It keeps backend MFA/TOTP verification, stores remembered native
sessions with platform secure storage, and leaves exam timing, scoring,
attempt limits, and result visibility under server control.

## Requirements

- Flutter SDK and Dart SDK versions compatible with `pubspec.yaml`
- Android SDK and Java for Android builds
- For iOS builds, macOS with Xcode

## Run and validate

From this directory:

```powershell
flutter pub get
flutter analyze
flutter test
flutter run --dart-define=EXPO_PUBLIC_API_URL=https://cet-exam-portal-1.onrender.com
```

By default, the app uses the deployed API at
`https://cet-exam-portal-1.onrender.com`. For a local backend during a debug
build, pass its reachable address:

```powershell
flutter run --dart-define=EXPO_PUBLIC_API_URL=http://10.0.2.2:5000
```

`10.0.2.2` addresses the host computer from the standard Android emulator.
For a physical device, use the computer's LAN IPv4 address and ensure both
devices can reach the backend. Private-network HTTP is allowed only in debug
builds; release builds require HTTPS.

## Android builds

Create a debug APK for installation/testing:

```powershell
flutter build apk --debug --dart-define=EXPO_PUBLIC_API_URL=https://cet-exam-portal-1.onrender.com
```

The APK is written to
`build\app\outputs\flutter-apk\app-debug.apk`.

The release build currently has no production signing configuration. Before
publishing, configure the owner's Android signing credentials outside source
control, review the release API URL, and complete Android device and store
validation. Do not distribute a debug-signed APK as a production release.

## Migration status

Authentication screens, MFA-gated sessions, student tabs, assigned exams, the
exam-taking flow, and native exam-integrity channels have been ported. Automated
Dart analysis and tests are available in this package. Platform/device parity,
including iOS compilation and real-device exam-integrity behavior, is not yet
fully verified. Expo configuration, EAS profiles, and release commands remain
unchanged until parity review and explicit cutover approval.
