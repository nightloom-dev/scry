# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T03:38Z
- Веха: M0 — половина naezo готова к демо. M1 — код naezo готов, ждут CI #56 FCM, #57 скелет; 0ow.24
  devices одобрен (PR после #56); e2e M1 blocked (память). M2 — идёт.
- Последние принятые: 0ow.30 (#54). Одобрены, ждут android CI: #56, #57, #59 голосовая почта, #60
  Discover, #61 Crowd Radar, #62 живой поток, #63 квитанции.

## Следующий шаг

1. CI → мерж по очереди #56, #57, #59…#63 (конфликты en.ts/fixtures.ts/xray-card — ребейз лидом).
   После #56: mobile/scry-0ow.24 на main → PR. После #57: scry-0ow.41 (owner WeakReference).
2. На ревью: 9t0.12 share card (повтор), 9t0.7 Kotlin-грамматика, 9t0.10 пузырь (Kotlin только CI).
3. Дальше: 9t0.11 Pin (после 9t0.10), 9t0.8 ассистент (после 9t0.7), 9t0.9 чипы. Заблокировано:
   9t0.17 чаевые SKR ← ADR-0011 (proposed, ack artem scry-wisp-v34) ← 9t0.20 контракт; 9t0.19 Seeker
   Connect ← decision scry-vuw (ресёрч SDK + ADR лида).
4. e2e (ветка lead/naezo-e2e-m1, worktree .claude/worktrees/lead-e2e): AC-0.2, 21, 9, 19, 3, 25; AC-26
   после 9t0.12. Прогон — scry-0ow.32 (blocked: перезапуск сборки только по команде человека).
5. Арх-аудит M1 — после мержа #56/#57/0ow.24.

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
