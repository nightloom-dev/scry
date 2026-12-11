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
