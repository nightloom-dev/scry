# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-13T10:40Z
- Веха: M1, срок 14 Dec 06:00 UTC. Параллельно идёт M2.
- Последние принятые: #222 scry-9t0.40, #221 scry-2ez.16 (S4), #220 scry-0ow.64 (связка worker), #217, #214, #212
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо); бриф воркеров и ревьюеров — `~/docs/scry/worker-brief.md`.
- Гейт мержа: approve ревьюера + verify на актуальном main + зелёный CI; пуш одним squash-коммитом.

## Следующий шаг

Режим судьи: принять scry-0ow.39 (ядро drill) → scry-0ow.67 (операции в devnet) → подключить цепочку в `worker/main.ts`
→ scry-0ow.68 (drill-capture, настоящий пак). Рядом M1: scry-0ow.65 (закрытие инцидентов), баги живого CoinGecko
scry-0ow.71/.72/.73, scry-0ow.63 (общий счётчик кредитов). M2: scry-9t0.49 (NoticePush), scry-9t0.51, .52, .60, .61.

## Активные задачи

- scry-0ow.39 ядро drill и scry-0ow.67 цепочка devnet — reject 1, 2-й круг на ревью
- scry-0ow.65 закрытие инцидентов — approve, у воркера слияние с main (связка переписана в #220)
- scry-0ow.63 общий CreditGovernor — reject 1, 2-й круг у воркера; scry-0ow.71 разбор X-Ray по живым ответам — на ревью
- scry-9t0.63 confirmFlags (микросекунды) — approve, на выкатке; scry-9t0.49 NoticePush — у воркера

## Блокеры

1. Настоящий drill pack (§8.3): сырые ответы CoinGecko не пройдут gitleaks — scry-0ow.69 (allowlist `drill-packs/`,
   решают люди, scry-wisp-0cs); до неё ветка с паком в origin не уходит. ICE — снятие ~100% разом, нужен другой инцидент.
2. Program ID scry_guard, devnet-деплой, ключи (`KEEPER_KEYPAIR`, `DRILL_AUTHORITY_KEYPAIR`, `RECEIPT_SIGNING_KEY`),
   devnet-SOL для drill (резерв ≥ 50 SOL), VPS, домен, Firebase — люди. В конфиге guard wSOL должен быть разрешён как quote.

## Договорённости с лидом naezo (треды bd)

SIWS domain/uri `scry.nightloom.dev` (A-37); ADR-0007, -0008, -0011, -0015, -0016, -0019, -0022, -0024 приняты.
ADR-0024 (scry-wisp-zur): поля макетов v2 необязательные — сервер заполняет в scry-9t0.60, scry-9t0.61.
`heartbeatAt` в `GET /v1/guards` настоящий с #220 (scry-wisp-5vt). Drill: setup до ~45 с (scry-9t0.64 в main); коды
`drill_unavailable` (503), `drill_not_armed` (409) — тексты после scry-0ow.39. gitleaks: scry-wisp-m7a.

## Решения лида

- A-71: `refresh_reference` подписывает владелец, комиссия ≤1%. A-74: Ступень B — известное ограничение (пол не сделан).
- Сервер кодирует инструкции scry_guard из закоммиченного IDL; после `confirmed` источник истины — аккаунт в сети (A-77).
- Keeper — единственный, кто пишет `executions`, `incidents.execution_id`, `saved_usd_est`, статус watch и событие
  `event.auto_exit`; детектор владеет звонком (A-89, A-90). Sweep зависших `sent`: до 10 мин доводит, старше — только сверяет.
- Авто-выход только на L3 (A-4); тревогу решает сработавший сигнал, не максимум инцидента (A-95); пуш — A-91.
- Drill: без SDK Meteora, DAMM v2 вручную на `@solana/kit`, тесты на `litesvm`; `pct` — целый процент, pull ≤ 80%;
  задержка обнаружения в `savedPer100Usd` не масштабируется. График инцидента: кеш открытого окна — одна свеча, P2 (A-99).

## Хвосты из ревью (не потерять)

- scry-9t0.51: X-Ray не пишет `xray_verdicts` — до неё квитанцию по настоящему вердикту получить нельзя.
- S4 (docs/spikes/S4.md): 9 расхождений разборщиков с живым CoinGecko; оценка расхода ~21k кредитов/сутки при бюджете 15k.
- scry-0ow.70: хвосты keeper и лидера. scry-9t0.56: хвосты квитанций. scry-9t0.62: `DELETE /v1/me` и сигнал во время удаления.
- scry-9t0.52: радар в оверлее и Discover. scry-9t0.42, .43: хвосты Discover и тексты по локали. Миграции: в main до
  `0005`; `0006` занята веткой scry-0ow.39 (`drills.created_at`); следующая свободная `0007`.
- `rwa_mints` не заполняется — scry-0ow.54. test-count не видит тесты внутри `describe.skipIf` (наборы с БД и Redis).

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker. Порты 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
