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
