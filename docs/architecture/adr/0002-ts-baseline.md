# ADR-0002: TypeScript toolchain baseline

- Status: accepted; the `src/modules` layout and Playwright replaced by ADR-0003
- Date: 2026-12-11

## Context

Build, lint, tests, end-to-end scenarios and architecture boundaries must be checked by a machine, the same way
locally and in CI.

## Decision

- `typescript` (`tsc --noEmit`, strict) is the build; `eslint` with `@eslint/js` and `typescript-eslint` is the lint.
- `dependency-cruiser` enforces module boundaries: `src/modules/<m>/` imports other modules only through
  `src/contracts/`; no cycles; production code does not import tests.
- `vitest` runs unit and integration tests.
- `@playwright/test` runs end-to-end scenarios, one file per acceptance scenario: `e2e/ac-<n>.spec.ts`.
- `@types/node` provides runtime types.

## Consequences

- Every package above is a dependency recorded by this ADR; any other new dependency needs a new ADR.
- Code layout: `src/contracts/`, `src/modules/<module>/`, `tests/`, `e2e/`.
