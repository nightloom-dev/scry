# ADR-0011: RadarSummary exposes confirmed flag ids for SKR tips

- Status: accepted
- Date: 2026-12-12

## Context

A confirmed `danger` flag (the "Saving flag" badge) can receive a tip of 10, 50 or 100 SKR; the client calls
`POST /v1/skr/tip/prepare {flagId, amount}`. But no response in the `@scry/shared` contract carried a `flagId`:
`RadarSummary` (in the X-Ray response and in `GET /v1/radar/token/{mint}`) had only the `savingFlags` counter, so the
client could not show tip buttons.

## Options

1. Add an optional `savingFlagIds` list to `RadarSummary`: up to 5 latest confirmed flags for the token, each with
   `id` and `confirmedAt`. Additive: an older server does not send it, and the client shows no tip buttons.
2. A new endpoint `GET /v1/radar/token/{mint}/flags`: an extra request and route for one list.
3. Tip by `mint` instead of `flagId` and let the server pick the flag: changes `SkrTipRequest` and the meaning of a
   tip, which goes to the author of one specific flag.

## Decision

Option 1. `RadarSummary.savingFlags` stays a counter, and a new field is added:
`savingFlagIds: z.array(z.object({ id: z.string(), confirmedAt: IsoTime })).max(5).optional()`.
The flag's author is not disclosed to the client, for privacy; the server finds the author by `id`.

## Consequences

- No new rules or dependencies.
- Affected modules and contracts: `shared` (`RadarSummary` in `packages/shared/src/api/xray.ts`; the fixtures
  `xrayToken*.json` and `radarToken.json` carry a sample list), `server` (fills the list), `mobile` (tip buttons on a
  confirmed flag).
