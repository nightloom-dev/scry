# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-11T22:29Z
- Веха: M0 — фундамент (срок 12 Dec 08:00 UTC; половина naezo закрыта, ждёт AC-0.2 maestro после #22); M1 идёт параллельно
- Последние принятые: scry-0ow.5 Red Phone (#18), scry-2ez.6 S1 (#19), scry-0ow.17 инцидент+история (#20), scry-0ow.8 X-Ray (#17)

## Следующий шаг

1. CI android → мерж: #22 scry-0ow.11 (кошелёк, approved), #23 scry-0ow.14 (песочница, approved),
   #25 scry-0ow.7 (разрешения/ack, approved). Закрыть в bd после мержа.
2. scry-0ow.10 (шторка) — повторное ревью; после мержа #22 — rebase (конфликт только app-providers.tsx:
   оставить проп overlay + ensureInstall + createClient + walletIdentity) → PR.
3. M0: maestro e2e/maestro/ac-0.2.yaml на эмуляторе (после #22) → MILESTONES; арх-аудит; to:human «M0 готова».
4. Дальше bd ready: scry-0ow.3 (SEND image/VIEW), .4 (OCR), .9 (X-Ray тикер/кошелёк/RWA), .18 (лого), .19.

## Активные задачи

- scry-0ow.10 — ревью 2 (ветка mobile/scry-0ow.10).
- PR #22, #23, #25 — CI.

## Ждёт людей / соседа

- ADR-0007 (proposed): ack по installToken — нужен accept artem (сообщение в очереди bd, ниже).
- Firebase google-services.json (scry-0ow.6 FCM), VPS+домен (scry-wisp-oq3), SIWS-домен A-37.
- Перемер S3 «звонок виден» и TTID шторки на Seeker.

## Окружение

- ~/Android, ~/.gradle, ~/.android → /data/devcache. AVD scry35, emulator-5554 поднят воркером (-no-window).
- Полная release-сборка в worktree ~30 мин; две параллельно → load 50+. Ждать Gradle: `pgrep -f "[a]ppname=gradlew"`.
- bd (Dolt longhaul-vps) с ~00:00 local мигает: tailscale через DERP fra, RTT ~600 мс. Очередь операций:
  /tmp/claude-1000/s/845612124446/scratchpad/bd-pending.txt, повтор — bd-replay.sh (фон).
- Время в журнал — только `date -u` (UTC = local − 2 ч).

## Риски

- CI-минуты (scry-wisp-4mh): android на каждый PR mobile ~20–35 мин.
- S8/0ow.10: cold TTID шторки 753 мс (цель <300) → задача на нативный скелет (в очереди bd).
- S3: «звонок виден» до 9.7 с на нагруженном эмуляторе (≤5 с не подтверждено).
