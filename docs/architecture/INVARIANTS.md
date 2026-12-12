# Инварианты

Правило без машинной проверки сюда не попадает. Формат строки:
`- **INV-N** <правило>. check: <проверка>`, где проверка —
`verify:<имя>` (встроена в scripts/verify), `depcruise:<правило>` (имя правила в .dependency-cruiser.cjs),
`test:<путь>` (файл арх-теста), `deny:<файл>` (cargo-deny). `verify` краснеет на правиле без проверки.

- **INV-1** Ветка воркера не меняет пути модулей чужой машины (OWNERS). check: verify:owners
- **INV-2** Ветка воркера не меняет SPEC, ACCEPTANCE, e2e, verify, ADR, deps.allow, контракты, CI. check: verify:protected-paths
- **INV-3** Каждая зависимость в манифестах есть в deps.allow со ссылкой на существующий ADR. check: verify:deps-allowlist
- **INV-4** AGENTS.md ≤150 строк, STATE.*.md ≤60 строк. check: verify:size-limits
- **INV-5** Число тестов не падает относительно main. check: verify:test-count
- **INV-6** apps/mobile и apps/server не импортируют друг друга, programs/ и tools/ — только через @scry/shared. check: depcruise:no-cross-app
- **INV-7** @scry/shared не зависит от apps/, tools/, programs/. check: depcruise:shared-is-leaf
- **INV-8** Нет циклических зависимостей. check: depcruise:no-circular
- **INV-9** Прод-код не импортирует тесты. check: depcruise:no-test-imports-in-src
- **INV-10** DTO-контракт packages/shared/src/api/ воркер не меняет (только лид через ADR). check: verify:protected-paths
- **INV-11** Kotlin-копии контракта (IncidentAck, AlarmPayload.fromMap, Permissions.KINDS, BubbleLogic: ключи Pin и строки Level) совпадают с @scry/shared и types.ts (ADR-0010, ADR-0013). check: test:apps/mobile/modules/scry-native/contract.test.ts
