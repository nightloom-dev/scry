# ADR-0014: Machine-checked boundaries: wallet, error classifier, feature graph

- Status: accepted
- Date: 2026-12-12

## Context

Three boundary violations in `apps/mobile` kept coming back and passed code review:

- imports of `@wallet-ui/react-native-kit` outside the wallet feature, bypassing ADR-0012 (Seeker
  Connect and MWA only through `use-wallet`);
- wallet error classification outside `features/wallet`, yet another source of truth for how a
  money-moving signing result is classified;
- import cycles between features (for example cluster and wallet, guard and xray). depcruise
  `no-circular` sees only file-level cycles, not feature-level ones.

## Options

1. Rely on code review: it already missed these twice.
2. jscpd or extra ESLint plugins: new dependencies, slower and noisier.
3. depcruise rules (ADR-0003) plus one vitest feature-graph test: no new dependencies.

## Decision

Option 3.

| Rule | Check |
| --- | --- |
| INV-13: `@solana-mobile/seeker-connect-react-native` and `@wallet-ui/react-native-kit` are imported only from `features/wallet`, `features/core` and `features/cluster` | depcruise `wallet-sdk-only-in-wallet` in `.dependency-cruiser.cjs` |
| INV-14: `features/wallet/util/wallet-error` is imported only inside `features/wallet`; other code shows signing results through `SignErrorText` and the `wallet/ui` helpers | depcruise `wallet-errors-only-in-wallet` |
| INV-12: the import graph between `apps/mobile/src/features/*` is acyclic | `apps/mobile/src/lib/feature-graph.test.ts` (builds the graph from `@/features/<x>` and relative imports) |

For the wallet SDK rule, `node_modules` is not in `options.exclude` (it stays in `doNotFollow`), so
depcruise sees imports of package paths. Test files are exempt from both wallet rules.

## Consequences

- The rules run in `pnpm arch` and `pnpm test`, and are listed under "Enforced rules" in
  [ARCHITECTURE.md](../ARCHITECTURE.md).
- INV-11 (Kotlin contract copies) now covers every Kotlin copy, and `contract.test.ts` has a meta case
  that fails when a Kotlin file that reads contract keys is neither checked nor listed as an exception.
- No new dependencies; contracts do not change.
