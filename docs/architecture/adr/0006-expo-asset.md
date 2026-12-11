# ADR-0006: expo-asset for sharing the sandbox image

- Status: accepted; sharing through `Sharing.shareAsync` replaced by ADR-0020
- Date: 2026-12-11

## Context

The sandbox image must be shared into SCRY to exercise OCR end to end (sandbox screenshot, share, OCR). `expo-sharing`
(accepted by ADR-0003) takes only `file://` URIs. The image is bundled as a module (`require('…png')`), so it first
needs a local file. React Native's `Share` passes only text and URLs.

## Options

1. `expo-asset`: `Asset.fromModule(m).downloadAsync()` gives a `localUri` (`file://` in the cache) that
   `Sharing.shareAsync` accepts. The package is already installed transitively by `expo`; a direct dependency only
   pins the SDK version.
2. A native function in `scry-native` that copies the resource to `cacheDir`: Kotlin code for one demo screen.
3. No image sharing: the sandbox-to-OCR scenario stays uncovered.

## Decision

Option 1: a direct `expo-asset` dependency in `apps/mobile` (version chosen by `expo install`).

## Consequences

- New dependency: `expo-asset`.
- Affected module: mobile (the sandbox feature). Contracts do not change.
