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

## Keeper (scry-0ow.61)
`src/keeper/`: `createKeeper(deps).autoExit({ incidentId, watchId })` (SPEC 7.5): симуляция `execute(A)`, при отказе и включённой Ступени B — `execute(B)` с `min_out_b` = оценка × 0.85; иначе `manual` с причиной. Ключ — файл по пути `KEEPER_KEYPAIR (путь к файлу)`, читает только worker (`loadKeeperSigner`); без ключа всегда `manual`/`keeper_not_configured`. Одна отправка на watch: строка `executions` (`sent`) пишется до отправки под advisory-локом, неподтверждённая решается по подписи, не переотправляется. `refreshSaved` (§7.6) вызывается циклом worker примерно раз в минуту. PumpSwap не поддержан: нет правила вывода аккаунтов #22/#23 (S5).
Контракт вызывающего: не ждать `autoExit` внутри транзакции, которая трогала строку инцидента (keeper обновляет её сам, ожидание блокировки ограничено).
При ответе `execution_in_progress` или `execution_pending` вызвать `autoExit` снова: повторная отправка исключена.
