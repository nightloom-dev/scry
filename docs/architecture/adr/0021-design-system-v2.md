# ADR-0021: Design system v2: tokens, Geist fonts, dark-only theme, motion

- Status: accepted
- Date: 2026-12-12

## Context

The mockups of every screen, the tokens and the animations live in
[`docs/design/v2/`](../../design/v2/README.md): the source of truth for how screens look. The app
previously used uniwind classes and `heroui-native` with light and dark themes, the system font and no
animation, while the native surfaces (`IncomingAlarmActivity`, notifications, bubble, assistant
chips, sheet skeleton) used colors of their own.

The mockups define one dark theme, two fonts (Geist, Geist Mono), spacing and radius scales, and CSS
animations: `k-blink` (live-status dot), `k-scan` (scan line), `c-reveal`/`c-scan` (onboarding logo),
`s-sheet`/`s-scrim`/`s-scan` (sheet entrance and result reveal behind the scan line),
`r-ring`/`r-v`/`r-t` (Red Phone call: ring line, voice bars, counter) and the "Hold to confirm" button.
All of them turn off under reduced motion.

## Options

1. Keep `heroui-native` with a token theme: its components do not match the mockups (facts, badges,
   hold-to-confirm), so custom components are needed anyway.
2. Own primitives in `apps/mobile/src/lib/ui/` on the tokens, animations on `react-native-reanimated` 4,
   fonts as files in the repo through the `expo-font` config plugin.
3. Fonts from the `@expo-google-fonts/geist` package: a new dependency for five files.

## Decision

Option 2.

- **Tokens**: `docs/design/v2/tokens.json`, values unchanged: colors `bg-000` ... `danger-dim`, type
  (sans: hero, title, heading, body, body-sm; mono: score, data, label), spacing `space-1` ...
  `space-12`, radii `radius-sm/md/lg`. JS reads them only from `apps/mobile/src/lib/ui/tokens.ts`
  (plus `info`/`info-dim` for the Guard "Executed" status, which `tokens.json` lacks); Kotlin reads
  `scry-native/android/src/main/res/values/colors.xml` with the same names (`scry_bg_000`, ...).
- **Dark only**: `userInterfaceStyle: "dark"` in `app.json`, splash background `#07090b`,
  `Appearance.setColorScheme('dark')` for the process (`features/shell/data-access/use-theme.ts`). No
  theme switch, no `values-night` in `scry-native`.
- **Fonts**: Geist (Regular, Medium, SemiBold) and Geist Mono (Regular, Medium), OFL 1.1, in
  `apps/mobile/assets/fonts/` with `OFL.txt`. They are embedded at build time through the `expo-font`
  config plugin, not loaded at runtime, so they also work in the second React Native entry point
  (`OverlayActivity`). On Android each weight is its own family name (`Geist-SemiBold`, ...); do not
  mix them with `fontWeight`. Native code loads the same files from assets
  (`ScryUi.font`, `Typeface.createFromAsset`).
- **Primitives** in `apps/mobile/src/lib/ui/`, following `docs/design/v2/Components.dc.html`: text
  styles, buttons (primary, secondary, disabled, small, text, hold-to-confirm), segments, slider,
  switch, chips, tab bar, page header, permission banner, empty and error states, fact row with source,
  badges (verdict with score, Guard, price check, call, token status), CoinGecko attribution, "Computed
  by SCRY", DEVNET badge. Screens are built only from these.
- **React Native motion**: reanimated 4; durations, delays and curves as in the mockup (sheet entrance
  `cubic-bezier(0.2, 0.8, 0.2, 1)`, `lib/ui/transition-spec.ts`). Mockup loops (9 s, 7 s) play once per
  event in the app (sheet entrance, loading to result), except the endless ones (`k-blink`, `k-scan`,
  `r-ring`, and `r-v` while speech plays). Shared animations live in `lib/ui/motion.tsx` (`Blink`,
  `ScanLine`), not copied per screen.
- **Kotlin motion**: platform `ValueAnimator`/`ObjectAnimator`, no libraries.
- **Reduced motion**: React Native `useReducedMotion()`; Kotlin `ScryUi.motionOk()`: a zero
  `ANIMATOR_DURATION_SCALE` or `TRANSITION_ANIMATION_SCALE` shows the end state. The static state is
  complete on its own, animation is layered on top, and timers keep running.
- **Texts and data**: mockup texts become i18n keys in `apps/mobile/src/lib/i18n/en.ts`, not inline
  strings. Mockup data is an example: screens use contract fields, and a field missing from
  `@scry/shared` is not invented (see ADR-0024).

## Consequences

- No new dependencies: `react-native-reanimated`, `react-native-svg` and `expo-font` come from ADR-0003.
  `heroui-native`, uniwind/tailwindcss and `global.css` were removed once every screen was moved; the code
  has no `className`.
- Affects every mobile screen, `lib/ui` and `app.json`, and the native surfaces (Red Phone,
  notifications, bubble, chips, sheet skeleton, `colors.xml`). Contracts do not change.
- Silent L1/L2 notifications (ADR-0022) and the widget and tile (ADR-0023) have their own ADRs. The
  public receipt page (`PublicReceipt.dc.html`) is rendered by the server.
