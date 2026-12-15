# ADR-0013: Bubble events in JS, `Pin.symbol`, launch source `bubble`

- Status: accepted
- Date: 2026-12-12

## Context

The `scry-native` JS API defined `bubble: { show, update, hide }` with no channel back to JS, but the
bubble menu changes state on the native side: "Unpin" removes a pin and "Hide" stops the service.
Without events, the JS state (pinned tokens, the bubble switch) drifts from what is on screen. The
circle label needs the token symbol, but `Pin` mirrored `PinMessage`, which has no symbol. A tap on a
circle also needs its own `LaunchSource`.

## Options

1. One `onBubble` event with a discriminator (`unpin` | `hidden`) and one listener.
2. A separate event and listener for each menu action.
3. No events: JS polls the state. An extra method and a poll loop.

## Decision

Option 1. The `scry-native` JS API gains:

```ts
type BubbleEvent = { type: 'unpin'; mint: string } | { type: 'hidden' };
bubble.addListener(cb: (e: BubbleEvent) => void): Subscription; // Expo event onBubble
type Pin = { mint: string; level: Level | null; incidentLevel: number; symbol?: string }; // symbol: circle label from the client cache
```

A tap on a circle opens the sheet with `source: 'bubble'`. `bubble.show` rejects below API 26
(`TYPE_APPLICATION_OVERLAY` and notification channels need it).

## Consequences

- `apps/mobile/modules/scry-native/contract.test.ts` checks that the keys `BubbleLogic.fromMap` reads
  match `Pin` (INV-11).
- `features/bubble` (`bubble-store.ts`) applies `onBubble` events to the pin list and the bubble switch.
- The tap now goes through `ClipboardProbeActivity` first (ADR-0023): entities in the clipboard open the
  sheet with that text; otherwise the pinned token's X-Ray opens with `source: 'bubble'`.
- No new dependencies.
