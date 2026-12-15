import { Pressable } from 'react-native'

import { Icon, type IconName } from './icons'
import { Text } from './text'
import { space } from './tokens'

/** Action tile; in the sheet it renders text only, using `shortLabel`. */
export function ActionTile({ icon, label, onPress, disabled = false, hint, testID, shortLabel }: { hint?: string; icon: IconName; label: string; onPress: () => void; disabled?: boolean; testID?: string; /** Sheet: label-only, no icon, single line; the text is `shortLabel`. */ shortLabel?: string }) {
  if (shortLabel) {
    return (
      <Pressable accessibilityHint={hint} accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={{ left: 8, right: 8 }} style={{ height: 48, justifyContent: 'center', minWidth: 48, opacity: disabled ? 0.5 : 1 }} testID={testID}>
        <Text tone="inkMuted" variant="label">{shortLabel}</Text>
      </Pressable>
    )
  }
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ alignItems: 'center', flex: 1, gap: space[1], height: 56, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
      testID={testID}
    >
      <Icon name={icon} />
      <Text style={{ textAlign: "center" }} tone="inkMuted" variant="label">{label}</Text>
    </Pressable>
  )
}
