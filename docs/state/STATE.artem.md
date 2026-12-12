# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T06:32Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC сорван по половине artem: ночь простояла на лимите сессии)
- Последняя принятая задача: scry-2ez.8 (#114, скелет сервера)
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо: тулчейн, порты, правила секретов и коммитов); бриф
  воркеров и ревьюеров — `~/docs/scry/worker-brief.md`.

## Следующий шаг

Принять scry-2ez.14 (скелет scry_guard, на ревью), scry-2ez.9 (клиент CoinGecko) и scry-2ez.11 (RPC-прокси).
Затем: scry-2ez.10 (auth, ADR-0018), .15 (S5, после .14), .13 (infra), .12 (после .9).
После M0 — M1 в порядке лида naezo: scry-0ow.39, .37, .35, .33, .34, .36, .38, .40; M2 scry-9t0.1…6; M3 scry-ub6.3.

## Активные задачи (воркеры)

- scry-2ez.14 — ветка `guard/scry-2ez.14`, worktree `.longhaul/tmp/wt-scry-2ez.14` (ревью)
- scry-2ez.9 — ветка `server/scry-2ez.9`, worktree `.longhaul/tmp/wt-scry-2ez.9`
- scry-2ez.11 — ветка `server/scry-2ez.11`, worktree `.longhaul/tmp/wt-scry-2ez.11`

## Блокеры

- CI не запускает джобы с 2026-12-12T04:30Z (биллинг org nightloom-dev, чинят люди). Гейт до починки:
  локальный `scripts/verify` на ветке с актуальным main + approve ревьюера; в теле PR пометка «CI down».
- scry-2ez.16 (S4): нужен ключ CoinGecko в `~/.config/scry/server.env` (кладёт Артём).
- Program ID scry_guard: keypair генерирует человек; до этого — ID из сборки (только LiteSVM).
- Devnet-деплой, keeper/drill-ключи, ключи Helius/Jupiter/FCM, VPS и домен — люди (scry-wisp-oq3).

## Договорённости с лидом naezo (12 Dec, треды bd)

SIWS domain/uri `scry.nightloom.dev` (env SIWS_DOMAIN/SIWS_URI, A-37); ADR-0007 ack по installToken;
ADR-0008 floorPct nullable — считает сервер; `description.params.symbol` для exit/cancel/update;
ADR-0011 savingFlagIds; ADR-0015 tx/confirm идемпотентен по подписи; ADR-0016 `ago` в секундах;
`TxBundle.transactions[].refId` = guard id для exit/disarm.

## Хвосты из ревью (не потерять)

- `watches.pool` NOT NULL, а `Guard.pool` в контракте nullable — миграция в scry-0ow.35.
- У pin-режима нет значения в `GuardStatus`, активный ключ общий с guard — решить в задаче пинов.
- Leader-lock воркера в Redis (§5.1) — в scry-0ow.38.

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker.
Порты: 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
