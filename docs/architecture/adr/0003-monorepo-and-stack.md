# ADR-0003: pnpm-монорепо, стек и адаптация verify

- Статус: accepted; стек уточнён ADR-0026 (что из списка ниже не понадобилось), `expo-sharing` заменён ADR-0020
- Дата: 2026-12-11
- Машина/автор: naezo (лид, фаза 0)
- Задача: фаза 0 (PHASE0.md п.8)

## Контекст

Шаблон Longhaul — однопакетный TS (`src/contracts`, `src/modules`, Playwright). ТЗ (§3.2–3.3) требует
pnpm-монорепо: Expo-приложение с нативным Kotlin-модулем, сервер на Fastify, Anchor-программа на Rust,
CLI и общий пакет схем. `scripts/verify` должен одинаково гонять проверки локально и в CI, не требуя
Android SDK и Solana-тулчейна там, где они не нужны.

## Варианты

1. **pnpm workspaces по §3.2** (`node-linker=hoisted`), корневой оркестратор скриптов, корневой
   vitest с проектами. Один `scripts/verify`, тяжёлые шаги (Android, anchor) — по условию.
2. Отдельные репозитории mobile/server/program. Проще CI, но контракт `packages/shared` пришлось бы
   публиковать пакетом — лишний цикл при 3.5 днях срока.
3. npm workspaces (как в шаблоне). Expo/Metro в монорепо официально описан для pnpm/yarn с hoisting;
   ТЗ прямо называет pnpm.

## Решение

Вариант 1.

**Раскладка.** `pnpm-workspace.yaml`: `apps/*`, `packages/*`, `tools/*` и `nodeLinker: hoisted` (pnpm ≥ 10 читает настройки оттуда, не из `.npmrc`).
Пакеты: `apps/mobile` (`@scry/mobile`), `apps/server` (`@scry/server`), `packages/shared`
(`@scry/shared`), `tools/drill-capture` (`@scry/drill-capture`). `programs/scry-guard` — Anchor-воркспейс
вне pnpm (Cargo), его TS-клиент/тесты — внутри `programs/scry-guard`. `drill-packs/`, `infra/` — данные и
конфиги. Node 24 (локально и CI); рантайм сервера в Docker — по выбору владельца `server`.

**Шаблонные файлы.** `src/`, `tests/`, `playwright.config.ts`, корневой `tsconfig.json` удаляются.
Контракты живут в `packages/shared` (код), `docs/architecture/contracts/README.md` указывает туда.
Корневой `tsconfig.base.json` (strict) расширяют пакеты; у каждого пакета скрипт `typecheck`.
`e2e/`: `e2e/maestro/ac-*.yaml` (мобильные сценарии) и `e2e/api/ac-*.test.ts` (vitest).

**Мобильный шаблон.** `npx solana-mobile@latest create -t expo-kit-wallet` генерируется в `apps/mobile`
без изменений в M0 (обязательное требование трека). Continuous Native Generation: `android/` не
коммитится, создаётся `expo prebuild`. Нативные компоненты §4.1 (Activity, Service) живут в Android-
библиотеке модуля `apps/mobile/modules/scry-native/android` со своим `AndroidManifest.xml` (manifest
merger); config plugin — только для того, что нельзя объявить в библиотеке (`google-services.json`,
правки `MainApplication`). Это упрощение §4.1 (там `withDangerousMod` для Kotlin-файлов).

**Шаги `.longhaul/verify.toml`** (порядок):
1. `build` — `pnpm -s -r --if-present typecheck` (tsc --noEmit по пакетам).
2. `lint` — `pnpm -s exec eslint .` из корня (flat config, typescript-eslint; игнор `android/`, `.expo/`,
   `target/`, `dist/`).
3. `arch` — `depcruise apps packages tools e2e` с правилами ниже.
4. `test` — `pnpm -s exec vitest run` из корня (проекты: пакеты + `e2e/api`).
5. `program` — `anchor test` в `programs/scry-guard`, только если в ветке менялся `programs/`
   (иначе пропуск); `when = "programs/scry-guard/Anchor.toml"`.
