# ADR-0015: `POST /v1/tx/confirm` is idempotent by signature

- Status: accepted
- Date: 2026-12-12

## Context

The client retries confirmation by hand: the `unconfirmed` outcome (4xx/401) and the `unknown` outcome
(network error, 5xx) show a "Check again" button that sends `txConfirm` again for the same signatures
(only the ones that are not final). The contract (`routes.ts` `txConfirm`,
`TxConfirmResponse {status, refId}`) did not say what the server does with a repeat call for a
signature it already knows, or which error codes are possible. If the server answered a repeat with
409 or 422, the client would show "SCRY could not confirm it" for a transaction that is in fact
confirmed.

## Options

1. Idempotent repeat: the same `{signature, purpose, refId}` returns 200 with the current `status`; 4xx
   only for an invalid request (schema, another wallet's JWT, unknown `refId`).
2. 409 on a repeat, and the client maps 409 to `confirmed`: special handling that is easy to get wrong.
3. Leave it undefined.

## Decision

Option 1. The Zod contract does not change; the route description does:

- a repeat with the same signature returns 200 with the current `status` (`confirmed` | `failed` |
  `pending`);
- `refId` in the response is the same as on the first call;
- 4xx means an invalid request only; the client shows `unconfirmed` and offers a manual retry.

## Consequences

- The rule is a comment on `txConfirm` in `packages/shared/src/api/routes.ts`.
- `apps/server/src/trade/trade.test.ts` checks that a repeat returns 200 with the same body.
- The client (`features/wallet/util/sign-bundle.ts`) needs no changes.
- No new dependencies.
