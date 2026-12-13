# ADR-0022: Пуш без звонка (L1 тихое, L2 heads-up с выходом) и повторный AlarmPush по инциденту

- Статус: accepted (ack artem 2026-12-12T22:27Z, scry-wisp-wqj)
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: scry-wisp-wqj (запрос artem из ревью детектора scry-0ow.38)

## Контекст

SPEC §7.4: при чувствительности Quiet/Normal уровни L1/L2 — тихое уведомление и heads-up с кнопкой выхода,
звонок — только L3 (или выше по чувствительности Combat). В контракте есть только `AlarmPush`, а
`ScryMessagingService` на любой `type=alarm` звонит (`AlarmController.ring`). Поэтому сервер для действий
silent/headsup пуш не шлёт. Макет `docs/design/v2/Notifications.dc.html` (ADR-0021) рисует оба вида:
«Heads-up with exit · level 2» (заголовок `$VESSEL · Insiders are selling now`, вторая строка, кнопки
`Exit 100%` и `Open`) и «Quiet · level 1» (только шторка, без звука).

Второй вопрос: детектор шлёт `AlarmPush` `manual_needed`, а когда keeper подтверждает поздний авто-выход
(до ~20 с), — второй `AlarmPush` по тому же `incidentId` со статусом `auto_executed`. Сейчас второй пуш снова
вызывает `ring` (уведомление с `FLAG_INSISTENT` и full-screen intent), а `IncomingAlarmActivity.onNewIntent`
делает `recreate()` — отвеченный звонок с речью TTS начинается заново.

## Варианты

1. Поле в `AlarmPush` (`ring: '0'|'1'`) — у тихого пуша нет `status/statusText/tts`, поля стали бы
   необязательными по смыслу, нативный разбор усложняется.
2. Новый тип `notice` в объединении `Push` со своими полями; `alarm` остаётся звонком.

## Решение

Вариант 2. `NoticePush` в `packages/shared/src/api/incidents.ts` (фикстура `push.notice.json`):
`type: 'notice'`, `incidentId`, `level: '1'|'2'`, `style: 'quiet'|'headsup'`, `mint`, `symbol`, `logoUrl?`,
`reason` (локализованная главная причина), `detail?` (локализованная вторая строка), `exit: '0'|'1'`
(показывать `Exit 100%`), `cluster`, `drill`. Все значения — строки (FCM data).

Поведение приложения (нативно, без JS):

- `notice` + `quiet`: канал `scry_quiet` (IMPORTANCE_LOW, без звука и вибрации), только шторка.
  `notice` + `headsup`: канал `scry_headsup` (IMPORTANCE_HIGH, звук уведомления по умолчанию, без full-screen).
  Заголовок `$SYMBOL · reason`, текст `detail` + «Data: CoinGecko» (§4.13). Нажатие → `scry://incident/{id}`;
  `exit='1'` у `headsup` → действие `Exit 100%` → тот же deep link выхода, что у звонка (`exitDeepLink(id, 100)`).
  Id уведомления — свой у каждого инцидента; повторный `notice` по тому же инциденту обновляет его без звука
  (`setOnlyAlertOnce`).
- `alarm` по инциденту, у которого есть `notice`, снимает `notice` и звонит.
- Повторный `alarm` по инциденту, который уже звонит или отвечен: второго звонка нет. Уведомление звонка
  обновляется с `setOnlyAlertOnce(true)` без перезапуска таймера пропущенного, а открытый
  `IncomingAlarmActivity` с тем же `incidentId` обновляет статус и текст на месте (без `recreate`, речь TTS не
  прерывается; после ответа новый `tts` не читается заново). `alarm` с другим `incidentId` — как сейчас.
- Сервер (artem): шлёт `notice` для действий silent/headsup детектора; `alarm` — только для звонка.

## Последствия

- Инварианты: новых нет; Kotlin-копия ключей `NoticePush` — кейс в `contract.test.ts` (INV-11, ADR-0010).
- Зависимости: нет.
- Контракт: `NoticePush`, `Push` = `alarm | notice | widget`. Задачи: mobile/native naezo (разбор `notice`,
  каналы, вид по макету Notifications, повторный `alarm`), server artem (отправка `notice`).
