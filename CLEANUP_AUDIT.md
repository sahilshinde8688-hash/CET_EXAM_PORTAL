# CET Exam Portal - Cleanup Audit

## Audit status

Status: Read-only audit complete. No project files or dependencies have been deleted or changed.

## Scope and architecture

- Web frontend: `cet-prep-pro/`
- Node.js backend: `cet-api/`
- Expo/React Native app: `CETNOVA-APP/`
- Supabase database and RLS migrations: `supabase/migrations/`
- Python email service: `cet-api/python-email-service/`
- Render deployment: `render.yaml`
- Vercel frontend deployment: `cet-prep-pro/vercel.json`
- Expo/EAS builds: `CETNOVA-APP/app.json`, `CETNOVA-APP/eas.json`
- Android native configuration: `CETNOVA-APP/android/`
- Expo native module: `CETNOVA-APP/modules/exam-kiosk/`

## Inventory

- Tracked Git files: 640
- Existing Git status: Flutter project files under `CETNOVA-FLUTTER/` are already deleted; one unrelated untracked path named `how --format=fuller --no-patch 8270763` is present.
- Filesystem recursive inventory: approximately 71,958 entries, dominated by installed dependencies and generated build artifacts.
- No exact duplicate tracked file content was found by SHA-256 comparison.
- Package manifests:
  - Web: `cet-prep-pro/package.json`
  - Frontend server helper: `cet-prep-pro/server/package.json`
  - Backend: `cet-api/package.json`
  - Expo app: `CETNOVA-APP/package.json`
  - Expo native module: `CETNOVA-APP/modules/exam-kiosk/package.json`

## Safe cleanup category

### A. Definitely unused - no verified deletions

No files are classified as definitely unused because direct import absence is not sufficient evidence in this repository.

### B. Potentially unused - retain and investigate

- `cet-prep-pro/public/education.backup.json`: backup-shaped public asset; backup name alone is not sufficient evidence of non-use.
- `tmp_fix.sql`: possible temporary SQL artifact, but SQL is not safely evaluated by filename alone.
- `cet-api/test_pg.js` and `cet-api/test_upload.js`: test/diagnostic scripts; may be referenced manually or used for incident recovery.
- Root animation JSON files and `education.json`: may be source assets for public or mobile content even when not imported by TypeScript.
- `cet-api/python-email-service/__pycache__/`: generated caches, but the directory is ignored and should be removed only as a targeted generated-artifact cleanup.
- `CETNOVA-APP/.expo/`: generated Expo runtime/cache data.
- `CETNOVA-APP/android/app/build/`, `CETNOVA-APP/android/build/`, Expo native-module build output, and `.gradle` caches: generated build output.
- `cet-prep-pro/dist/`: generated Vite output.
- `node_modules/` in all package roots: generated dependencies and must be restored by lockfiles; safe to clean locally but not to modify source evidence.
- `.venv/`: local Python environment and generated package cache.

### C. Essential - retained

- Authentication, MFA, CSRF, session, maintenance, and security middleware
- Student, admin, super-admin, exam, mock-test, integrity, and result features
- Supabase migrations and RLS policies
- API routes and backend services
- Environment templates and deployment configuration
- Expo/EAS/Android configuration
- Native exam-kiosk module
- Question banks, answer-key and question-content protection code
- Test suites and lockfiles

### D. Generated - can be regenerated

- `node_modules/`
- `dist/`
- `.expo/`
- Android Gradle/build outputs
- Python `__pycache__`
- `.venv/`

## Duplicate code and assets

- SHA-256 comparison found no exact duplicate tracked files.
- Multiple animation JSON files exist across root, web public assets, and `ICON ANIMATION/`; these require URL/asset-reference verification before consolidation.
- Duplicate package locations are dependencies or package caches, not source duplicates.
- The Flutter project appears deleted from the worktree and has not been restored or modified by this audit.

## Dependency cleanup

No npm dependency has been removed. A source-name/package-name scan did not identify a verified unused package with enough certainty to modify manifests safely.

Dependencies remain provisional:

- Web dependencies are all tied to application functionality or build/test tooling and require import-level confirmation before removal.
- Backend dependencies include security, email, OCR, PDF, spreadsheet, storage, cloud, Redis, and Supabase integrations.
- Expo dependencies include routing, secure storage, web, status bar, splash, linking, networking, Reanimated, and kiosk-native integration.
- Expo native-module manifest is a peer-dependency module and should remain unchanged.

## Recommended next cleanup after verification

1. Confirm the public assets by searching compiled output and runtime URLs.
2. Confirm temporary diagnostic and SQL files are not documented for operations use.
3. Use an install-based unused-package analyzer after baseline build/tests, then remove only packages with zero runtime/build/test references.
4. Remove only ignored generated directories after all baseline validations; preserve lockfiles and Android Gradle wrapper source configuration.
5. Re-run all frontend, backend, mobile, and native build checks after any cleanup.
