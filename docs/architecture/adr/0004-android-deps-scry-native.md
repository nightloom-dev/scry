# ADR-0004: Gradle dependencies of the scry-native module

- Status: accepted
- Date: 2026-12-11

## Context

The native module `apps/mobile/modules/scry-native` (ADR-0003: components in the module's Android library, manifest
merged) pulls Android libraries directly in its `android/build.gradle`. These are outside the npm and Cargo
manifests. An early overlay prototype showed that `OverlayActivity : ReactActivity` needs an AppCompat theme, hence
a direct `androidx.appcompat` dependency. The module also needs ML Kit Text Recognition v2 (bundled) for OCR and
Firebase Cloud Messaging with its own `FirebaseMessagingService`.

## Decision

The allowed Gradle dependencies of `scry-native` (latest stable versions at the time, compatible with React Native
0.88 and the template's AGP; pinned in the module's `build.gradle`):

- `androidx.appcompat:appcompat`: the `ReactActivity` theme for `OverlayActivity` (already transitive through
  `react-android`; direct for clarity).
- `com.google.mlkit:text-recognition`: OCR with the bundled model (works without Google Play services on the
  emulator).
- `com.google.firebase:firebase-messaging` (plus the `com.google.gms.google-services` plugin through the config plugin
  and prebuild): FCM; the alarm is handled natively, without JS.
- `androidx.security:security-crypto`: `EncryptedSharedPreferences` for `setSession`, so the native incident ack
  works without JS.
- `com.facebook.react:react-android`: `compileOnly` only (the `ReactActivity` and `ReactHost` APIs; at runtime it
  comes from the app, ADR-0003).

Any other Gradle dependency of the module needs a new ADR.

## Consequences

- No automated check covers Gradle; code review compares the module's `build.gradle` with this list.
- npm and Cargo dependencies do not change.
- Affected module: native. `google-services.json` is not committed; without it the build has no FCM.
