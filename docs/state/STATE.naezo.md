# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T02:51Z
- Веха: M0 — половина naezo готова к демо (to:human scry-wisp-5x4). Ждём гейты людей. M1 — демо-ядро, идёт.
- Последние принятые (M1): 0ow.4 OCR код (#48, задача открыта до приёмки на эмуляторе), 0ow.21 «назад»
  шторки (#49), 0ow.31 фикстуры (#50), 0ow.15 режим судьи (#51), 0ow.29 общий busy (#52), 0ow.28 «Щиты»
  позиции (#53, A-55)

## Следующий шаг

1. CI → мерж: #54 scry-0ow.30 OCR один раз на картинку (approved, перебазирован лидом).
2. Воркеры: 0ow.6 FCM (reject 1: дубль мода Expo googleServicesFile, PUSH_KEYS в INV-11 тест), 0ow.20
   скелет шторки + копия content:// в фоне (ветка от native/scry-0ow.21 — после #49 перебазировать
   `git rebase --onto origin/main 1facca9 native/scry-0ow.20`).
3. e2e M1 (лид, ветка lead/naezo-e2e-m1, не запушена): AC-21, AC-9, AC-0.2 через онбординг; добавить
   AC-3/AC-7 (шаринг из песочницы → OCR → X-Ray, файл удалён — закрывает 0ow.4), AC-19 (режим судьи на
   моке), AC-4 («назад» X-Ray→Trade→закрытие). Прогон на эмуляторе с EXPO_PUBLIC_API_MOCK=1, когда
   свободна очередь Gradle.
4. После 0ow.6: 0ow.24 POST /v1/devices. Затем — арх-аудит M1 и MILESTONES (как запустить демо).

## Ждёт людей / соседа

- Гейты M0: scry-wfb (апрув naezo), scry-1gn (общая демо); artem: scry-8tk, сервер AC-0.4.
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
  apps/mobile/android и build. `df -h /data` перед новым воркером (сейчас ~25 ГБ свободно).
- Сборка, начатая при полном диске, виснет навсегда с замком (01:09Z): проверять лог демона
  ~/.gradle/daemon/*/daemon-<pid>.out.log; kill чужого процесса классификатор не даёт — просить воркера.

## Риски

- Цепочки PR конфликтуют по en.ts/overlay-root.tsx/overlay-flow.ts/fixtures.ts → ребейз = новый android CI.
- TTID шторки 753 мс (0ow.20); S3 ≤5 с не подтверждено.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Приёмки на эмуляторе с «случайным» успехом (0ow.21) — в задании давать сценарий.
