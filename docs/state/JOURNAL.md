# Журнал

Append-only. Одна строка на событие:
`- <UTC время> [<машина>] <id задачи|—> — что сделано; узнали: ...`
В конце вехи старые записи сворачиваются в сводку вехи (полный текст остаётся в git).

- 2026-12-11T18:22Z [longhaul] — — проект создан из шаблона Longhaul
- 2026-12-11T18:35Z [naezo] — — сверка: коммиты b371f5a…e12ef7f — init bd/longhaul, исходники и PHASE0 от человека; расхождений нет
- 2026-12-11T19:40Z [naezo] — — фаза 0: BRIEF, INDEX, ASSUMPTIONS (A-1…A-25, спайки), ACCEPTANCE (AC-0.1…AC-D4), ARCHITECTURE, OWNERS, docs/modules/*, ADR-0003, MILESTONES; сообщение to:human scry-wisp-oq3; узнали: на машине нет Android SDK (ставлю в ~/Android/Sdk, JDK 21 есть), /dev/kvm есть, main без защиты (private free)
- 2026-12-11T19:16Z [artem] — — старт лида artem: сверка git log (b371f5a…d94231d — фаза 0 и фундамент naezo, расхождений нет); взяты scry-2ez.8 и scry-2ez.14; `@scry/shared` в deps.allow; узнали: на машине стояли rustup без default и docker-образы postgres:16/redis:7, поставлены solana-cli 4.4.2 и anchor-cli 1.2.2; порты 3000/5432/8080 заняты
- 2026-12-11T19:05Z [naezo] — — план M0: эпики M0–M3 (scry-2ez, scry-0ow, scry-9t0, scry-ub6), гейты M0 (scry-wfb, scry-8tk, scry-1gn), 16 задач M0 (7 naezo, 9 artem), сообщение to:artem scry-wisp-6im
- 2026-12-11T19:10Z [naezo] scry-2ez.1 — фундамент монорепо (PR #2); узнали: pnpm 12 читает nodeLinker только из pnpm-workspace.yaml; vitest projects падает на несуществующем каталоге; paths-filter API ненадёжен сразу после создания PR → git diff; локальная правка человека в PHASE0.md (удалена строка дедлайна) ушла в PR #2
- 2026-12-11T19:24Z [naezo] scry-2ez.3 — контракт @scry/shared (PR #5): routes.ts, 27 фикстур, AC-0.3; узнали: gitleaks generic-api-key ловит высокоэнтропийные токены в фикстурах
- 2026-12-11T19:27Z [naezo] — — нарезка M1 naezo: 17 задач scry-0ow.1…17; воркер на scry-0ow.1 (entities)
- 2026-12-11T19:36Z [naezo] — — рестарт сессии лида (процесс убит, exit 137): воркер scry-0ow.1 не успел ничего закоммитить — worktree удалён, задача перезапускается; установка SDK возобновлена; таймер продолжения пересоздан; поправка: запись фазы 0 «19:40Z» фактически ~18:58Z
- 2026-12-11T19:52Z [naezo] scry-2ez.17 — CI: services postgres:16 + redis:7 и SCRY_TEST_* в job verify (PR #7, заказ artem)
- 2026-12-11T20:01Z [naezo] scry-0ow.1 — extractEntities/ocrVariants/toEntityInputs + 79 векторов (PR #8; 1 reject: пустой тест, перебор O(C(n,3)), slug-тикер); допущения A-28…A-32, AC-5 в e2e; узнали: gitleaks generic-api-key ловит `spl-token=<mint>` в векторах → `.gitleaks.toml` allowlist для packages/shared/{test-vectors,fixtures}
- 2026-12-11T20:14Z [naezo] scry-2ez.2 — шаблон expo-kit-wallet в apps/mobile (PR #3, CI android ~35 мин холодная); воркеры на scry-2ez.4 (native) и scry-2ez.7 (mobile lib); узнали: `echo >> gradle.properties` без перевода строки ломает `expo.inlineModules.watchedDirectories` (generateInlineModules: JSON.parse)
- 2026-12-11T20:25Z [naezo] — — диск / заполнился на 100% (SDK+gradle ~10 ГБ) → ~/Android, ~/.gradle, ~/.android перенесены в /data/devcache с симлинками (свободно 11 ГБ); Docker Hub 504 в CI → gitleaks из ghcr, postgres/redis из public.ecr.aws; ревью: scry-2ez.4 и scry-2ez.7 approve после 1 reject каждая
- 2026-12-11T20:49Z [naezo] — — ADR-0004: Gradle-зависимости scry-native (appcompat, ML Kit text-recognition, firebase-messaging, security-crypto); merged scry-2ez.4 (PR #10), scry-2ez.7 (PR #11); S8 — reject (TTID-трактовка, модель task)
- 2026-12-11T20:51Z [naezo] — — CI-минуты: за декабрь у org 1326/2000 (free) → android-джоб только на PR с изменениями mobile (x86_64) и workflow_dispatch, не на push в main; артефакты 3 дня; отменён android-прогон main
- 2026-12-11T21:30Z [naezo] scry-0ow.2 — каркас §4.5 (PR #13; 1 reject: mainnet недоступен после удаления ручного URL, мёртвый код шаблона, signTransactions-утилиты)
- 2026-12-11T21:30Z [naezo] scry-2ez.5 — спайк S8 (PR #15; 1 reject: TotalTime = TTID, критерий <300 мс не подтверждён; модель task — task вызывающего); узнали: Docker Hub 504 в CI, минуты Actions на исходе (scry-wisp-4mh), / заполнен — SDK в /data/devcache
- 2026-12-11T21:30Z [naezo] — — ревью: S1 approve (MWA из шторки работает; identity/authorization-cache — общий провайдер), Red Phone reject (маркер S3, onNewIntent), инцидент approve; A-35, A-36; задача scry-0ow.19 (логотип/гарнитура Red Phone)
- 2026-12-11T21:56Z [naezo] — — merged scry-0ow.8 (PR #17), scry-2ez.6 S1 (PR #19); ADR-0005 (junit test-only), ADR-0006 (expo-asset для share картинки песочницы); A-37 SIWS domain (scry-wisp-m0n → artem); e2e/maestro/ac-0.2.yaml; MILESTONES M0 — инструкция демо (половина naezo); ревью 0ow.11 reject (двойной base64 подписи SIWS, нативный code отмены MWA)
- 2026-12-11T22:29Z [naezo] — — merged scry-0ow.17 (PR #20), scry-0ow.5 Red Phone (PR #18), ADR-0007 proposed (PR #24: ack по installToken, A-38..A-40); approved: 0ow.11 (#22), 0ow.14 (#23), 0ow.7 (#25); 0ow.10 — reject 1 (дубль ellipsify, trade-кадр, entity → сразу X-Ray, pool/tx выбрасывались); bd недоступен с ~22:00Z (DERP-реле) — операции в очереди; узнали: полная release-сборка в worktree ~30 мин, две параллельно — load 50+
