# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T23:24Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC). Половина naezo: задачи закрыты, AC-0.2 maestro зелёный
  (23:19Z), идёт арх-аудит M0 → затем to:human «M0 готова к демо». M1 идёт параллельно.
- Последние принятые: scry-0ow.10 шторка (#27), A-41..A-44 (#29), ADR-0008 proposed + A-45..A-47 (#30),
  0ow.11 кошелёк (#22), 0ow.14 песочница (#23), 0ow.7 разрешения/ack (#25)

## Следующий шаг

1. CI android → мерж: #28 scry-0ow.16 онбординг (approved; перебазирован после #27, ждёт CI),
   #31 scry-0ow.9 X-Ray тикер/кошелёк/RWA (approved). Закрыть в bd после мержа.
2. После #31: scry-0ow.12 Guarded Trade (approved; ветка стоит на mobile/scry-0ow.9) —
   `git rebase --onto origin/main origin/mobile/scry-0ow.9 mobile/scry-0ow.12` → verify → PR.
3. scry-0ow.3 нативные интенты — ждёт вердикт ревьюера → PR.
4. Арх-аудит M0 (агент) → MILESTONES (итог аудита) → to:human «M0 готова к демо».
5. Дальше: 0ow.20, 0ow.21 (native, конфликтуют с 0ow.3 — после его мержа), 0ow.6 FCM (код без
   google-services.json), 0ow.13/.15/.22 — после 0ow.12/0ow.9.

## Активные задачи

- Воркеры: scry-0ow.4 OCR, scry-0ow.18 логотип CG, scry-0ow.19 Red Phone логотип/TTS.
- Ревью: scry-0ow.3. Арх-аудит M0 (ветка lead/naezo-audit-m0).
- PR: #28, #31 (CI); #32 лид (AC-0.2, STATE, JOURNAL).

## Ждёт людей / соседа

- artem: ADR-0007 (ack по installToken), ADR-0008 (floorPct nullable, scry-wisp-ayd), A-37 SIWS-домен.
- Люди: Firebase google-services.json (0ow.6), VPS+домен (scry-wisp-oq3), CI-минуты (scry-wisp-4mh).
- Seeker: перемер S3 «звонок виден» ≤5 с, TTID шторки, гарнитура TTS (0ow.19).

## Окружение

- ~/Android, ~/.gradle, ~/.android → /data/devcache. AVD scry35, emulator-5554 (-no-window).
- Fake Wallet ~/Android/apks/fakewallet-v1-debug.apk; Maestro ~/.maestro/maestro/bin; JAVA_HOME java-21.
- Gradle и эмулятор — под замком `flock /tmp/claude-1000/s/845612124446/scratchpad/gradle.lock`
  (память 15 ГБ, свободно 1–2). Release-сборка ~30 мин. Ждать: `pgrep -f "[a]ppname=gradlew"`.
- bd через DERP fra мигает: очередь scratchpad/bd-pending.txt + bd-replay.sh.
- Время в журнал — только `date -u` (UTC = local − 2 ч).

## Риски

- Стопка веток: 0ow.12 на 0ow.9; squash-мерж базы → `rebase --onto`.
- TTID шторки 753 мс (0ow.20); BackHandler общий (0ow.21); S3 ≤5 с не подтверждено.
- Trade: два потребителя useWalletSession — гонка SIWS при смене сети (задача из арх-аудита).
