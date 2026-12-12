# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T04:39Z
- Веха: M0 — половина naezo готова к демо. M1 — к демо в мок-режиме (to:human scry-wisp-8lq); арх-аудит
  пройден (#78); Done нет: 0ow.32 e2e, 0ow.18 логотип, 0ow.4 OCR. M2 — смержено всё, кроме 9t0.9 чипов
  (Kotlin, ждёт CI). M3 — README (#77) смержен, ub6.2 RU в работе.
- GitHub Actions НЕ запускает джобы (billing, scry-wisp-4mh): гейт — локальный verify; мерж только если
  android CI прошёл до ребейза или PR без Kotlin/Gradle. Kotlin без CI не мержить.
- Смержено с 04:10Z: #61 Radar, #63 квитанции, #65 share card, #68 пузырь, #70 LaunchStore, #72 Seeker,
  #73 баннер, #75 ассистент, #77 README, #78 аудит, #79 A-62, #80 Pin, #81 exit, #82 бандл, #83 INV-11.

## Следующий шаг

1. 9t0.9 чипы: воркер перебазирует на main → PR; мерж после CI (или разрешения людей на Gradle).
2. В работе: ub6.2 RU-локализация, 0ow.44 единый классификатор ошибок кошелька + блок итога подписи.
3. Дальше: 9t0.23 (txConfirm 4xx/401 ≠ pending, после 0ow.44), 0ow.45 (дубли: сеть, MMKV, ellipsify).
4. Заблокировано: 9t0.17/9t0.20 ← ADR-0011 ack artem (wisp-v34); a20 ← ADR-0008 ack artem.
5. Когда останется только работа людей — итог в STATE и одно сообщение to:human.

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
  apps/mobile/android и build. `df -h /data` перед новым воркером (сейчас ~19 ГБ свободно).
- Сборка, начатая при полном диске, виснет навсегда с замком (01:09Z): проверять лог демона
  ~/.gradle/daemon/*/daemon-<pid>.out.log; kill чужого процесса классификатор не даёт — просить воркера.

## Риски

- ОЗУ 15 ГБ: система убивает фоновые процессы (сборки, CI-вотчеры) — по одной Gradle-сборке, без вотчеров.

- Цепочки PR конфликтуют по en.ts/overlay-root.tsx/overlay-flow.ts/fixtures.ts → ребейз = новый android CI.
- TTID шторки 753 мс (0ow.20); S3 ≤5 с не подтверждено.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Приёмки на эмуляторе с «случайным» успехом (0ow.21) — в задании давать сценарий.

## Снимок (auto, перед компактом)
- 2026-12-12T04:52Z; ветка main; изменённых файлов: 0; коммит: ff54251 scry-0ow.44: единый классификатор ошибок кошелька (MWA + Seeker) и блок итога подписи (#87)
- in_progress: scry-9t0.23 mobile: ошибка txConfirm 4xx/401 показывается как «ждём подтверждения» — сервер не узнал о подписи, guard не отслеживается; scry-ub6.2 mobile: RU-локализация — ru.ts для всех ключей en.ts, выбор языка по локали устройства (§11.5); scry-9t0.9 native: чипы ассистента — цвет из POST /v1/resolve/quick (нативный HTTP ≤1 с, иначе серый), OCR по скриншоту при пустой структуре; scry-0ow.4 native: recognizeText — ML Kit Text Recognition v2 bundled, даунскейл 1600 px, удаление файла
