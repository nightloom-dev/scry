# ADR-0020: Шаринг картинок через `scry-native.shareImage` вместо expo-sharing

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo (лид)
- Задача: scry-5h4 (решение), scry-9t0.39 (баг AC-26)

## Контекст

e2e AC-26 в CI: «Share card» в шторке падает с «Another share request is being processed now».
`expo-sharing` (SharingModule.kt) держит `pendingPromise` до `onActivityResult` той Activity, из
которой вызван `shareAsync`. Песочница (MainActivity) шарит скриншот в SCRY, система открывает
OverlayActivity в отдельном task (singleTask, `taskAffinity=""`), и MainActivity не получает результат.
Promise висит до рестарта процесса, и любой следующий `shareAsync` отклоняется. То же случается с
Share card на экране X-Ray (MainActivity), если выбрать SCRY. Ещё A-58: `expo-sharing` не передаёт
EXTRA_TEXT, а §4.11 просит «image + текст со ссылкой».

JS API `scry-native` — стык A/B (§4.2), его расширение оформляется ADR.

## Варианты

1. Нативный `shareImage` в scry-native: chooser без ожидания результата, свой FileProvider.
2. Только песочница на нативный путь, Share card остаётся на expo-sharing. Тогда остаётся сценарий
   «Share card → SCRY → Share card в шторке», а A-58 не закрыт.
3. Сбрасывать зависший promise expo-sharing рефлексией или патчем пакета: хрупко, ломается при обновлении.

## Решение

Вариант 1, для обоих вызовов (песочница и Share card). Пункт ADR-0006 «share через Sharing.shareAsync»
заменён. expo-asset из ADR-0006 остаётся.

- `shareImage(fileUri: string, opts?: { title?: string; text?: string }): Promise<void>`.
  ACTION_SEND `image/png`, EXTRA_STREAM (content-uri), `ClipData` с тем же uri (даёт грант и превью
  в chooser), EXTRA_TEXT из `text`, заголовок chooser из `title`. `startActivity` без результата:
  от текущей Activity, а без неё от контекста приложения с FLAG_ACTIVITY_NEW_TASK.
- Вход: только `file://` без authority, query и fragment, расширение `.png`. Файл должен лежать внутри
  `cacheDir` или `externalCacheDir` приложения (react-native-view-shot пишет `tmpfile` в один из них
  по свободному месту). Проверка по `canonicalFile` с разделителем в префиксе. Ошибка канонизации
  отклоняет вызов. Проверка — чистая функция с JUnit.
- Свой `FileProvider` (подкласс, authority `${applicationId}.ScryShareFileProvider`), `exported=false`,
  `grantUriPermissions=true`, только `cache-path` и `external-cache-path`. Грант READ на точный uri.
- `androidx.core.content.FileProvider` приходит через appcompat (api-зависимость из ADR-0004). Новой
  Gradle-зависимости нет, как у уже используемых NotificationCompat и ServiceCompat.
- Share card передаёт `title` («Share card», его ждёт e2e AC-26) и `text` со ссылкой на квитанцию,
  если она есть. A-58 закрывается.

## Последствия

- Инварианты: нет.
- Зависимости: `expo-sharing` больше не импортируется напрямую. Его убирают из apps/mobile/package.json
  в scry-9t0.39, а строку в deps.allow лид снимает после мержа.
- Модули и контракты: JS API scry-native (`index.ts`, `types.ts`, docs/modules/native.md),
  sandbox-chat.tsx, share-card.tsx. На API < 29 `externalCacheDir` доступен на запись приложениям с
  WRITE_EXTERNAL_STORAGE: подмена PNG между снимком и шарингом даст чужую картинку, но не выход за корни
  провайдера. Целевое устройство Seeker (Android 14) этим не затронуто.
