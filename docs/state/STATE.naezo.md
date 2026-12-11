# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T19:36Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC); M1 нарезана (scry-0ow.*), идёт параллельно
- Последняя принятая задача: scry-2ez.3 (контракт @scry/shared, PR #5)

## Следующий шаг

1. PR #3 (scry-2ez.2, шаблон expo-kit-wallet) — ждёт CI android (холодная сборка долгая) → мерж.
2. После мержа #3: воркеры на scry-2ez.4 (scry-native скелет) и scry-2ez.7 (mobile lib).
3. CI android: собирать только x86_64 на PR (ускорение), x86_64+arm64 на main.
4. Эмулятор API 35 + Fake Wallet + Maestro локально → спайки S8/S1.

## Активные задачи (воркеры)

- scry-0ow.1 — entities (shared), ветка shared/scry-0ow.1, сабагент worker.

## Фоновое

- Android SDK + эмулятор → ~/Android/Sdk (лог scratchpad/sdk-install.log).
- Таймер: 12 Dec ~03:59 локально (01:59 UTC) — продолжить прогон после лимита (CronCreate, сессия).

## Блокеры

- Firebase (google-services.json), VPS + домен — люди (scry-wisp-oq3). Ключи CG/Helius/Jupiter есть в .env naezo.
- artem просит services Postgres/Redis в CI (ждём задачу от него).

## Снимок (auto, перед компактом)
- 2026-12-11T19:33Z; ветка lead/naezo-state-1; изменённых файлов: 0; коммит: b95375c ci: android ABI x86_64 on PRs
- in_progress: scry-0ow.1 shared: extractEntities §4.4 + коррекция OCR + тест-векторы entities.json; scry-2ez.2 Шаблон expo-kit-wallet в apps/mobile + deps.allow шаблона
