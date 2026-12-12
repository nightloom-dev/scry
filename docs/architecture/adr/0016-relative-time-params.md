# ADR-0016: The `ago` text parameter is a number of seconds; the client formats it

- Status: accepted
- Date: 2026-12-12

## Context

Verdict texts arrive as a key plus parameters (`I18n.params: record<string, string | number>` in
`packages/shared/src/api/common.ts`). The fixtures, and so the server, sent `"ago": "4m"`: a string
already formatted in English. The client renders the sentence from its own dictionary, so one fragment
of it would be formatted on the server, outside the client's control over wording and language.

## Options

1. `ago` is a number of seconds; the client formats it (`Intl.RelativeTimeFormat` in Hermes, or a short
   "4m" form from the i18n dictionary).
2. The server formats by `devices.locale`: every verdict request needs the locale, and the verdict cache
   is split per locale.
3. Keep the server-formatted string.

## Decision

Option 1. The Zod schema does not change (`number` is already allowed); the convention does: `ago` is a
whole number of seconds. During the transition the client accepts both forms: a string is shown as is,
a number is formatted.

## Consequences

- The fixtures `xrayToken*.danger.json` carry `"ago": 240`; the server sends numbers.
- The client formats with `shortAgo` in `apps/mobile/src/lib/i18n` from the `time.*` keys ("4m", "2h",
  "3d"), without relying on `Intl.RelativeTimeFormat` under Hermes.
- No new dependencies.

## Amendment (2026-12-12)

The same convention applies to the `age` parameter (age of a token or pool in the server texts `fact.*`
and `headline.*`): a number of seconds, formatted by `shortAgo` (through `t()` in
`apps/mobile/src/lib/i18n`).
