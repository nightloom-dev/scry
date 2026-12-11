# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T20:03Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC); M1 нарезана (scry-0ow.*), идёт параллельно
- Последняя принятая задача: scry-0ow.1 (entities, PR #8); до неё scry-2ez.17 (CI services, PR #7)

## Следующий шаг

1. PR #3 (scry-2ez.2, шаблон expo-kit-wallet) — ждёт CI android → мерж. Параллельно локальная сборка
   APK в worktree `.longhaul/tmp/build` (лог scratchpad local-build.log).
2. После мержа #3: воркеры на scry-2ez.4 (scry-native скелет), scry-2ez.7 (mobile lib), scry-0ow.2 (app shell).
3. Спайки S8/S1 на эмуляторе: AVD `scry35` (API 35), Fake Wallet `~/Android/apks/fakewallet-v1-debug.apk`.
4. Maestro — поставить (нет на машине).

## Активные задачи (воркеры)

- нет (scry-2ez.2 — лид, PR #3).

## Окружение

- ANDROID_HOME=~/Android/Sdk (platform-tools, platforms 35/36, build-tools 36.0.0, emulator, образ API 35).
- JAVA_HOME=/usr/lib/jvm/java-21-openjdk (системная java 27 не подходит Gradle).
- Таймер: 12 Dec ~03:59 локально (01:59 UTC) — продолжить прогон после лимита (CronCreate, сессия).

## Блокеры

- Firebase (google-services.json), VPS + домен — люди (scry-wisp-oq3). Ключи CG/Helius/Jupiter есть в .env naezo.
