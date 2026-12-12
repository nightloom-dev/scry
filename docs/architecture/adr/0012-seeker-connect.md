# ADR-0012: «Connect with Seeker» — официальный @solana-mobile/seeker-connect-react-native

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: scry-vuw

## Контекст

SPEC §4.7:323: на Seeker (рецепт Solana Mobile «Detecting Seeker Users») — кнопка «Connect with Seeker»
(`SeekerConnect.configure/connect/restore`), на прочих устройствах — MWA `[ПРОВЕРИТЬ]`. Сейчас кошелёк —
только MWA через `@wallet-ui/react-native-kit` (`useMobileWallet` в 6 местах). Задача scry-9t0.19 ждёт
выбора пакета.

Проверено 2026-12-12 (npm, github.com/solana-mobile/seeker-connect): `@solana-mobile/seeker-connect-react-native`
0.2.0, Apache-2.0, peer `react-native >=0.81`; требует compileSdk 36, AGP ≥ 8.9.1, Kotlin ≥ 2.0. API:
`SeekerConnect.configure({identity, chain?})`, `walletAvailability()` (`certified|other|none`), `restore()`
(кэш без запуска кошелька), `connect()`, `signIn(payload?)` (SIWS), `signAndSendTransactions(payloads)`,
`disconnect()`; нативная кнопка `SeekerConnectButton` (`variant: connect|sign-in`, высота 56). Кошелёк
запускается из текущей Activity. Android-зависимости приходят с пакетом: `com.solanamobile:seeker-connect`,
`seeker-connect-compose`, `androidx.compose.foundation`.

## Варианты

1. Официальный `@solana-mobile/seeker-connect-react-native` только на Seeker, MWA — на остальных.
2. Только MWA (Seed Vault Wallet понимает MWA) — без кнопки «Connect with Seeker»: расходится с §4.7.
3. Своя обёртка Android SDK в `scry-native` — дубль официального модуля.

## Решение

Вариант 1.
- Детект — по рецепту: `Platform.constants.Model === 'Seeker'`. Только для UI; доверие — SGT на сервере (§9.1).
- На Seeker: `SeekerConnect.configure({ identity: walletIdentity, chain })` один раз на процесс (chain по
  `useNet`; SDK требует configure раньше любого вызова, кошелёк он не запускает), затем `walletAvailability()`:
  `'none'` → MWA; иначе `restore()` при запуске, кнопка `SeekerConnectButton variant="sign-in"`
  → `signIn` (SIWS, тот же payload, что для MWA), `signAndSendTransactions`, `disconnect`. Смена сети —
  повторный `configure` с новым chain и `connect` (как `use-net-reauth`).
- Иначе — MWA как сейчас.
- Выбор прячет один хук `features/wallet/data-access/use-wallet.ts` (account, connect, signIn,
  signAndSendTransactions, disconnect); 6 вызовов `useMobileWallet` переходят на него.

## Последствия

- Инварианты: нет.
- Зависимости: `@solana-mobile/seeker-connect-react-native ADR-0012` в `deps.allow` (у пакета 0.2.0 нет npm-зависимостей).
- Коды ошибок SDK строковые (`cancelled`, `authorization-declined`, `request-declined`, …) — числовых кодов MWA
  (-4 статус неизвестен, -5 слишком много) нет; правило денег — A-60.
- Затронутые модули и контракты: `mobile` (scry-9t0.19). Контракт API не меняется. Сборка: Compose и AAR
  Seeker Connect в APK — проверит CI android. На эмуляторе путь не меняется (Model ≠ Seeker); на Seeker —
  только ручная проверка (§13: SGT, Seeker Connect, Seed Vault) — в список S человеку. Кошелёк из шторки
  (§4.6:306) — та же оговорка, что для MWA (спайк S1).
