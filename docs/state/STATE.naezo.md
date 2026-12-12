# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T05:00Z
- Веха: M0 — половина naezo готова к демо. M1 — к демо в мок-режиме (scry-wisp-8lq); Done нет: 0ow.32 e2e,
  0ow.18 логотип, 0ow.4 OCR. M2 — аудит пройден (#88), вердикт «не к демо» до 9t0.24 (P1, A-60) и #85
  (чипы, Kotlin, ждёт CI). M3 — README, AC-30, release.yml, RU (#89) смержены.
- GitHub Actions НЕ запускает джобы (billing, scry-wisp-4mh): гейт — локальный verify; Kotlin без CI не мержить.
- Смержено с 04:39Z: #86 гигиена слоёв, #87 классификатор ошибок, #88 аудит M2, #89 RU, #90 ADR-0014,
  #91 txConfirm unconfirmed + ручной повтор, #92 фикстура квитанции.

## Следующий шаг

1. 9t0.24 (P1: Buy после «статус неизвестен», ссылка Explorer) — на ревью → мерж.
2. В работе: 9t0.26 (receipt → SignErrorText + правило depcruise), 9t0.28 (a11y подписи порога Arm).
3. Дальше: 9t0.25 (циклы фич, INV-12, правило wallet-sdk; после 9t0.24 — lib/explorer.ts),
   9t0.29 (хвосты unconfirmed). Потом MILESTONES M2 + to:human «M2 готова к демо» (с оговорками).
4. #85 чипы: мерж после CI или разрешения людей на Gradle.
5. Заблокировано: 9t0.17/9t0.20 ← ADR-0011 ack artem; a20 ← ADR-0008; decision h3p (txConfirm идемпотентность),
   164 (формат «ago» для RU) — ждут artem.
6. Когда останется только работа людей — итог в STATE и одно сообщение to:human.

## Ждёт людей / соседа

- Гейты M0: scry-wfb, scry-1gn; artem: scry-8tk, сервер AC-0.4. Гейты M1 scry-6oa/880/86s, M2 scry-9g5/5xj/1he.
- artem: сервер ещё на M0 (2ez.8 скелет); M1/M2 задачи ему заведены (scry-wisp-feh), devices 404 до 0ow.37.
- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable), A-37 SIWS-домен, tx.exit
  params.symbol (scry-wisp-658).
- Люди: ключ подписи APK (scry-wisp-ivx), Firebase google-services.json (0ow.6), VPS+домен (scry-wisp-oq3), CI-минуты (scry-wisp-4mh),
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
