# ADR-0012: "Connect with Seeker" through the official @solana-mobile/seeker-connect-react-native

- Status: accepted
- Date: 2026-12-12

## Context

On a Seeker phone (Solana Mobile recipe "Detecting Seeker Users"), the app should offer a "Connect with Seeker" button
(`SeekerConnect.configure/connect/restore`); other devices use MWA. At the time the wallet was MWA only, through
`@wallet-ui/react-native-kit` (`useMobileWallet` in 6 places).

Checked on 2026-12-12 (npm, github.com/solana-mobile/seeker-connect): `@solana-mobile/seeker-connect-react-native`
0.2.0, Apache-2.0, peer `react-native >=0.81`; requires compileSdk 36, AGP 8.9.1 or later, Kotlin 2.0 or later. API:
`SeekerConnect.configure({identity, chain?})`, `walletAvailability()` (`certified|other|none`), `restore()` (cached
session without launching the wallet), `connect()`, `signIn(payload?)` (SIWS), `signAndSendTransactions(payloads)`,
`disconnect()`; a native button `SeekerConnectButton` (`variant: connect|sign-in`, height 56). The wallet is launched
from the current Activity. Android dependencies come with the package: `com.solanamobile:seeker-connect`,
`seeker-connect-compose`, `androidx.compose.foundation`.

## Options

1. The official `@solana-mobile/seeker-connect-react-native` on Seeker only, MWA everywhere else.
2. MWA only (Seed Vault Wallet speaks MWA): no "Connect with Seeker" button on Seeker.
3. Our own wrapper of the Android SDK in `scry-native`: duplicates the official module.

## Decision

Option 1.
- Detection follows the recipe: `Platform.constants.Model === 'Seeker'`. It drives the UI only; trust comes from the
  server's Seeker Genesis Token (SGT) check.
- On Seeker: `SeekerConnect.configure({ identity: walletIdentity, chain })` once per process (chain from `useNet`; the
  SDK requires `configure` before any other call, and it does not launch the wallet), then `walletAvailability()`:
  `'none'` falls back to MWA; otherwise `restore()` at startup, the `SeekerConnectButton variant="sign-in"` button,
  then `signIn` (SIWS, the same payload as for MWA), `signAndSendTransactions`, `disconnect`. A network switch calls
  `configure` again with the new chain, then `connect` (like `use-net-reauth`).
- Everywhere else: MWA as before.
- One hook, `features/wallet/data-access/use-wallet.ts`, hides the choice (account, connect, signIn,
  signAndSendTransactions, disconnect); the 6 `useMobileWallet` call sites move to it.

## Consequences

- No new rules.
- New dependency: `@solana-mobile/seeker-connect-react-native` (0.2.0 has no npm dependencies).
- SDK error codes are strings (`cancelled`, `authorization-declined`, `request-declined`, ...); the numeric MWA codes
  (-4 status unknown, -5 too many payloads) do not exist there.
- Affected module: mobile. The API contract does not change. Build: Compose and the Seeker Connect AAR go into the APK,
  which the CI `android` job checks. On the emulator the path does not change (Model is not Seeker); on a Seeker the
  path (SGT, Seeker Connect, Seed Vault) is checked by hand only. Launching the wallet from the overlay sheet carries
  the same caveat as with MWA: an early prototype proved it on the emulator, not on a Seeker.
