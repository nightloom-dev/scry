# Design v2: SCRY screen mockups

An export of the "SCRY key screens v2" design canvas (2026-12-12). These files are the reference for how every screen
looks; [ADR-0021](../../architecture/adr/0021-design-system-v2.md) records how the app implements them (tokens, Geist
fonts, dark theme only, animations).

- `*.dc.html`: one mockup per screen or state. Plain HTML with inline styles: exact sizes (a 390 px wide screen is
  390 dp), colors, copy, SVG icons and CSS animations (`@keyframes` in the `<style>` block at the top of each file).
- `png/*.png`: reference renders of each `*.dc.html`, made with headless Chromium (Geist fonts).
- `tokens.json`: design tokens (colors, typography, spacing, radii). The app mirrors them in
  `apps/mobile/src/lib/ui/tokens.ts`; native code reads the color tokens from
  `apps/mobile/modules/scry-native/android/src/main/res/values/colors.xml` (same names with a `scry_`
  prefix and underscores: `bg-000` is `scry_bg_000`).
- `canvas.json`: the canvas layout: position, size and title of each mockup (`boards`), their order, and the section titles (`notes`).
- Animations: `k-blink` (1 s, the live status dot); `k-scan` (the scan line); `c-reveal` / `c-scan` (the onboarding logo);
  `s-sheet` / `s-scrim` / `s-scan` (the sheet entering and the result revealing); `r-ring` / `r-t` / `r-v` (the Red Phone
  call). All of them are off under reduced motion.

To re-render a reference PNG (needs the Chromium that Playwright installs), run from this directory:

```bash
B=~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell
$B --no-sandbox --hide-scrollbars --window-size=390,844 --virtual-time-budget=4000 \
  --screenshot=png/Shields.png "file://$PWD/Shields.dc.html"   # window size = w,h of the board in canvas.json
```

To compare the app with the references, the Maestro flow [`e2e/maestro/design-shots.yaml`](../../../e2e/maestro/design-shots.yaml)
captures the screens of the mock build under the same names as the mockups.

## Mockup to code

Paths are under `apps/mobile/src/` unless they name a native file (`apps/mobile/modules/scry-native/`) or the server.

| Mockup | What | Code |
| --- | --- | --- |
| Components | shared components | `lib/ui`, `lib/attribution`; gallery screen `app/design.tsx` (`scry://design`) |
| Wordmark, Onboard2, ConnectSigning, ConnectDeclined, Permissions | onboarding steps 1 to 3 | `features/onboarding/ui`, `features/wallet/ui` |
| Judge | Judge mode | `features/drill/ui/judge-screen.tsx` |
| Shields | Shields tab | `features/guard/ui` |
| Discover, DiscoverStocks, History | Discover and History tabs | `features/discover/ui`, `features/history/ui` |
| Settings | Settings tab | `app/(tabs)/settings.tsx`, `features/settings/ui` |
| SandboxChat, DrillSetup, RugDrill, DrillResult | Sandbox chat, Rug Drill | `features/sandbox/ui`, `features/drill/ui` |
| TokenCard | full token X-Ray | `features/xray/ui` |
| XRayWallet, XRayTicker, XRayRwa | wallet, ticker and RWA stock X-Ray | `features/xray/ui` |
| Incident, Exit, Receipt | incident, exit, verdict receipt | `features/incident/ui`, `features/receipt/ui` |
| SheetOverChat, SheetLoading, SheetOcr, SheetFound, SheetTx, SheetEmpty, SheetNotFound, SheetOffline | sheet: entry, loading, recognition, errors | `features/overlay/ui` |
| SheetClean, SheetCaution, SheetTicker, SheetWallet, SheetShiller | verdict card in the sheet | `features/overlay/ui`, `features/xray/ui` |
| BuyReview, BuyWarn, BuyBlocked, BuyDone | trade | `features/trade/ui` |
| ArmGuard, SignStates | arming a Guard, signing states | `features/guard/ui`, `features/wallet/ui` |
| ShareImage | 1080 × 1350 share image | `features/xray/ui/share-card.tsx` |
| RedPhoneFull, RedPhoneManual, RedPhoneAnswered, RedPhoneDark | full-screen call (native) | `IncomingAlarmActivity.kt` |
| Notifications (call, missed call) | call notifications | `AlarmController.kt` |
| Notifications (quiet L1, heads-up L2 with exit) | push without a call ([ADR-0022](../../architecture/adr/0022-notice-push.md)) | `NoticeNotifier.kt` |
| Bubble, AssistChips, SelectionMenu | bubble, assistant chips, "Scan with SCRY" in the text selection menu | `BubbleService.kt` and `features/bubble/ui`, `AssistChips.kt`, `OverlayActivity.kt` (`PROCESS_TEXT`) |
| Widget | Shields widget ([ADR-0023](../../architecture/adr/0023-widget-and-tile.md)) | `ScryWidgetProvider.kt` |
| Tile | Quick Settings tile ([ADR-0023](../../architecture/adr/0023-widget-and-tile.md)) | `ScryTileService.kt` |
| PublicReceipt | public receipt web page `/r/{hash}` | server, `apps/server/src/receipts/receipts.ts` |
