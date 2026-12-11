# STATE artem

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T19:16Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC)
- Последняя принятая задача: —
- Лид работает из основной сессии Claude (без хуков проекта): после компакта — `python3 scripts/hydrate lead`
  и заметки `~/docs/scry/lead-notes.md` (вне репо: тулчейн, порты, правила секретов и коммитов).

## Следующий шаг

Принять воркеров scry-2ez.8 (скелет сервера) и scry-2ez.14 (скелет scry_guard): verify → ревью → PR → мерж.
Затем scry-2ez.13 (infra, после .8), .9/.10/.11 (после .8), .15 (S5, после .14), .12 (после .9).

## Активные задачи (воркеры)

- scry-2ez.8 — ветка `server/scry-2ez.8`, worktree `.longhaul/tmp/wt-scry-2ez.8`
- scry-2ez.14 — ветка `guard/scry-2ez.14`, worktree `.longhaul/tmp/wt-scry-2ez.14`

## Блокеры

- scry-2ez.16 (S4): нужен ключ CoinGecko в `~/.config/scry/server.env` — Артём положит утром 12 Dec.
- Program ID scry_guard: keypair генерирует человек; до этого — ID из сборки (только LiteSVM).
- CI без Postgres/Redis: интеграционные тесты сервера идут только при `SCRY_TEST_DATABASE_URL` и
  `SCRY_TEST_REDIS_URL` (локально: 127.0.0.1:55432 и :56379); задача соседу на services в CI.
- Devnet-деплой, keeper/drill-ключи, ключи Helius/Jupiter/FCM — люди (сообщение scry-wisp-oq3).

## Машина artem

rustc 1.100.1 · solana-cli 4.4.2 · anchor-cli 1.2.2 · platform-tools v1.57 · node 24 · pnpm 12.28 · docker.
Порты: 3000, 5432, 8080 заняты — сервер 8787, Postgres 55432, Redis 56379.
