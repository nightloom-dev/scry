# ADR-0023: Виджет щитов — нативный RemoteViews; плитка и ClipboardProbeActivity

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: эпик «Дизайн v2» (scry-edi), SPEC §4.3.4, §4.11

## Контекст

SPEC §4.11: виджет показывает число активных Guard, связь с мониторингом (время последнего heartbeat) и
последнее критическое событие; обновление — FCM `type=widget` (`WidgetPush` уже в контракте) +
`updatePeriodMillis` 30 мин. Стек §3 называет `react-native-android-widget` с пометкой `[ПРОВЕРИТЬ совместимость
с Expo 58]`. §4.3.4: плитка — короткое нажатие → `ClipboardProbeActivity`, долгое → `MainActivity` (щиты).
Ни виджета, ни плитки, ни `ClipboardProbeActivity` в коде нет. Макеты: `docs/design/v2/Widget.dc.html`,
`Tile.dc.html` (ADR-0021).

## Варианты

1. `react-native-android-widget`: виджет рисуется JS-кодом в headless-задаче — новая зависимость с
   непроверенной совместимостью, запуск JS ради трёх строк текста.
2. `AppWidgetProvider` + `RemoteViews` в `scry-native` (платформа, без зависимостей), данные — нативно.

## Решение

Вариант 2.

- **Виджет** `ScryWidgetProvider` (`scry-native`, манифест модуля), разметка по макету Widget (цвета токенов,
  ADR-0021; шрифт в RemoteViews — системный, Geist в RemoteViews недоступен без растеризации — допустимо).
  Данные в `SharedPreferences` виджета: (1) `WidgetPush` из `ScryMessagingService` (`armed`, `heartbeatAt`,
  `lastEvent`); (2) по `updatePeriodMillis` 30 мин и при включении виджета — `GET /v1/guards` с сессией
  `Session` (как `IncidentAck`): число Guard в статусе `ARMED` и `heartbeatAt`. Ошибка/401 — показываются
  последние данные с временем. «Monitoring on», если heartbeat не старше 60 с на момент получения
  (§ надёжность), иначе предупреждение. Тап → приложение (щиты). Атрибуция «Data: CoinGecko» (§4.13).
- **Плитка** `ScryTileService` (`BIND_QUICK_SETTINGS_TILE`): нажатие → `ClipboardProbeActivity`
  (API 34+ — `startActivityAndCollapse(PendingIntent)`); долгое нажатие — системное
  `QS_TILE_PREFERENCES` на `MainActivity`. Предложение добавить плитку — `StatusBarManager.requestAddTileService`
  (API 33+) из карточки разрешения `tile` (`tile` добавлен в `PermissionKind` задачей scry-edi.19; запрос резолвится из колбэка `requestAddTileService`, scry-edi.23). Вид — по макету Tile (иконка, подпись).
- **`ClipboardProbeActivity`**: прозрачная, `noHistory`, `excludeFromRecents`; читает буфер только в
  `onWindowFocusChanged(true)`, извлекает сущности (`EntityGrammar`), открывает `OverlayActivity` с текстом,
  `finish()`. Буфер не логируется и не уходит на сервер целиком (§4.3.4). Пусто — короткий тост и `finish()`.
- Сервер (artem): `WidgetPush` по §4.11 (не чаще 1 раза в 15 мин, кроме уровня 3).

## Последствия

- Инварианты: новых нет; Kotlin-копия ключей `WidgetPush` — кейс в `contract.test.ts` (INV-11).
- Зависимости: нет (`react-native-android-widget` не берём).
- Контракты не меняются (`WidgetPush`, `routes.guards` уже есть). Задачи: native naezo (плитка + буфер,
  виджет), server artem (`WidgetPush`).
