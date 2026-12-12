# Модуль server

- Владелец: artem (см. OWNERS)
- Пути: `apps/server/`
- Контракты: `@scry/shared` (DTO API v1); IDL `scry_guard` (с модулем `guard`)
- Связанные ADR: ADR-0003

## Назначение

Поток C. Процессы `api` (Fastify, HTTP/WS v1) и `worker` (stream-hub, detector, keeper, notifier,
drill, jobs). SPEC: §5 (395–647), §7 (783–852), §8.2–8.4 (869–914), §9 (918–955), §10 (959–986).

## Публичный API

HTTP/WS API v1 — таблица §5.2 (406–445); все ответы по схемам `@scry/shared`, ошибки
`{ error: { code, message } }`. Публичная страница квитанции `GET /r/{hash}`. FCM `type=alarm|widget`.

## Зависит от

CoinGecko Pro (`COINGECKO_API_KEY`), Helius (mainnet + devnet), Jupiter v2, Firebase service account,
Postgres 16, Redis 7, программа `scry_guard`, ключи KEEPER/DRILL_AUTHORITY/RECEIPT_SIGNING (§5.9.2).

## Заметки для воркера

Раскладка §3.2: `src/api`, `src/cg`, `src/solana`, `src/xray`, `src/worker`. Ключи только в `.env`
сервера; мобильному — прокси. Мобильная половина ждёт в первую очередь: `auth/install`, SIWS,
`resolve`, `xray/token` (+deep), `trade/quote`, `guards/*`, `tx/confirm`, `devices`, `drill/*`.

## Тесты

`pnpm exec vitest run --project @scry/server`. Юнит-тестам ничего не нужно. Интеграционные тесты (миграции, `/health`
на реальных сервисах) пропускаются, пока не заданы обе переменные; каждый прогон работает в одноразовой базе и удаляет её:

```bash
export SCRY_TEST_DATABASE_URL=postgres://scry:scry@127.0.0.1:55432/scry_test SCRY_TEST_REDIS_URL=redis://127.0.0.1:56379
```

Локальный запуск: `pnpm --filter @scry/server api` (нужны `DATABASE_URL`, `REDIS_URL`; `PORT` по умолчанию 8787).
Миграции: правим `src/db/schema.ts`, затем `pnpm --filter @scry/server db:generate`.

RPC-прокси `POST /v1/rpc/:cluster`: `HELIUS_API_KEY`, `HELIUS_MAINNET_URL`, `HELIUS_DEVNET_URL` (URL по умолчанию — хосты Helius); без ключа маршрут отвечает 503.

Торговля и Guard (devnet, DAMM v2): `POST /v1/trade/quote`, `/v1/guards/*`, `GET /v1/guards`, `POST /v1/tx/confirm`. Сервер ничего не подписывает: все транзакции — неподписанные v0. `mainnet` в `trade/quote` отвечает 501 `mainnet_unsupported` (Jupiter — scry-9t0.6). Инструкции `scry_guard` собираются из `programs/scry-guard/idl/scry_guard.json` (после смены программы: `anchor build` и копия `target/idl/scry_guard.json` туда). Пул токена: таблица `drills` (`drill_mint` → `drill_pool`), иначе env `DEVNET_DAMM_POOLS` (JSON `{"<mint>":"<pool>"}`). Env `SCRY_GUARD_PROGRAM_ID` — необязательный, по умолчанию адрес из IDL. Состояние взвода в `watches`; параметры подготовленных arm/update лежат в `audit_log` (`guard.arm.prepare`, `guard.update.prepare`) до подтверждения подписи.

## Устройства, инциденты, пуши (scry-0ow.37)

- `installs.wallet` — сверх SPEC §10: кошелёк, с которым установка прошла SIWS verify (последний вошедший владеет установкой). Устройство и ack привязываются к кошельку только через `installs` в момент использования; `devices.wallet` не заполняется.
- `FCM_SERVICE_ACCOUNT` — JSON сервис-аккаунта строкой, необязателен. Нет или битый: worker пишет в лог только имя ошибки и работает без отправки пушей.
- `createIncident` (`src/incidents/notifier.ts`) — единственный писатель `incidents`: инцидент, событие `signal` и (при `ring`) событие `call` одной транзакцией, пуш после коммита. Тревога без ack 45 с — `missed`; уровень 3 без исполнения повторно звонит через 2 мин, не более 2 повторов (`sweepMissed`, `sweepRepeats` в worker).
- `incidents.last_ring_at` и `incidents.ring_count` — сверх SPEC §10: состояние звонка живёт в строке (события — только журнал). `sweepMissed`: `call_status = 'pending' and last_ring_at <= now - 45 с`; `sweepRepeats`: в одном UPDATE ставит `pending`, `last_ring_at = now`, `ring_count + 1`, пока `ring_count < 1 + MAX_REPEATS`. Инцидент без звонка (`ring = false`) имеет `last_ring_at = null` и в API `call: null`.
- Контракт для детектора (scry-0ow.38): повторные звонки прекращает ack пользователя (ответ или отбой), а со стороны детектора — только понижение `incidents.level`, выставленный `resolved_at` или привязанное исполнение (`execution_id`); других причин остановки нет.

