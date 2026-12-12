# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T07:18Z
- Веха: M0 — половина naezo готова. M1 — к демо в мок-режиме (scry-wisp-8lq); Done нет: 0ow.32 e2e, 0ow.18 логотип,
  0ow.4 OCR. M2 — к демо (scry-wisp-hfy), чаевые SKR и порог auto добавлены; #85 чипы ждут CI.
  M3 — аудит #109 «к демо — да»; релиз ждёт секретов людей.
- GitHub Actions НЕ запускает джобы (billing, scry-wisp-4mh): гейт — локальный verify; Kotlin без CI не мержить.
- ADR-0007/0008/0011/0015/0016 accepted (ack artem 06:23); контракт в #120, #123 (packages/shared/src/api — путь лида).
- Смержено после итога ночи: #121 (9t0.36), #124 (9t0.37 ago), #125 (9t0.38 порог auto), #126, #128 (9t0.17 чаевые).
- pnpm: `--offline` не ставит новые серверные зависимости — `--prefer-offline` (ERR_PNPM_IGNORED_BUILDS esbuild — норма).

## Следующий шаг

1. Работы без людей нет: остались 0ow.4/0ow.32 (эмулятор, Gradle — разрешение людей), 0ow.18 (логотип), #85 (CI).
2. artem: scry-g9b (ago числом, повтор tx/confirm), refId exit/disarm (0ow.35/.36), floorPct auto (0ow.35).
3. При ответе людей: Gradle → прогон e2e M1/M2 (0ow.32), приёмка OCR (0ow.4), #85; гейты M0–M3.

## Ждёт людей / соседа

- Гейты M0: scry-wfb, scry-1gn; artem: scry-8tk, сервер AC-0.4. Гейты M1 scry-6oa/880/86s, M2 scry-9g5/5xj/1he.
- artem: сервер ещё на M0 (2ez.8 скелет); M1/M2 задачи ему заведены (scry-wisp-feh), devices 404 до 0ow.37.
- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable), A-37 SIWS-домен, tx.exit
  params.symbol (scry-wisp-658).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase google-services.json (0ow.6), VPS+домен (scry-wisp-oq3), CI-минуты (scry-wisp-4mh),
  логотип CoinGecko (0ow.18 blocked, scry-wisp-b4c — brand.coingecko.com за Cloudflare).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, гарнитура/громкость TTS и логотип (A-52, S3.md).

## Окружение

- ~/Android, ~/.gradle, ~/.android → /data/devcache. AVD scry35, emulator-5554 (-no-window).
- Gradle/эмулятор — `flock /tmp/claude-1000/s/845612124446/scratchpad/gradle.lock`; очередь доходила до 1,5 ч.
  Нужны JAVA_HOME=/usr/lib/jvm/java-21-openjdk, ANDROID_HOME=$HOME/Android/Sdk (local.properties).
- Ожидание процессов: `pgrep -f "[a]ppname=gradlew"`; паттерн без [] матчит сам ожидающий шелл.
- Fake Wallet ~/Android/apks/fakewallet-v1-debug.apk; Maestro ~/.maestro/maestro/bin.
- Время в журнал — только `date -u` (UTC = local − 2 ч).
- Диск /data: worktree со сборками по 10–20 ГБ; смерженные удалять, в остальных — игнорируемые
  apps/mobile/android и build. `df -h /data` перед новым воркером (сейчас ~64 ГБ свободно).
- Сборка, начатая при полном диске, виснет навсегда с замком (01:09Z): проверять лог демона
  ~/.gradle/daemon/*/daemon-<pid>.out.log; kill чужого процесса классификатор не даёт — просить воркера.

## Риски

- ОЗУ 15 ГБ: система убивает фоновые процессы (сборки, CI-вотчеры) — по одной Gradle-сборке, без вотчеров.

- Цепочки PR конфликтуют по en.ts/overlay-root.tsx/overlay-flow.ts/fixtures.ts → ребейз = новый android CI.
- TTID шторки 753 мс (0ow.20); S3 ≤5 с не подтверждено.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Приёмки на эмуляторе с «случайным» успехом (0ow.21) — в задании давать сценарий.
