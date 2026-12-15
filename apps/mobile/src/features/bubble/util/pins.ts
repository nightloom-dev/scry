import type { BubbleEvent, Pin } from '../../../../modules/scry-native';

export const MAX_PINS = 5

export type TogglePinResult = { pins: Pin[]; action: 'pinned' | 'unpinned' | 'full' }

/** Pinning an already-pinned mint unpins it; a 6th pin is refused (list unchanged). New pins go to the end. */
export function togglePin(pins: Pin[], pin: Pin): TogglePinResult {
  if (pins.some((p) => p.mint === pin.mint)) return { pins: pins.filter((p) => p.mint !== pin.mint), action: 'unpinned' }
  if (pins.length >= MAX_PINS) return { pins, action: 'full' }
  return { pins: [...pins, pin], action: 'pinned' }
}

export type BubbleState = { pins: Pin[]; enabled: boolean };

/** What to do with the bubble for a given state: show (idempotent) or hide. */
export const bubbleCommand = (enabled: boolean, pins: Pin[]): 'show' | 'hide' => (enabled && pins.length ? 'show' : 'hide');

/** Bubble event (ADR-0013): unpin removes the mint, hidden turns the toggle off. */
export function applyBubbleEvent(s: BubbleState, e: BubbleEvent): BubbleState {
  return e.type === 'unpin' ? { ...s, pins: s.pins.filter((p) => p.mint !== e.mint) } : { ...s, enabled: false };
}

/** Updates the level of a pinned mint; returns the same array when nothing changed. */
export function refreshPin(pins: Pin[], mint: string, level: Pin['level']): Pin[] {
  return pins.some((p) => p.mint === mint && p.level !== level) ? pins.map((p) => (p.mint === mint ? { ...p, level } : p)) : pins;
}
