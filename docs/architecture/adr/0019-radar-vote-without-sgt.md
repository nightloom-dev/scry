# ADR-0019: A Crowd Radar vote without an SGT is accepted as unweighted

- Status: accepted
- Date: 2026-12-12

## Context

The product requirement: a vote from a wallet with a Seeker Genesis Token (SGT) counts once per mint; a
vote without an SGT is accepted but "unweighted". The contract had `routes.radarVote.auth = 'jwt_sgt'`:
without an SGT the server answered 403, and `weighted: false` only happened for development wallets
(`SGT_DEV_ALLOWLIST`). Mobile hid voting when the session had no `sgtMints` (`hasSgt`), so on an
emulator a vote never went through end to end.

## Options

1. Keep `jwt_sgt` and read the requirement as "no SGT, no vote". This contradicts the requirement:
   "unweighted" is a state of a vote, not a refusal.
2. `auth: 'jwt'`: a vote without an SGT is accepted, the response is `weighted: false`, and the vote does
   not enter the summary (label shares, "saving flags"). Mobile shows voting to any signed-in user and
   submits the unweighted vote.
3. A "dev SGT" flag in the session (`Session.user`): fixes only the demo, not the requirement.

## Decision

Option 2. `routes.radarVote.auth` becomes `'jwt'`.

- Server: with an SGT, as before (one vote per `sgt_mint` + `mint` pair, ownership re-checked after
  24 h, abuse limits); without an SGT, 200 with `weighted: false`, and the vote stays out of the summary.
- Mobile: voting is visible whenever there is a session; without an SGT the block shows an "unweighted"
  note before and after the vote.

## Consequences

- Contract: `radarVote.auth` in `packages/shared/src/api/routes.ts` is `'jwt'`.
- Server (`apps/server/src/radar`): an unweighted vote is stored under a synthetic `unweighted:<wallet>`
  key, and every synthetic key is excluded from the public summary. A token's creator always votes as
  unweighted. `SGT_DEV_ALLOWLIST` is gone; old development rows under `dev:<wallet>` count as synthetic
  keys too.
- Mobile: `features/xray/ui/radar-block.tsx` shows voting without `hasSgt`.
- No new dependencies.
