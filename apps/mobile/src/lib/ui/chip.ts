/** Classes of the toggle chip (Trade, Escape Hatch). */
export const chip = (on: boolean) => `rounded-full px-4 py-2 ${on ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-100 dark:bg-neutral-800'}`
export const chipText = (on: boolean) => `font-semibold ${on ? 'text-white dark:text-black' : 'text-foreground'}`
