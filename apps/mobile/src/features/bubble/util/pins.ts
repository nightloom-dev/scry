import type { Pin } from '../../../../modules/scry-native'

export const MAX_PINS = 5

export type TogglePinResult = { pins: Pin[]; action: 'pinned' | 'unpinned' | 'full' }

/** Повторный Pin того же mint открепляет; 6-й — отказ (список не меняется). Новый — в конец. */
export function togglePin(pins: Pin[], pin: Pin): TogglePinResult {
  if (pins.some((p) => p.mint === pin.mint)) return { pins: pins.filter((p) => p.mint !== pin.mint), action: 'unpinned' }
  if (pins.length >= MAX_PINS) return { pins, action: 'full' }
  return { pins: [...pins, pin], action: 'pinned' }
}

export type BubbleState = { pins: Pin[]; enabled: boolean };
export type BubbleEventLike = { type: 'unpin'; mint: string } | { type: 'hidden' };

/** Что делать с пузырём при данном состоянии: показать (идемпотентно) или скрыть. */
export const bubbleCommand = (enabled: boolean, pins: Pin[]): 'show' | 'hide' => (enabled && pins.length ? 'show' : 'hide');

/** Событие пузыря (ADR-0013): unpin снимает mint, hidden выключает переключатель. */
export function applyBubbleEvent(s: BubbleState, e: BubbleEventLike): BubbleState {
  return e.type === 'unpin' ? { ...s, pins: s.pins.filter((p) => p.mint !== e.mint) } : { ...s, enabled: false };
}

/** Обновляет level закреплённого mint; без изменений возвращает тот же массив. */
export function refreshPin(pins: Pin[], mint: string, level: Pin['level']): Pin[] {
  return pins.some((p) => p.mint === mint && p.level !== level) ? pins.map((p) => (p.mint === mint ? { ...p, level } : p)) : pins;
}
