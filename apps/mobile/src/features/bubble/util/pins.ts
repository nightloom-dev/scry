import type { Pin } from '../../../../modules/scry-native'

export const MAX_PINS = 5

export type TogglePinResult = { pins: Pin[]; action: 'pinned' | 'unpinned' | 'full' }

/** Повторный Pin того же mint открепляет; 6-й — отказ (список не меняется). Новый — в конец. */
export function togglePin(pins: Pin[], pin: Pin): TogglePinResult {
  if (pins.some((p) => p.mint === pin.mint)) return { pins: pins.filter((p) => p.mint !== pin.mint), action: 'unpinned' }
  if (pins.length >= MAX_PINS) return { pins, action: 'full' }
  return { pins: [...pins, pin], action: 'pinned' }
}
