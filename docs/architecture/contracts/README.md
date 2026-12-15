# Contracts between modules

The source of truth is code in `packages/shared`:

- `packages/shared/src/api/`: zod schemas for the v1 API DTOs, the FCM payloads and the WebSocket messages.
- `packages/shared/test-vectors/entities.json`: the entity grammar, shared by TypeScript and Kotlin.
- `packages/shared/fixtures/`: reference responses used by mocks and tests.

The `scry_guard` program interface is the internal contract between `server` and `guard`: `programs/scry-guard/idl/scry_guard.json`.

A contract change needs an ADR, accepted by both leads, and tasks for the owners of every affected module. Until a neighbouring module is ready, work against a mock of its contract.
