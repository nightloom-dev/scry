# e2e

End-to-end checks.

- `e2e/api/*.test.ts`: vitest suites in the root vitest project, so `pnpm test` from the repo root runs them.
  They test the package code; `ac-0.4.test.ts` also needs a running server and is skipped unless
  `SCRY_API_BASE` is set to its URL.
- `e2e/maestro/*.yaml`: Maestro flows for an API 35 emulator with Fake Wallet installed. They are not part of
  `scripts/verify`. CI runs them in the `e2e` workflow: `gh workflow run e2e.yml`, and on every PR that changes
  `e2e/maestro/`. Locally, install a mock-API build of the app (`EXPO_PUBLIC_API_MOCK=1`) and Fake Wallet on the
  emulator, then run `maestro test e2e/maestro/`.
