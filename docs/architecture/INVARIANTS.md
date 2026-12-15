# Инварианты

Правило без машинной проверки сюда не попадает. Формат строки:
`- **INV-N** <правило>. check: <проверка>`, где проверка —
`verify:<имя>` (встроена в scripts/verify), `depcruise:<правило>` (имя правила в .dependency-cruiser.cjs),
`test:<путь>` (файл арх-теста), `deny:<файл>` (cargo-deny). `verify` краснеет на правиле без проверки.

- **INV-1** Ветка воркера не меняет пути модулей чужой машины (OWNERS). check: verify:owners
- **INV-2** Ветка воркера не меняет SPEC, ACCEPTANCE, e2e, verify, ADR, deps.allow, контракты, CI. check: verify:protected-paths
- **INV-3** Каждая зависимость в манифестах есть в deps.allow со ссылкой на существующий ADR. check: verify:deps-allowlist
- **INV-4** AGENTS.md ≤150 строк, доки в лимитах символов `[limits]`. check: verify:size-limits
- **INV-5** Число тестов не падает относительно main. check: verify:test-count
- **INV-6** apps/mobile и apps/server не импортируют друг друга, programs/ и tools/; общий код — только через @scry/shared (tools/ может переиспользовать код apps/server). check: depcruise:no-cross-app
- **INV-7** @scry/shared не зависит от apps/, tools/, programs/. check: depcruise:shared-is-leaf
- **INV-8** Нет циклических зависимостей. check: depcruise:no-circular
- **INV-9** Прод-код не импортирует тесты. check: depcruise:no-test-imports-in-src
- **INV-10** DTO-контракт packages/shared/src/api/ воркер не меняет (только лид через ADR). check: verify:protected-paths
- **INV-11** Каждая Kotlin-копия контракта (имена и payload событий, ключи, статусы, пути, источники, имя компонента) имеет кейс в contract.test.ts, совпадает с @scry/shared и types.ts; .kt с признаками копии без кейса валит мета-кейс (ADR-0010, ADR-0013, ADR-0014). check: test:apps/mobile/modules/scry-native/contract.test.ts
- **INV-12** Граф импортов между фичами apps/mobile/src/features/* ацикличен (ADR-0014). check: test:apps/mobile/src/lib/feature-graph.test.ts
- **INV-13** SDK кошелька (`@solana-mobile/seeker-connect-react-native`, `@wallet-ui/react-native-kit`) импортируется только из features/wallet, core, cluster (ADR-0012, ADR-0014). check: depcruise:wallet-sdk-only-in-wallet
- **INV-14** Классификатор ошибок кошелька (`features/wallet/util/wallet-error`) импортируется только изнутри features/wallet; итог подписи вне кошелька — `SignErrorText` (ADR-0014). check: depcruise:wallet-errors-only-in-wallet
