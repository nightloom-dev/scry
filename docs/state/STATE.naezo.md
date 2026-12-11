# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T20:58Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC); M1 идёт параллельно
- Последние принятые: scry-2ez.4 (native скелет, PR #10), scry-2ez.7 (mobile lib, PR #11); ADR-0004 (PR #14)

## Следующий шаг

1. PR #13 (scry-0ow.2 каркас, approved) и #15 (scry-2ez.5 спайк S8, approved) — ждут CI android → мерж.
2. После #13: `rebase --onto origin/main origin/mobile/scry-0ow.2` для mobile/scry-0ow.8 (X-Ray карточка,
   approved) → PR. После #15: то же для native/scry-2ez.6 (S1) от origin/native/scry-2ez.5.
3. Дальше по bd ready: scry-0ow.10 (шторка), .11 (кошелёк+SIWS+authInstall), .9, .4, .7, .14, .17.
4. M0: AC-0.x на эмуляторе, MILESTONES (инструкция демо), арх-аудит, сообщение to:human.

## Активные задачи (воркеры)

- scry-0ow.5 — Red Phone + спайк S3, ветка native/scry-0ow.5 (от main).
- scry-2ez.6 — спайк S1 (MWA из шторки), ветка native/scry-2ez.6 (от native/scry-2ez.5).
- scry-0ow.8 — approved, ждёт мержа базы (#13).

## Окружение

- ~/Android, ~/.gradle, ~/.android → симлинки в /data/devcache (на / было 0 байт; сейчас ~11 ГБ).
- AVD `scry35` (API 35); Fake Wallet `~/Android/apks/fakewallet-v1-debug.apk`; Maestro `~/.maestro/maestro/bin`.
- JAVA_HOME=/usr/lib/jvm/java-21-openjdk. Сборка шаблона: worktree `.longhaul/tmp/build`.
- Время в журнал — только из `date -u` (дважды ошибался).
- Таймер: 12 Dec ~03:59 локально — продолжить прогон после лимита (CronCreate, только эта сессия).

## Блокеры и риски

- Минуты GitHub Actions: org ~1326/2000 за декабрь → android только на PR mobile (scry-wisp-4mh to:human).
- Firebase (google-services.json), VPS + домен — люди (scry-wisp-oq3). Ключи CG/Helius/Jupiter в .env naezo.
- S8: cold TTID шторки 520–620 мс > цели 300 мс — риск для scry-0ow.10.
