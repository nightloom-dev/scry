# ADR-0020: Share images through `scry-native.shareImage` instead of expo-sharing

- Status: accepted
- Date: 2026-12-12

## Context

In CI, "Share card" in the sheet failed with "Another share request is being processed now"
(`e2e/maestro/ac-26.yaml`). `expo-sharing` (`SharingModule.kt`) holds a `pendingPromise` until
`onActivityResult` of the Activity that called `shareAsync`. The sandbox (`MainActivity`) shares a
screenshot to SCRY, the system opens `OverlayActivity` in a separate task (`singleTask`,
`taskAffinity=""`), and `MainActivity` never gets the result. The promise hangs until the process
restarts, and every later `shareAsync` is rejected. The same happens with "Share card" on the X-Ray
screen (`MainActivity`) when SCRY is picked as the target. Also, `expo-sharing` does not pass
`EXTRA_TEXT`, while the share card should carry an image plus text with a link.

## Options

1. A native `shareImage` in `scry-native`: a chooser that does not wait for a result, with its own
   `FileProvider`.
2. Move only the sandbox to the native path and keep "Share card" on expo-sharing. The "Share card ->
   SCRY -> Share card in the sheet" case stays broken, and the text is still missing.
3. Reset the stuck expo-sharing promise through reflection or a package patch: fragile, breaks on
   upgrade.

## Decision

Option 1, for both callers (sandbox and "Share card"). This replaces the "share through
`Sharing.shareAsync`" part of ADR-0006; expo-asset from ADR-0006 stays.

- `shareImage(fileUri: string, opts?: { title?: string; text?: string }): Promise<void>`.
  `ACTION_SEND` with `image/png`, `EXTRA_STREAM` (content URI), `ClipData` with the same URI (grants
  access and gives the chooser a preview), `EXTRA_TEXT` from `text`, chooser title from `title`.
  `startActivity` without a result: from the current Activity, or without one from the application
  context with `FLAG_ACTIVITY_NEW_TASK`.
- Input: only `file://` with no authority, query or fragment, and a `.png` extension. The file must be
  inside the app's `cacheDir` or `externalCacheDir` (react-native-view-shot writes its `tmpfile` to one
  of them, depending on free space). The check uses `canonicalFile` with a separator at the end of the
  prefix; a canonicalization error rejects the call. The check is a pure function covered by JUnit
  (`ShareImageTest.kt`).
- Own provider: `ScryShareFileProvider` (a `FileProvider` subclass, authority
  `${applicationId}.ScryShareFileProvider`), `exported=false`, `grantUriPermissions=true`, only
  `cache-path` and `external-cache-path` (`res/xml/scry_share_paths.xml`). READ is granted on the exact
  URI.
- `androidx.core.content.FileProvider` comes through appcompat (an `api` dependency from ADR-0004). No new
  Gradle dependency, as with `NotificationCompat` and `ServiceCompat`.
- "Share card" passes `title` ("Share card", which the Maestro flow expects) and `text` with a link to
  the receipt when there is one.

## Consequences

- `expo-sharing` is no longer used and is removed from `apps/mobile/package.json`.
- Code: the `scry-native` JS API (`index.ts`, `src/types.ts`, [native.md](../../modules/native.md)),
  `ShareImage.kt`, `sandbox-chat.tsx`, `share-card.tsx`.
- On API < 29, `externalCacheDir` is writable by apps with `WRITE_EXTERNAL_STORAGE`: swapping the PNG
  between the snapshot and the share would share someone else's picture, but cannot escape the provider
  roots. The target device (Seeker, Android 14) is not affected.
