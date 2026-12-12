# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T00:41Z
- Веха: M0 — половина naezo готова к демо (to:human scry-wisp-5x4; AC-0.2 зелёный, арх-аудит пройден с
  задачами). Ждём гейты людей. M1 — демо-ядро, идёт.
- Последние принятые (M1): 0ow.9 X-Ray тикер/кошелёк/RWA (#31), 0ow.16 онбординг (#28), 0ow.3 интенты (#34),
  0ow.23 setSession (#35), 0ow.12 Guarded Trade (#36), 0ow.25 SYSTEM_ALERT_WINDOW (#37), ADR-0009 (#38)

## Следующий шаг

1. CI → мерж: #39 scry-0ow.22 чипы времени поста (approved), #40 лид (A-52, A-53, STATE).
2. Воркеры: 0ow.4 OCR (на ветке 0ow.3; хак tmp_img убран по требованию лида), 0ow.19 Red Phone (ревью 1
   reject: бомба декода, лимит байт, SCO, белый список хостов A-53), 0ow.21 «назад» шторки (ADR-0009),
   0ow.13 Escape Hatch UI. Сейчас 4 воркера (0ow.19 — доработка) — новых не брать до освобождения.
3. Дальше: 0ow.26 (смена сети — один эффект), 0ow.15 режим судьи (после 0ow.13), 0ow.20 скелет шторки +
   копия content:// в фоне, 0ow.27 тест Kotlin-копий контракта, 0ow.6 FCM (код без google-services.json),
   0ow.24 POST /v1/devices (после 0ow.6).

## Ждёт людей / соседа

- Гейты M0: scry-wfb (апрув naezo), scry-1gn (общая демо); artem: scry-8tk, сервер AC-0.4.
- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable), A-37 SIWS-домен.
- Люди: Firebase google-services.json (0ow.6), VPS+домен (scry-wisp-oq3), CI-минуты (scry-wisp-4mh),
  логотип CoinGecko (0ow.18 blocked, scry-wisp-b4c — brand.coingecko.com за Cloudflare).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, гарнитура/громкость TTS (A-52).

## Окружение

- ~/Android, ~/.gradle, ~/.android → /data/devcache. AVD scry35, emulator-5554 (-no-window).
- Gradle/эмулятор — `flock /tmp/claude-1000/s/845612124446/scratchpad/gradle.lock`; очередь доходила до 1,5 ч.
  Нужны JAVA_HOME=/usr/lib/jvm/java-21-openjdk, ANDROID_HOME=$HOME/Android/Sdk (local.properties).
- Ожидание процессов: `pgrep -f "[a]ppname=gradlew"`; паттерн без [] матчит сам ожидающий шелл.
- Fake Wallet ~/Android/apks/fakewallet-v1-debug.apk; Maestro ~/.maestro/maestro/bin.
- Время в журнал — только `date -u` (UTC = local − 2 ч).

## Риски

- Цепочки PR конфликтуют по en.ts/overlay-root.tsx → каждый ребейз = новый android CI (~30 мин).
- TTID шторки 753 мс (0ow.20); копия content:// в главном потоке (0ow.20); S3 ≤5 с не подтверждено.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
