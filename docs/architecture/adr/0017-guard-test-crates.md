# ADR-0017: Rust test crates for the scry_guard LiteSVM tests

- Status: accepted
- Date: 2026-12-12

## Context

ADR-0003 allows `anchor-lang`, `anchor-spl` and `litesvm` for the program. Tests on LiteSVM 0.18 build
transactions themselves: they need in-memory keypairs, a message, a transaction and the account type for
`set_account`. Since `solana-sdk` was split into separate crates (the v3/v4 line), these types live in
their own crates.

## Options

1. Five narrow crates in `[dev-dependencies]` of the test crate: `solana-keypair`, `solana-signer`,
   `solana-message`, `solana-transaction`, `solana-account`. None of them reach the program binary.
2. The umbrella `solana-sdk`: pulls in more than needed, and its versions differ from what litesvm 0.18
   expects (message 4, transaction 4).
3. Tests through `solana-test-validator` and TypeScript: slow, needs a validator in CI, and departs from
   LiteSVM (ADR-0003).

## Decision

Option 1. These crates are allowed only as dev-dependencies of `programs/scry-guard/tests/Cargo.toml`:

| Crate | Version |
| --- | --- |
| `solana-keypair` | 3 |
| `solana-signer` | 3 |
| `solana-message` | 4 |
| `solana-transaction` | 4 |
| `solana-account` | 4 |

They are not added to the program itself (`programs/scry-guard/programs/scry-guard/Cargo.toml`); any
other crate needs a new ADR.

## Consequences

- The test crate pins `litesvm = "0.18.4"` next to these five crates.
- Reviews check that the crates stay in `[dev-dependencies]` of the test crate.
- Affects the guard program only. Contracts and program size do not change.
