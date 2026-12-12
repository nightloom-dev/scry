# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T13:19Z
- Веха: M1, срок 14 Dec 06:00 UTC (M0 по половине artem закрыта с опозданием на сутки). Параллельно начат M2.
- Последние принятые задачи: scry-0ow.33 (#141, resolve), scry-2ez.13 (#136, infra), scry-2ez.12 (#135, быстрый X-Ray)
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо); бриф воркеров и ревьюеров — `~/docs/scry/worker-brief.md`.
- Гейт мержа: approve ревьюера + verify на актуальном main + зелёный CI; пуш одним squash-коммитом.

## Следующий шаг

Снять два блокера CI (ниже) → влить #139 и #140 → scry-0ow.40 → scry-0ow.35 → scry-0ow.38 (detector + keeper) →
scry-0ow.39 (drill) → scry-0ow.36 (exit). Параллельно: scry-0ow.34, M2 scry-9t0.1/.2, потом .3, .5, scry-0ow.54/.56.

## Активные задачи

- scry-0ow.37 — PR #139, approve, verify зелёный; CI красный (блокер 1)
- scry-2ez.15 (S5) — PR #140, approve, verify зелёный; CI красный (блокер 2). Бинарники DEX в репо — с согласия человека artem
- scry-0ow.40 (программа Guard) — reject 1, правки; ветка поверх S5, пушится после #140
- scry-0ow.35 (сделка, Guard, tx/confirm) — approve; ждёт #139 и scry-0ow.40 (IDL берётся оттуда), потом короткий заход по заметкам ревью
- scry-0ow.34 (X-Ray deep, ticker, wallet, rwa) — reject 1, правки
- scry-9t0.1 (discover) — на ревью; scry-9t0.2 (Crowd Radar) — на ревью

## Блокеры

1. CI: `pnpm install --frozen-lockfile` падает на `ERR_PNPM_IGNORED_BUILDS` (`@firebase/util`, `protobufjs` из firebase-admin).
   Нужны две строки в `allowBuilds` корневого `pnpm-workspace.yaml` — scry-0ow.51 (machine naezo, P0).
2. CI: шаг toolchain ставит anchor-cli 1.1.2, программе нужен 1.2.2 (шаг `program` в CI раньше не выполнялся).
   Нужны `avm install 1.2.2`, `avm use 1.2.2` в `.github/workflows/verify.yml` — scry-0ow.52 (machine naezo, P0).
3. scry-2ez.16 (S4) и `it.todo` X-Ray в `e2e/api/ac-0.4.test.ts`: нужен ключ CoinGecko (кладёт человек artem). Все формы
   ответов CoinGecko в resolve, X-Ray deep и discover написаны по ТЗ, не записаны с живого API.
4. Program ID scry_guard (keypair — человек), devnet-деплой, ключи keeper/drill/Helius/Jupiter/FCM, VPS и домен — люди (scry-wisp-oq3).

## Договорённости с лидом naezo (треды bd)

SIWS domain/uri `scry.nightloom.dev` (A-37); ADR-0007 ack по installToken; ADR-0008 floorPct nullable; ADR-0011
savingFlagIds; ADR-0015 tx/confirm идемпотентен по подписи; ADR-0016 `ago` в секундах; `refId` = guard id.
Ключи для словарей mobile: scry-0ow.48 (быстрый X-Ray), .50 (события инцидента), .53 (check.*), .55 (resolve.*).
Открытый вопрос к naezo (scry-wisp-65h): `radarVote.auth = jwt_sgt` делает голос без SGT (SPEC 9.2, AC-24) недостижимым.

## Решения лида в работе (уйдут в ADR/допущения при мерже)

- Сервер кодирует инструкции scry_guard из закоммиченного IDL `programs/scry-guard/idl/scry_guard.json`; тест в guard
  сверяет его со свежей сборкой. После `confirmed` источник истины для строки Guard — аккаунт в сети (scry-0ow.35).
- `tradeQuote` с arm отдаёт две независимые транзакции `[buy, arm]` (§4.8 п.4, фикстура), не одну.
- A-71 (refresh_reference подписывает владелец, потолок комиссии 1%, только ATA) — войдёт в main с scry-0ow.40.

## Хвосты из ревью (не потерять)

- У pin-режима нет значения в `GuardStatus`, активный ключ общий с guard — решить в задаче пинов.
- Leader-lock воркера в Redis (§5.1) и уровень звонка — scry-0ow.38; `chart` инцидента — scry-0ow.49.
- Таблицу `rwa_mints` никто не заполняет — scry-0ow.54; чтение кеша в CgClient без таймаута — scry-0ow.56.
- Governor CoinGecko считает на процесс (A-65); отзыва цепочки refresh нет (A-67); проверку `TRUST_PROXY` — в `loadConfig`.

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker.
Порты: 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
