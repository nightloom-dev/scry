# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T04:10Z
- Веха: M0 — половина naezo готова к демо. M1 — код naezo смержен (+#67 devices), инструкция демо в
  MILESTONES; арх-аудит M1 идёт; e2e blocked (память). M2 — финал. M3 — active (гейты scry-9mh/0gt/arb).
- Последние принятые: 0ow.24 (#67), 9t0.7 (#66), 9t0.15 (#60), 9t0.18 (#62), 9t0.14 (#59).
  Одобрены, ждут android CI: #61 Radar, #63 квитанции, #65 share card, #68 пузырь, #70 LaunchStore,
  #72 Seeker Connect, #73 баннер ассистента, #75 ассистент (8 PR).

## Следующий шаг

1. CI → мерж по очереди; конфликты xray-card/en.ts/fixtures/LaunchStore — ребейз силами воркера задачи
   (`git rebase --onto` при смене базы). Проверка CI — разово `gh pr checks`, без вотчеров.
2. После #68: перебазировать mobile/scry-9t0.11 Pin (одобрен) → PR. После #75: native/scry-9t0.9 чипы
   (на ревью) → PR. После #72: 9t0.22 (подтверждение префикса бандла), смержить README (ub6.1, reject 1
   в работе) + e2e AC-30 (scratchpad ac-30.test.ts → e2e/api/).
3. После мержа M2-PR: ub6.2 RU-локализация. Заблокировано: 9t0.17/9t0.20 ← ADR-0011 ack artem (wisp-v34).
4. Арх-аудит M1 → to:human «M1 готова к демо» (с оговорками из MILESTONES).
5. Ручные проверки на эмуляторе (пузырь, ассистент, чипы) — когда людям/памяти можно.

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
