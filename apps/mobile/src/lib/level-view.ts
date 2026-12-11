import type { Level } from '@scry/shared';

/** §11.5: уровень = цвет + текст + иконка (Ionicons). */
export const LEVEL_VIEW: Record<Level, { labelKey: string; icon: 'checkmark-circle' | 'alert-circle' | 'close-circle'; textClass: string; color: string; bgClass: string }> = {
  CLEAN: { labelKey: 'xray.level.CLEAN', icon: 'checkmark-circle', textClass: 'text-green-700 dark:text-green-400', color: '#15803d', bgClass: 'bg-green-100 dark:bg-green-950' },
  CAUTION: { labelKey: 'xray.level.CAUTION', icon: 'alert-circle', textClass: 'text-amber-700 dark:text-amber-400', color: '#b45309', bgClass: 'bg-amber-100 dark:bg-amber-950' },
  DANGER: { labelKey: 'xray.level.DANGER', icon: 'close-circle', textClass: 'text-red-700 dark:text-red-400', color: '#b91c1c', bgClass: 'bg-red-100 dark:bg-red-950' },
};
