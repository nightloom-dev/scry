# ADR-0018: Server auth libraries: jose and @solana/wallet-standard-util

- Status: accepted
- Date: 2026-12-12

## Context

Sign-in must be verified with `verifySignIn` (the official Solana Mobile recipe for Sign In With
Solana), and sessions use short-lived JWTs signed with EdDSA. The server had neither a JWT library nor
the package that provides `verifySignIn`.

## Options

1. `jose` for JWT and `@solana/wallet-standard-util` for `verifySignIn` (input and output types from
   `@solana/wallet-standard-features`). Both are the standard choice in their area; `jose` has no
   dependencies.
2. Write JWT and SIWS message parsing ourselves on `node:crypto`: fewer dependencies, but this is
   security code (algorithm checks, expiry, message text parsing) where mistakes are expensive.
3. `jsonwebtoken`: no proper EdDSA support, and it pulls in dependencies.

## Decision

Option 1. `apps/server` adds:

| Package | Version | Use |
| --- | --- | --- |
| `jose` | ^6.3.1 | JWT sign and verify |
| `@solana/wallet-standard-util` | ^1.2.0 | `verifySignIn` |
| `@solana/wallet-standard-features` | ^1.5.0 | types only (`SolanaSignInInput`, `SolanaSignInOutput`) |

The JWT algorithm is fixed to EdDSA; tokens with any other `alg` are rejected. No custom SIWS parser and
no custom JWT implementation.

## Consequences

- Sign-in verification goes through `verifySignIn` and JWT verification through `jose` with an explicit
  algorithm list (`apps/server/src/auth/index.ts`); reviews check both.
- Affects the server only. The `@scry/shared` contract does not change.
