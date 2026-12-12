# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T05:29Z
- Веха: M0 — половина naezo готова. M1 — к демо в мок-режиме (scry-wisp-8lq); Done нет: 0ow.32 e2e, 0ow.18 логотип,
  0ow.4 OCR. M2 — аудит пройден (#88), инструкция демо в MILESTONES (#103); P1 по деньгам закрыты (9t0.24 #96,
  9t0.30 #104), в работе 9t0.33 (MWA-ошибки → «неизвестно»); #85 чипы ждут CI. M3 — README, AC-30, release.yml, RU.
- GitHub Actions НЕ запускает джобы (billing, scry-wisp-4mh): гейт — локальный verify; Kotlin без CI не мержить.
- ADR-0014 выполнен: depcruise wallet-sdk/wallet-errors (#98, #99), INV-12 граф фич (#100, #101).
- Смержено с 05:00Z: #94 подписи порога, #95 ADR-0015/0016 proposed, #96 A-60 блок, #97 receipt→SignErrorText,
  #100 циклы фич, #102 хвосты unconfirmed, #104 замок подписи.

## Следующий шаг

1. На ревью: 9t0.33 (P1, классификатор MWA + сохранение подписей при сбое endSession), 9t0.31 (замок Щитов/Exit).
2. Дальше: 9t0.32 (первый итог memo в mutationFn, инвалидация trade/exit) — после 9t0.31.
3. После 9t0.33: to:human «M2 готова к демо» (с оговорками: #85, 9t0.17/20, сервер artem).
4. #85 чипы: мерж после CI или разрешения людей на Gradle.
5. Ждут artem: ADR-0011 (9t0.17/9t0.20), ADR-0008 (a20), ADR-0015/0016 + refId exit (scry-wisp-5pb).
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
