# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T12:33Z
- Веха: M0 закрывается (сорвана по половине artem на сутки: два простоя на лимите сессии); идёт M1, срок 14 Dec 06:00 UTC
- Последние принятые задачи: scry-2ez.13 (#136, infra), scry-2ez.12 (#135, быстрый X-Ray), scry-2ez.10 (#122, auth)
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо: тулчейн, порты, правила секретов и коммитов); бриф
  воркеров и ревьюеров — `~/docs/scry/worker-brief.md`.
- CI снова гейт (репо публичный): мерж = зелёный CI + approve + verify на актуальном main; пуш одним squash-коммитом.

## Следующий шаг

Критический путь Escape Hatch: scry-0ow.40 (программа) и scry-0ow.35 (сервер: сделка, Guard, tx/confirm) →
scry-0ow.38 (detector + keeper) → scry-0ow.39 (drill) → scry-0ow.36 (exit). Параллельно: scry-0ow.37, .33, затем
.34 (X-Ray deep, с п.1 scry-g9b). scry-2ez.16 (S4) — с ключом CoinGecko. Потом M2 scry-9t0.1…6, M3 scry-ub6.3.

## Активные задачи (воркеры)

- scry-0ow.37 — `server/scry-0ow.37`, worktree `.longhaul/tmp/wt-scry-0ow.37` (reject 1, правки сделаны, ревью 2)
- scry-0ow.35 — `server/scry-0ow.35`, worktree `.longhaul/tmp/wt-scry-0ow.35` (вместе с п.2–3 scry-g9b)
- scry-0ow.33 — `server/scry-0ow.33`, worktree `.longhaul/tmp/wt-scry-0ow.33`
- scry-0ow.40 — `guard/scry-0ow.40`, worktree `.longhaul/tmp/wt-scry-0ow.40` (растёт из ветки S5, не из main)
- scry-2ez.15 (S5) — `guard/scry-2ez.15`: approve дважды, verify зелёный, **не запушена** (см. блокеры)

## Блокеры

- S5: в ветке бинарники DAMM v2, PumpSwap и fee-программы Pump с mainnet (13,6 МБ; Pump — закрытый код). Класть
  в публичный репо или качать скриптом по sha256 — решает человек artem; до этого S5 и scry-0ow.40 не пушатся.
- scry-2ez.16 (S4) и `it.todo` X-Ray в `e2e/api/ac-0.4.test.ts`: нужен ключ CoinGecko в
  `~/.config/scry/server.env` (кладёт Артём).
- Program ID scry_guard: keypair генерирует человек; до этого — ID из сборки (только LiteSVM).
- Devnet-деплой, keeper/drill-ключи, ключи Helius/Jupiter/FCM, VPS и домен — люди (scry-wisp-oq3).

## Договорённости с лидом naezo (12 Dec, треды bd)

SIWS domain/uri `scry.nightloom.dev` (env SIWS_DOMAIN/SIWS_URI, A-37); ADR-0007 ack по installToken;
ADR-0008 floorPct nullable — считает сервер; ADR-0011 savingFlagIds; `description.params.symbol` для
exit/cancel/update; ADR-0015 tx/confirm идемпотентен по подписи; ADR-0016 `ago` в секундах;
`TxBundle.transactions[].refId` = guard id для exit/disarm. Ключи текстов X-Ray для словарей — scry-0ow.48.

## Решения лида в работе (уйдут в ADR/допущения при мерже)

- Сервер кодирует инструкции scry_guard из закоммиченного IDL `programs/scry-guard/idl/scry_guard.json`;
  тест в guard сверяет его со свежей сборкой (scry-0ow.35, scry-0ow.40).
- `tradeQuote` с arm отдаёт две независимые транзакции `[buy, arm]` (§4.8 п.4, фикстура), не одну.

## Хвосты из ревью (не потерять)

- У pin-режима нет значения в `GuardStatus`, активный ключ общий с guard — решить в задаче пинов.
- Leader-lock воркера в Redis (§5.1) — в scry-0ow.38; уровень звонка (L3, L2 в Combat) решает detector.
- Auth: `jwt_sgt` отвечает 403 до подключения проверки SGT (scry-9t0.2); отзыва цепочки refresh нет (A-67).
- Governor CoinGecko считает на процесс (A-65). `chart` в деталях инцидента — scry-0ow.49.
- Плохой `TRUST_PROXY` роняет api уже после миграций — перенести проверку в `loadConfig`.

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker.
Порты: 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
