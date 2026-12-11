# ADR-0005: Test dependencies of the scry-native module

- Status: accepted
- Date: 2026-12-11

## Context

ADR-0004 lists the allowed Gradle dependencies of `scry-native` and requires an ADR for any other. The module's pure
Kotlin logic (parsing the alarm payload, building the ack request) needs unit tests
(`./gradlew :scry-native:testDebugUnitTest`), and those need JUnit.

## Options

1. `testImplementation 'junit:junit:4.13.2'`: the standard for Android modules; it does not ship in the APK.
2. No Kotlin unit tests, emulator checks only: slow, and CI catches no regressions.

## Decision

Option 1. `junit:junit` (4.13.x) is the only allowed `testImplementation` dependency. Robolectric, Mockito and other
test libraries need a new ADR.

## Consequences

- No automated check; code review compares the module's `build.gradle` with ADR-0004 and ADR-0005.
- npm dependencies do not change.
- Affected module: native. The release APK does not change. The CI `android` job runs these tests.
