# mobile: React Native app

Path: `apps/mobile/` (the Android module is described in [native.md](native.md)). Started from the `expo-kit-wallet` template.

Related ADRs: 0003 (stack), 0006 (`expo-asset`), 0007 (incident ack by install token), 0008 (Arm floor default), 0009 (sheet back button), 0011 (Radar tips), 0012 (Seeker Connect), 0013 (bubble events), 0014 (feature and wallet boundaries), 0015 (idempotent `tx/confirm`), 0016 (`ago` in seconds), 0019 (Radar vote without SGT), 0020 (native share), 0021 (design system v2), 0024 (X-Ray design fields), 0026 (stack as built: chart and sheet without extra libraries).

## Purpose

The user-facing app. Two React Native roots share one JS runtime and one `AppProviders` tree (`features/core/data-access/app-providers.tsx`: a single QueryClient, cluster and wallet state):

- `MainActivity` runs expo-router (`src/app/_layout.tsx`).
- `OverlayActivity` runs `ScryOverlay` (`src/overlay-entry.tsx`, registered with `AppRegistry`): a transparent bottom sheet over any app, with its own stack `Resolve -> X-Ray -> Trade -> ArmGuard`. The sheet is a plain `View` plus `PanResponder`; the cards are `lazy`.

## Entry points

Routes under `src/app/`:

| Route | Screen |
| --- | --- |
| `onboarding/[step]` | Onboarding (permissions, wallet) |
| `judge` | Judge Tour: five steps from scan to result (`features/drill/ui/judge-screen`) |
| `(tabs)/scan` (home), `shields`, `discover`, `history`, `settings` | Tabs |
| `xray/token/[mint]`, `xray/wallet/[address]`, `xray/ticker/[symbol]`, `xray/rwa/[id]` | X-Ray screens |
| `incident/[id]`, `exit`, `receipt/[hash]` | Incident, exit from the Red Phone (`scry://exit?incident=&pct=`), receipt |
| `sandbox`, `drill`, `design` | Sandbox chat, training incident, catalog of `lib/ui` primitives |

Deep links use the `scry://` scheme. `scry://xray/*` opens the sheet; the other hosts (`incident`, `drill`, `receipt`, `exit`, `design`, `sandbox`, and `sign`, which has no route) go to `MainActivity` (config plugin in `modules/scry-native/app.plugin.js`).

## Structure

`src/features/<f>/{data-access,ui,util}`:

| Feature | Responsibility |
| --- | --- |
| `scan` | Home tab: address or ticker input, recent scans, entries to Sandbox and Drill |
| `xray` | Token, wallet, ticker and RWA cards; Radar votes (any signed-in user can vote; without an SGT the vote is unweighted); SKR tips on confirmed flags (`tip:<flagId>` lock); live stream (`WS /v1/live`); share-card PNG |
| `overlay` | The sheet: frame, reveal, states, flow logic |
| `trade` | Buy card (quote, price check, optional Escape Hatch); no selling here |
| `guard` | ArmGuard, Shields tab (including exit), positions |
| `incident`, `receipt`, `history` | Incident screen and `exit` (selling goes through this flow and Shields); receipts (MMKV list, memo); incidents, voicemail and receipts lists |
| `wallet` | `use-wallet` (Seeker Connect on a Seeker, otherwise MWA), SIWS and session, `use-sign-bundle`, `use-sign-lock`, `wallet-error`, sign-result UI |
| `cluster` | devnet/mainnet in MMKV, `mainnet-rpc`, `net-of` |
| `bubble` | Pins in X-Ray (at most 5, MMKV), bubble toggle, `startBubbleSync` (once per runtime) |
| `settings`, `onboarding`, `discover`, `drill`, `sandbox`, `shell`, `core` | Settings (permissions, SKR status), onboarding and permission banner, Discover, Drill, Sandbox, theme and shell, providers |

`src/lib/`: `api/` (client built from the `routes` table of `@scry/shared`, 401 refresh, `session.ts` for install, device and SIWS, `native-sync.ts` for `setSession`, `rpc.ts` for the server RPC proxy, `fixtures.ts` for `EXPO_PUBLIC_API_MOCK=1`), `storage` (the single MMKV instance), `i18n` (`t()`, `en.ts`), `attribution`, `format`, `explorer`, `refresh-guards`, `recent-scans` (at most 20), `splash-state`, `sensitivity`, `level-view`, `chart`, and `ui/`, the v2 design primitives (ADR-0021): `tokens`, `text`, `button` (`HoldButton` confirms after 1.5 s), `controls`, `card`, `chip`, `fact-row`, `badge`, `page-header`, `screen`, `tab-page`, `tab-bar`, `motion`, `states`, `action-tile`, `icons`, `price-chart`. Screens take colors and spacing only from `tokens`.

## Rules

- Every money action (Buy, Arm, Exit, Shields) goes through `use-sign-lock` and `use-sign-bundle`. Cards keep no "already sent" flags of their own.
- Only `signAndSendTransactions` is used, never `signTransactions`.
- Wallet errors are classified only by `features/wallet/util/wallet-error.ts` (cancel, decline, status unknown, too many requests); enforced by `wallet-errors-only-in-wallet`. Other features render the outcome with `SignErrorText`. While a signature's status is unknown, a new Buy or Arm of the same mint stays blocked for up to 90 s (`LOCK_TTL_MS` in `wallet/util/sign-lock.ts`, the blockhash lifetime), even if the sheet is closed and reopened.
- The wallet SDKs (`@wallet-ui/react-native-kit`, `@solana-mobile/seeker-connect-react-native`) are imported only from `features/wallet`, `core` and `cluster` (`wallet-sdk-only-in-wallet`, INV-13). Other features use `use-wallet`, `use-sign-bundle` and `use-wallet-session`.
- The import graph between features is acyclic (INV-12). Cross-feature imports are allowed (the sheet assembles X-Ray, Trade and Guard cards); shared helpers live in `lib/`. "Already protected" is computed by the sheet and passed to the X-Ray card as a prop.
- Every surface with market data renders `CoinGeckoAttribution`; verdicts and scores render `ComputedBySCRY`. The share-card PNG carries the same attribution.
- The app is English-only. All UI strings go through `t()` and live in `en.ts`; `i18n.test.ts` checks that the text keys the server sends (facts, events, hints, price-check reasons) exist there with the same placeholders. The fixed locale `en` is still sent with `setSession` and `POST /v1/devices`. A verdict color is always paired with text and an icon. Reduced motion shows the final state.
- `scry-native` is imported by the relative path `modules/scry-native`; `util/` files import only its types.
- Native calls without JS (Red Phone ack, widget refresh) use the session from `ScryNative.setSession`, which `lib/api/native-sync.ts` pushes once at startup and again after every write or removal in the token store. The FCM token is registered through `POST /v1/devices`.

## Tests

- Unit tests (vitest) sit next to the code in `src/lib` and `features/*/util`: the sign lock and bundle logic, wallet error classification, feature graph (`lib/feature-graph.test.ts`), i18n keys of server texts, the API client against fixtures, overlay flow.
- Screens are covered by the Maestro flows in `e2e/maestro/`; API scenarios are in `e2e/api/`.
- Mock mode: `EXPO_PUBLIC_API_MOCK=1` serves `@scry/shared` fixtures with no server.