6. `test-count` — `vitest list --json` из корня (все TS-тесты). JUnit и anchor-тесты не считаются
   (ponytail: верхняя граница принята, добавить счётчик при регрессиях).

**Android и Maestro вне `scripts/verify`.** Сборка APK требует Android SDK и 10+ минут, поэтому:
- CI-джоб `android` (тот же workflow, если менялись `apps/mobile/**` или `packages/shared/**`, и на push в
  main): `expo prebuild -p android` → `./gradlew assembleDebug testDebugUnitTest` → APK артефактом.
  Для задач модулей `native`/`mobile` лид мержит PR только при зелёном `android`.
- Локально (машина naezo): Android SDK в `~/Android/Sdk`, JDK 21 (ASSUMPTIONS A-1).
- Maestro-флоу `e2e/maestro/` гоняет лид на эмуляторе API 35 + Fake Wallet перед закрытием вехи;
  результат — в `MILESTONES.md`. Playwright удаляется.

**Границы (depcruise)**, заменяют правила шаблона:
- `no-cross-app` — `apps/mobile` и `apps/server` не импортируют друг друга, `programs/`, `tools/`;
  общаются только через `@scry/shared` (заменяет INV-6).
- `shared-is-leaf` — `packages/shared` не импортирует `apps/`, `tools/`, `programs/` (заменяет INV-7).
- `no-circular`, `no-test-imports-in-src` (прод-код не импортирует `*.test.ts`, `e2e/`),
  `not-to-unresolvable` — как в шаблоне.

**Контракт.** `packages/shared/src/api/` — zod-схемы DTO (§5.2, §5.5.5), фикстуры
`packages/shared/fixtures/`, тест-векторы `packages/shared/test-vectors/entities.json`. Путь `src/api/` —
защищённый для воркеров (`worker_protected`), меняется лидом через ADR + сообщение соседу.

## Последствия

- `INVARIANTS.md` (в M0, вместе с конфигами): INV-6 → `depcruise:no-cross-app`, INV-7 →
  `depcruise:shared-is-leaf`; новый INV-10 «DTO-контракт `packages/shared/src/api/` воркер не меняет»,
  `check: verify:protected-paths`.
- `worker_protected` в `verify.toml`: `docs/spec/`, `packages/shared/src/api/`, `tsconfig.base.json`,
  `eslint.config.js`, `.dependency-cruiser.cjs`, `vitest.config.ts`, `pnpm-workspace.yaml`.
- `deps.allow` — пакеты стека §3.3 ниже со ссылкой на ADR-0003; прямые зависимости сгенерированного
  шаблона `expo-kit-wallet` разрешены этим ADR и вносятся списком в M0 после генерации.
  Любая другая новая зависимость — отдельный ADR.
  - Общие: `zod`; тесты — `vitest` (ADR-0002).
  - Мобильные (§3.3): `@gorhom/bottom-sheet`, `react-native-reanimated`, `react-native-gesture-handler`,
    `victory-native`, `@shopify/react-native-skia`, `react-native-view-shot`, `expo-secure-store`,
    `expo-localization`, `expo-sharing`. Gradle (не проверяется verify, фиксируем здесь):
    `com.google.mlkit:text-recognition`, `com.google.firebase:firebase-messaging`,
    `androidx.security:security-crypto`, `androidx.core:core-ktx`.
  - Серверные (§3.3): `fastify`, `drizzle-orm`, `drizzle-kit`, `postgres`, `ioredis`, `pino`,
    `@coingecko/coingecko-typescript`, `@solana/kit`, `firebase-admin`, `@meteora-ag/cp-amm-sdk`,
    `@pump-fun/pump-swap-sdk`, `tsx`. Rust: `anchor-lang`, `anchor-spl`, `litesvm`.
- i18n без библиотеки: словари `en`/`ru` + функция `t(key, params)` в `apps/mobile/src/lib/i18n`
  (ponytail: заменить на i18next при плюрализации сложнее `{n}`).
- CI-минуты приватного репо ограничены (2000/мес): `android` только по путям; репо станет публичным к сабмиту.
- Затронутые модули: все (раскладка). Контракт — `packages/shared`.
