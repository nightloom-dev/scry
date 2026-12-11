# Contracts between modules

The source of truth is code in `packages/shared`:

- `packages/shared/src/api/`: zod schemas for the v1 API DTOs, the FCM payloads and the WebSocket messages.
- `packages/shared/test-vectors/entities.json`: the entity grammar, shared by TypeScript and Kotlin.
- `packages/shared/fixtures/`: reference responses used by mocks and tests.

The `scry_guard` program interface is the internal contract between `server` and `guard`: `programs/scry-guard/idl/scry_guard.json`.

A contract change needs an ADR ([adr/](../adr/)). In the same change, update the Kotlin copies in `scry-native` (`apps/mobile/modules/scry-native/contract.test.ts` fails on drift) and keep the fixtures valid against their schemas (`e2e/api/ac-0.3.test.ts`).
