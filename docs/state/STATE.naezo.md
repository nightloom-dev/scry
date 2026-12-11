# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T20:14Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC); M1 нарезана (scry-0ow.*), идёт параллельно
- Последняя принятая задача: scry-2ez.2 (шаблон, PR #3); до неё scry-0ow.1 (PR #8), scry-2ez.17 (PR #7)

## Следующий шаг

1. Ревью и мерж scry-2ez.4, scry-2ez.7; дальше scry-2ez.5/.6 (спайки S8/S1), M1 по bd ready.
2. Локальная сборка APK шаблона в worktree `.longhaul/tmp/build` (scratchpad gradle-only.log) → эмулятор.
3. Спайки S8/S1 на эмуляторе: AVD `scry35` (API 35), Fake Wallet `~/Android/apks/fakewallet-v1-debug.apk`.
4. Maestro 2.13 в ~/.maestro/maestro/bin (JAVA_HOME=java-21).

## Активные задачи (воркеры)

- scry-2ez.4 — native скелет, ветка native/scry-2ez.4, worker.
- scry-2ez.7 — mobile lib, ветка mobile/scry-2ez.7, worker.

## Окружение

- ANDROID_HOME=~/Android/Sdk (platform-tools, platforms 35/36, build-tools 36.0.0, emulator, образ API 35).
- JAVA_HOME=/usr/lib/jvm/java-21-openjdk (системная java 27 не подходит Gradle).
- Таймер: 12 Dec ~03:59 локально (01:59 UTC) — продолжить прогон после лимита (CronCreate, сессия).

## Блокеры

- Firebase (google-services.json), VPS + домен — люди (scry-wisp-oq3). Ключи CG/Helius/Jupiter есть в .env naezo.
