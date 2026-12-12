# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T17:30Z
- Веха: M1, срок 14 Dec 06:00 UTC. Параллельно идёт M2.
- Последние принятые: scry-0ow.35 (#157 сделка), scry-0ow.40 (#156 программа Guard), scry-2ez.15 (#140 S5), scry-0ow.37 (#139)
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо); бриф воркеров и ревьюеров — `~/docs/scry/worker-brief.md`.
- Гейт мержа: approve ревьюера + verify на актуальном main + зелёный CI; пуш одним squash-коммитом.

## Следующий шаг

Принять детектор и keeper, связать в `worker/main.ts` → scry-0ow.39 (drill) → scry-0ow.49 + .60 (график, порядок ленты).
Параллельно: scry-0ow.34, scry-9t0.1, scry-0ow.36; потом scry-9t0.41 (ADR-0019) и scry-0ow.59 (RWA в resolve, блокирует mobile 0ow.58).

## Активные задачи

- scry-0ow.38 (детектор: S1–S8, эскалация, stream-hub, leader-lock, реплей) и scry-0ow.61 (keeper, выделен из .38) — воркеры
- scry-0ow.36 (exit/prepare) — воркер
- scry-9t0.2 (Crowd Radar) — approve, PR #158, после #157 конфликт в `app.ts`/`config.ts` снят, ждёт CI
- scry-0ow.34 (X-Ray deep, ticker, wallet, rwa) — reject 4, правки R11/R13; scry-9t0.1 (Discover) — reject 3, на ревью

## Блокеры

1. scry-2ez.16 (S4) и `it.todo` X-Ray в `e2e/api/ac-0.4.test.ts`: нужен ключ CoinGecko (кладёт человек artem). Все формы
   ответов CoinGecko в resolve, X-Ray deep и discover написаны по ТЗ, не записаны с живого API. Без ключа нет и
   настоящего drill pack (§8.3) — тесты детектора идут на синтетическом пакете.
2. Program ID scry_guard (keypair, сейчас не совпадает с `declare_id`), devnet-деплой, ключи, VPS и домен — люди (scry-wisp-oq3).

## Договорённости с лидом naezo (треды bd)

SIWS domain/uri `scry.nightloom.dev` (A-37); ADR-0007, -0008, -0011, -0015, -0016 приняты; `refId` = guard id.
ADR-0019 (scry-wisp-5ld): голос без SGT — `weighted:false`; сначала сервер (scry-9t0.41), потом naezo меняет `routes.ts`.
Params сигналов S2–S8 для словаря mobile определяет детектор (scry-0ow.38), список уйдёт в scry-wisp-aip.

## Решения лида

- A-71: `refresh_reference` подписывает владелец, потолок комиссии 1%, `arm` только с ATA. A-74: Ступень B читает
  мгновенный баланс vault, `min_out_b` задаёт keeper — известное ограничение, исправление в scry-0ow.62.
- Сервер кодирует инструкции scry_guard из закоммиченного IDL; тест программы сверяет его со свежей сборкой.
  После `confirmed` источник истины для строки Guard — аккаунт в сети (A-77).
- `tradeQuote` с arm отдаёт две независимые транзакции `[buy, arm]` (§4.8 п.4, фикстура), не одну.
- Авто-выход только на L3 во всех режимах (A-4); keeper `refresh_reference` не вызывает.
- Discover: 5 мин только у Fresh graduates, остальное 15 мин (A-75). Кеш CoinGecko: свежесть решает читатель,
  запись живёт `max(ttl, 900 с)`.

## Хвосты из ревью (не потерять)

- scry-0ow.57: общий дедлайн RPC в `tx/confirm` (сейчас худший случай ≈37 с), код `cluster_mismatch`.
- scry-0ow.62: замороженный ATA блокирует `cancel`; ошибки DEX через CPI имеют те же номера, что наши (6002, 6004).
- scry-9t0.40: радар и R19 в вердикте X-Ray, запись `xray_views`, `personal`, news/insights.
- У pin-режима нет значения в `GuardStatus`, активный ключ общий с guard — решить в задаче пинов.
- `rwa_mints` не заполняется — scry-0ow.54. Governor на процесс (A-65); `TRUST_PROXY` — в `loadConfig`; test-count не видит `describe.skipIf`.

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker.
Порты: 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
