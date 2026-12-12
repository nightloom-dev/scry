# ADR-0009: Overlay "back" is routed natively (onOverlayBack event)

- Status: accepted
- Date: 2026-12-12

## Context

Both Activities, `MainActivity` and `OverlayActivity`, run on one shared JS runtime (one `ReactHost`). React Native has
one `BackHandler` per runtime, which breaks in two ways: (1) the sheet is in the background and `MainActivity` is open:
the sheet's listener swallows "back" in the app; (2) `MainActivity` mounts after the sheet: "back" in the sheet pops the
app's navigation stack. `AppState` cannot tell the Activities apart (it is per process).

## Options

1. A JS heuristic (`AppState`, window focus): unreliable, since the Activities look the same to JS.
2. `OverlayActivity` intercepts "back" natively (an `OnBackPressedDispatcher` callback) and sends an event to JS; the
   sheet does not use `BackHandler`. `MainActivity` and expo-router keep `BackHandler`.

## Decision

Option 2. The `scry-native` JS API gains:

```ts
addOverlayBackListener(cb: () => void): Subscription; // "back" in OverlayActivity (gesture or button)
```

The event goes to JS while the sheet is mounted and has a subscriber; with no subscriber, `OverlayActivity` closes
itself (`finish()`). In JS: if the sheet's stack is not empty, pop it; otherwise call `finishOverlay()`.

## Consequences

- No new machine-checked rule. The sheet does not call `BackHandler`; code review checks it
  (`rg BackHandler apps/mobile/src/features/overlay`).
- No new dependencies.
- Affected modules and contracts: native (`OverlayActivity`, `ScryNativeModule`), mobile (`features/overlay`),
  `modules/scry-native/index.ts`.
