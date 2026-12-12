# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T02:00Z
- Веха: M0 — половина naezo готова к демо (to:human scry-wisp-5x4; AC-0.2 зелёный, арх-аудит пройден с
  задачами). Ждём гейты людей. M1 — демо-ядро, идёт.
- Последние принятые (M1): 0ow.12 Guarded Trade (#36), 0ow.25 (#37), ADR-0009 (#38), 0ow.22 чипы времени
  поста (#39), A-52..A-54 (#40), 0ow.19 Red Phone (#41), 0ow.13 Escape Hatch UI (#42), 0ow.27 тест
  Kotlin-копий (#43), ADR-0010/INV-11 (#46), 0ow.26 смена сети (#44)

## Следующий шаг

1. e2e M1 (лид, ветка lead/naezo-e2e-m1, не запушена): AC-21, AC-9 (X-Ray), AC-0.2 через онбординг —
   прогнать на эмуляторе с EXPO_PUBLIC_API_MOCK=1, когда освободится очередь Gradle, затем PR.
2. Воркеры (3 слота заняты): 0ow.4 OCR (approve с условиями: rebase --onto, лимит пикселей, таймаут
   Tasks.await, приёмка через шаринг из песочницы), 0ow.6 FCM (код без google-services.json), 0ow.21
   «назад» шторки (reject 1: ReactActivity.onBackPressed уводит «назад» в JS → override onBackPressed).
3. Дальше: 0ow.15 режим судьи (0ow.13 в main — разблокирован), 0ow.20 скелет шторки + копия content:// в
   фоне (после 0ow.21 — тот же OverlayActivity), 0ow.24 POST /v1/devices (после 0ow.6), 0ow.28 Shields
   позиции, 0ow.29 общий busy кошелька, 0ow.30 OCR вне retry resolve (после 0ow.4).
4. 0ow.31 фикстуры exitPrepare/guardUpdatePrepare; artem — tx.exit с символом (scry-wisp-658).

## Ждёт людей / соседа

- Гейты M0: scry-wfb (апрув naezo), scry-1gn (общая демо); artem: scry-8tk, сервер AC-0.4.
- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable), A-37 SIWS-домен.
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
- Диск /data: 01:10Z был 100% (worktree с Android-сборками по 10–20 ГБ). Смерженные worktree удалять,
  в остальных — игнорируемые apps/mobile/android и build. Проверять `df -h /data` перед новым воркером.

## Риски

- Цепочки PR конфликтуют по en.ts/overlay-root.tsx → каждый ребейз = новый android CI (~30 мин).
- TTID шторки 753 мс (0ow.20); копия content:// в главном потоке (0ow.20); S3 ≤5 с не подтверждено.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Приёмки на эмуляторе с «случайным» успехом (0ow.21: MainActivity на корне) — в задании давать сценарий.
