# ADR-0010: Kotlin contract copies are checked by a test (INV-11)

- Status: accepted
- Date: 2026-12-12

## Context

Native code cannot import `@scry/shared`, so Kotlin keeps copies of the contract: `IncidentAck.kt` (the
`INSTALL_HEADER` and `AUTH_HEADER` headers, and the actions from `IncidentAckRequest.action`), `AlarmPayload.fromMap`
(the FCM data keys from `AlarmPush`), and `KINDS` in `Permissions.kt` (from `PERMISSION_KINDS` in
`modules/scry-native/src/types.ts`). If a copy drifts, the alarm breaks silently: Red Phone shows default values and
the ack is rejected.

## Options

1. Generate Kotlin from the zod schemas: a generator and a build step for three lists.
2. A vitest test reads the `.kt` files as text and compares the literals with the exports of `@scry/shared` and
   `types.ts`. An empty regex match fails the test, so it cannot pass by accident.

## Decision

Option 2, as a new rule:

- **INV-11**: the Kotlin contract copies (`IncidentAck`, `AlarmPayload.fromMap`, `Permissions.KINDS`) match
  `@scry/shared` and `types.ts`. Check: `apps/mobile/modules/scry-native/contract.test.ts`.

## Consequences

- A change to `AlarmPush`, `IncidentAckRequest.action` or `PERMISSION_KINDS` needs the matching Kotlin change in the
  same branch. The `AlarmPush` fields `type`, `signature` and `cluster` are not read by the alarm screen and are
  excluded in the test.
- No new dependencies. Affected module: native (test only).
