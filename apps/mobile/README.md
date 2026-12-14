# @scry/mobile

The SCRY Android app: an Expo / React Native app with a second React root, the overlay bottom sheet that
runs in its own `OverlayActivity`, and a Kotlin Expo module, `modules/scry-native` (Red Phone alarm, bubble, overlay).

It needs a development build, not Expo Go. From the repo root:

```bash
pnpm i                                # at the repo root
cd apps/mobile
EXPO_PUBLIC_API_MOCK=1 pnpm android   # run on fixtures, no server needed
EXPO_PUBLIC_API_URL=<server base url> pnpm android
pnpm dev                              # Metro for an installed dev client
pnpm android:build                    # expo prebuild -p android only
```

Mock mode (`EXPO_PUBLIC_API_MOCK=1`) serves API responses from `src/lib/api/fixtures.ts`.

See the [root README](../../README.md) for the full setup and `docs/modules/mobile.md` for the module layout.

The app started from the official Solana Mobile starter (expo-kit-wallet); its license is kept in `LICENSE`.
