# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T03:45Z
- Веха: M0 — половина naezo готова к демо (to:human scry-wisp-5x4). M1 — демо-ядро, код naezo почти весь
  (ждут CI: #56 FCM, #57 скелет шторки; 0ow.24 devices — PR после #56). M2 спланирована, идёт.
- Последние принятые: 0ow.21 (#49), 0ow.31 (#50), 0ow.15 (#51), 0ow.29 (#52), 0ow.28 (#53), 0ow.30 (#54)

## Следующий шаг

1. CI → мерж: #56 scry-0ow.6 FCM, #57 scry-0ow.20 скелет. После #56: перебазировать mobile/scry-0ow.24
   (одобрен) на main → PR.
2. M2 воркеры: 9t0.14 голосовая почта, 9t0.15 Discover, 9t0.16 Crowd Radar. Дальше JS-задачи 9t0.13
   квитанции, 9t0.18 живой поток, 9t0.12 share card; нативные 9t0.7…10 — Gradle только CI (память).
3. e2e M1 (scry-0ow.32, blocked): мок-сборку убила система по памяти; перезапуск — только по команде
   человека (команда в комментарии задачи; одна ABI x86_64). По ac-3 закроется 0ow.4.
4. Лиду: maestro AC-25/AC-26 после 9t0.14/9t0.12; арх-аудит M1 после мержа #56/#57/0ow.24.
5. Мелочь из ревью 0ow.20: LaunchStore.kt:72 owner — мёртвая WeakReference не даёт release почистить
   payload (было в main) — `owner?.get().let { it == null || it === activity }`, завести bug.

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