## Подтверждение флагов и SKR (scry-9t0.4)

- `confirmFlags` (`src/radar/confirm.ts`, интервал `CONFIRM_INTERVAL_MS` = 15 мин; в worker подключает отдельная задача): открытый флаг = голос `danger` реального SGT, не подтверждён, моложе 24 ч. За проход берутся уникальные токены открытых флагов, новые флаги первыми, не больше `CONFIRM_MAX_MINTS` = 120 (в лог один раз, если что-то отрезано); оцениваются все открытые флаги выбранных токенов. Baseline голоса (`votes.price_at_vote`, `votes.liquidity_at_vote`) пишет `POST /v1/radar/votes` свежим чтением без кэша; при сбое пусто и baseline = первое чтение задачи; каждый повторный голос сбрасывает baseline и окно 24 ч.
- Правила (отклонение от SPEC 9.4, где `liquidity_events`: таблицы нет, пул токена не известен): цена упала на ≥ 70% от цены голоса; либо вывод ≥ 30% ликвидности, где считается только часть, которую не объясняет цена: `10000*r1^2*p0 <= (100-30)^2*r0^2*p1` (r — USD-резерв токена из `tokens/multi`, p — цена; в constant-product пуле резерв без вывода движется как sqrt(цены)). Правило ликвидности пропускается, если цена нулевая или неизвестна. Известные ошибки: пулы, чья стоимость движется линейно с ценой (вывод будет занижен или завышен); движение USD-цены котируемого актива. Стоимость прохода в CoinGecko (P3): `ceil(токенов/30)` вызовов `tokens/multi`, не больше 4 (1 флаг — 1, 10 — 1, 100 — 4).
- `votes.id` — публичный id флага (`flagId`, ADR-0011); `savingFlagIds` в сводке радара — до 5 последних подтверждённых.
- `POST /v1/skr/tip/prepare` — неподписанный v0: ATA автора (idempotent), `transfer_checked` минта SKR, memo `scry:tip:<flagId>`; 10/50/100 SKR. Отказы: `flag_not_found` 404, `flag_not_confirmed` 409, `own_flag` 403, `author_unknown` 409, `skr_unavailable` 503.
- Проверка чаевых — `POST /v1/tx/confirm` с `purpose: 'tip'`, `refId` = flagId: после подтверждения подписи сервер читает транзакцию (`getTransaction`, jsonParsed) и пишет `tips` только если флаг существует и не принадлежит вызывающему (подтверждённость проверяет только prepare) и в ней ровно один `transferChecked` минта SKR от кошелька вызывающего на ATA автора суммой 10/50/100 SKR и ровно одно memo `scry:tip:<flagId>`; иначе 409 `tip_mismatch`, ничего не записано. Повтор подписи — 200 без новой строки.
- `GET /v1/skr/status`: баланс по ATA, `staked` = null, premium по SGT (`sgt`) или по балансу ≥ `SKR_PREMIUM_MIN` (`skr`); `paid` ждёт покупку. Лимиты SPEC 9.5.
- Env: `SKR_MINT` (по умолчанию адрес из SPEC 9.5), `SKR_CLUSTER` (по умолчанию `mainnet`), `SKR_PREMIUM_MIN` (целые SKR; пусто = без премиума по балансу).

## Keeper (scry-0ow.61)
`src/keeper/`: `createKeeper(deps).autoExit({ incidentId, watchId })` (SPEC 7.5): симуляция `execute(A)`, при отказе и включённой Ступени B — `execute(B)` с `min_out_b` = оценка × 0.85; иначе `manual` с причиной. Ключ — файл по пути `KEEPER_KEYPAIR (путь к файлу)`, читает только worker (`loadKeeperSigner`); без ключа всегда `manual`/`keeper_not_configured`. Одна отправка на watch: строка `executions` (`sent`) пишется до отправки под advisory-локом, неподтверждённая решается по подписи, не переотправляется. `refreshSaved` (§7.6) вызывается циклом worker примерно раз в минуту. PumpSwap не поддержан: нет правила вывода аккаунтов #22/#23 (S5).
Контракт вызывающего: не ждать `autoExit` внутри транзакции, которая трогала строку инцидента (keeper обновляет её сам, ожидание блокировки ограничено).
При ответе `execution_in_progress` или `execution_pending` вызвать `autoExit` снова: повторная отправка исключена.
