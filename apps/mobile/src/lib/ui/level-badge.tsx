import Ionicons from '@expo/vector-icons/Ionicons'
import type { Level } from '@scry/shared'
import { Text, View } from 'react-native'

import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'

/** Плашка вердикта §11.5: цвет + текст + иконка; null -> «Unrated» (серая). */
export function LevelBadge({ level }: { level: Level | null | undefined }) {
  const lv = level ? LEVEL_VIEW[level] : undefined
  return (
    <View className={`flex-row items-center gap-1 rounded-full px-3 py-1 ${lv?.bgClass ?? 'bg-neutral-200 dark:bg-neutral-800'}`}>
      <Ionicons color={lv?.color ?? '#737373'} name={lv?.icon ?? 'help-circle'} size={18} />
      <Text className={`font-semibold ${lv?.textClass ?? 'text-muted'}`}>{lv ? t(lv.labelKey) : t('level.unrated')}</Text>
    </View>
  )
}
