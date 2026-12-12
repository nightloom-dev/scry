# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T03:53Z
- Веха: M0 — половина naezo готова к демо. M1 — код naezo смержен (#56 FCM, #57 скелет); 0ow.24 devices — PR
  #67; e2e M1 blocked (память, сценарии в main #69). M2 — идёт.
- Последние принятые: 0ow.6 (#56), 0ow.20 (#57), 9t0.14 голосовая почта (#59), 9t0.18 живой поток (#62).
  Одобрены, ждут android CI: #60 Discover, #61 Radar, #63 квитанции, #65 share card, #66 Kotlin-грамматика,
  #67 devices, #68 пузырь, #70 LaunchStore (0ow.41).

## Следующий шаг

1. CI → мерж по очереди (конфликты en.ts/fixtures.ts/xray-card/native.md — ребейз лидом). Проверка CI —
   разово `gh pr checks`, без вотчеров.
2. На ревью: 9t0.19 Seeker Connect, 9t0.8 ассистент (база native/scry-9t0.7), 9t0.11 Pin (база
   native/scry-9t0.10), 9t0.21 баннер «не ассистент». После мержа баз — перебазировать на main.
3. Дальше: 9t0.9 чипы+OCR скриншота (после 9t0.8). Заблокировано: 9t0.17 чаевые SKR ← ADR-0011
   (proposed, ack artem scry-wisp-v34) ← 9t0.20 контракт.
4. После мержа M1: арх-аудит M1, MILESTONES (демо M1), to:human «M1 готова к демо» с оговорками.
5. Ручные проверки на эмуляторе после зелёного CI: пузырь поверх Chrome, ассистент (сценарии в PR).

## Ждёт людей / соседа

- Гейты M0: scry-wfb, scry-1gn; artem: scry-8tk, сервер AC-0.4. Гейты M1 scry-6oa/880/86s, M2 scry-9g5/5xj/1he.
- artem: сервер ещё на M0 (2ez.8 скелет); M1/M2 задачи ему заведены (scry-wisp-feh), devices 404 до 0ow.37.
- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable), A-37 SIWS-домен, tx.exit
  params.symbol (scry-wisp-658).
- Люди: Firebase google-services.json (0ow.6), VPS+домен (scry-wisp-oq3), CI-минуты (scry-wisp-4mh),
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
