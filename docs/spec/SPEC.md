# ТЗ: scry

> Меняет только человек.

# SCRY — Техническое задание (полная реализация)

> **Основа:** [PRODUCT.md](PRODUCT.md) (PRD), [HACKATHON.md](HACKATHON.md) (правила, эндпоинты), ресёрч от 11 Dec 2026 (CoinGecko API, Android OS, on-chain дизайн, Solana Mobile, детектор рагов).
> **Объём:** полная реализация всех трёх эшелонов PRD, без привязки к дедлайну хакатона. Порядок работ — раздел 13.
> **Обозначения:** `[ПРОВЕРИТЬ]` — факт не подтверждён первоисточником или зависит от поведения устройства/кошелька; закрывается спайком из раздела 13.1 до начала основной разработки соответствующего модуля.

---

## 0. Содержание

1. Принятые решения и уточнения к PRD
2. Глоссарий
3. Архитектура и стек
4. Мобильное приложение
5. Бэкенд
6. On-chain программа `scry_guard` (Escape Hatch)
7. Детектор угроз и эскалация
8. Режим судьи и Rug Drill
9. Сообщество Seeker: SGT, Crowd Radar, квитанции, SKR
10. Модель данных
11. Нефункциональные требования
12. Тестирование и критерии приёмки
13. План реализации
14. Сдача хакатона и публикация в dApp Store
15. Риски и непроверенные допущения
16. Открытые вопросы

---

## 1. Принятые решения и уточнения к PRD

### 1.1. Ответы на открытые вопросы PRD §9

| # | Вопрос | Решение |
|---|---|---|
| 1 | Название | **SCRY**. Имя вынесено в одну константу (`APP_NAME`) и `app.config.ts`, переименование — одна правка. В имени нет «CoinGecko». |
| 2 | Охват Escape Hatch | Полный авто-выход для **PumpSwap** и **Meteora DAMM v2**, для остальных пулов — «Red Phone Assist» (звонок + выход в 1 тап). Совпадает с покрытием эндпоинта CoinGecko `liquidity_events` (только эти два DEX на Solana). |
| 3 | Blinks / Solana Pay | Эшелон 3, спецификация в §4.15. Не блокирует ядро. |
| 4 | Модель SKR | Прямые чаевые в SKR автору подтверждённого флага + доступ к премиум-функциям для держателей SGT/SKR + оплата слотов в SKR. Пул Rug-Bounty — Эшелон 3 (§9.6). |

### 1.2. Уточнения к PRD по итогам ресёрча (обязательны к учёту)

| Тема | Что меняется | Почему |
|---|---|---|
| Механизм Escape Hatch | Вместо «пред-подписанных транзакций» — **собственная программа `scry_guard`** с SPL-делегатом на PDA. Пользователь подписывает один раз; программа разрешает только продажу защищаемого токена с выводом строго на кошелёк владельца. | Durable nonce будет отключён (Anza SIMD-0723, не раньше 5 May 2027, уже подписанные nonce-транзакции станут недействительны); `signTransactions` в MWA 2.0 помечен deprecated и не поддерживается Fake Wallet; пред-подписанная транзакция замораживает сумму и priority fee. Подробно — §6.1. |
| «Создатель снял LP» на PumpSwap | На **канонических** пулах PumpSwap (выпускники pump.fun) LP сжигается при миграции — вывод LP невозможен. Основная угроза там — слив создателя/инсайдеров. Сценарий «снял $18K LP» в демо показываем на пуле **DAMM v2** или неканоническом пуле PumpSwap. | Pump.fun docs (через вторичные источники) `[ПРОВЕРИТЬ]` через supply LP-минта = 0. |
| DAMM v2 и блокировка | При выпуске через Meteora DBC заблокировано минимум 10% ликвидности, остальное зависит от конфигурации лаунчпада. Статус блокировки определяем по каждому пулу (`locked_liquidity_percentage` + on-chain позиции). | Meteora docs. |
| Обрезанные адреса | CoinGecko `search/pools` не обещает поиск по префиксу/суффиксу. Разрешение обрезанных адресов — по собственному индексу адресов (§5.4.3) + поиск по тикеру рядом. | CoinGecko docs. |
| Подсчёт клонов | «Найдено 37 токенов GIGA» = число уникальных base-токенов в выдаче `onchain/search/pools` по символу. В UI формулировка «найдено в индексе пулов CoinGecko». | Нет эндпоинта «все токены по символу», megafilter не фильтрует по base token. |
| Премия RWA | В CoinGecko нет цены базового актива (акции). Премия считается к **агрегированной цене токенизированного рынка** CoinGecko (`/rwas/{id}`) и между эмитентами. Цена акции на бирже — опциональный внешний источник с отдельной пометкой. | CoinGecko docs. |
| Мониторинг в реальном времени | Основной триггер для защищённых пулов — подписка на on-chain аккаунты пула через Solana RPC; CoinGecko используется для атрибуции (кто вывел LP, инсайдер ли продавец), контекста и X-Ray. WebSocket CoinGecko — только для открытых карточек, пузыря и ленты новых токенов. | WebSocket тарифицируется 0.1 кредита за каждое сообщение: 10 активных токенов в G1 ≈ 86k кредитов/сутки при бюджете Analyst ≈ 16.6k/сутки. |
| Liquidity events для Rug Drill | История `liquidity_events` есть только с May 2026. Для учебной тревоги нужен инцидент на PumpSwap/DAMM v2 не старше May 2026. | CoinGecko docs. |
| Язык UI | Основной язык интерфейса — **английский** (судьи), второй — русский. Примеры фраз в ТЗ даны по-русски, в приложении они идут через i18n-ключи. | Аудитория хакатона. |
| Fake Wallet | Поддерживает `authorize`, `signIn`, `signAndSendTransactions`, `signMessages`. Приложение не использует `signTransactions` вообще. | mock-mwa-wallet README. |

---

## 2. Глоссарий

| Термин | Значение |
|---|---|
| X-Ray | Карточка-рентген токена/кошелька поверх текущего приложения. |
| Verdict | Вывод SCRY: `CLEAN` / `CAUTION` / `DANGER` + скор 0–100 + фраза-диагноз. Вычисляется SCRY, не является полем CoinGecko. |
| Fact | Атомарный факт карточки с привязкой к эндпоинтам-источникам и времени получения. |
| Guard | On-chain аккаунт защиты позиции (PDA программы `scry_guard`). |
| Keeper | Серверный процесс, который по тревоге вызывает `execute` у `scry_guard`. |
| Incident | Зафиксированная детектором угроза по позиции пользователя (уровень 1–3). |
| Red Phone | Тревога уровня 3 в виде входящего звонка поверх экрана блокировки. |
| Insider set | Множество адресов, чьи продажи считаются инсайдерскими: создатель, топ-холдеры, топ-трейдеры с крупной прибылью, крупнейшие LP. |
| Drill pack | Записанный с CoinGecko набор данных реального исторического инцидента для учебной тревоги. |
| SGT | Seeker Genesis Token (Token-2022 NFT, один на устройство Seeker). |
| SKR | Токен экосистемы Solana Mobile. |

---

## 3. Архитектура и стек

### 3.1. Компоненты

```mermaid
flowchart LR
  subgraph Phone["Android / Seeker"]
    EP["Точки входа ОС<br/>Assist · PROCESS_TEXT · Share · Bubble · QS Tile"]
    OV["OverlayActivity<br/>RN root ScryOverlay"]
    MA["MainActivity<br/>RN root ScryApp"]
    NM["scry-native (Kotlin)<br/>OCR · FCM · Alarm · Bubble · Assist"]
    WL["Кошелёк<br/>Seed Vault (Seeker Connect) / MWA"]
  end
  subgraph Backend["SCRY backend"]
    API["api (Fastify)"]
    WK["worker: stream-hub · detector · keeper · notifier · drill · jobs"]
    PG[("Postgres")]
    RD[("Redis")]
  end
  CG["CoinGecko API<br/>REST + WebSocket"]
  RPC["Solana RPC (Helius)<br/>mainnet + devnet"]
  JUP["Jupiter Swap API v2"]
  FCM["Firebase Cloud Messaging"]
  PRG["scry_guard program"]
  EP --> NM --> OV
  OV <--> API
  MA <--> API
  OV --> WL
  MA --> WL
  WL --> RPC
  API --> CG
  API --> RPC
  API --> JUP
  WK --> CG
  WK --> RPC
  WK --> FCM --> NM
  WK --> PRG
  API --- PG & RD
  WK --- PG & RD
```

### 3.2. Монорепозиторий

```
scry/
  apps/mobile/                 # Expo, шаблон expo-kit-wallet (npx solana-mobile@latest create)
    app/                       # expo-router: экраны основного приложения
    src/overlay/               # корневой компонент ScryOverlay (вторая RN-точка входа)
    src/features/              # xray, trade, guard, radar, drill, history, onboarding
    src/lib/                   # api-клиент, wallet, i18n, attribution
    modules/scry-native/       # Expo Module (Kotlin) + config plugin
  apps/server/                 # Node 22 LTS + TypeScript + Fastify
    src/api/                   # HTTP + WS для клиента
    src/cg/                    # клиент CoinGecko, кеш, credit governor
    src/solana/                # RPC, сборка транзакций, парсинг пулов
    src/xray/                  # агрегатор, verdict engine, resolver
    src/worker/                # stream-hub, detector, keeper, notifier, drill, jobs
  programs/scry-guard/         # Anchor (Rust)
  packages/shared/             # zod-схемы DTO, константы, тест-векторы (entities.json)
  tools/drill-capture/         # CLI записи drill pack с CoinGecko
  drill-packs/                 # записанные инциденты (JSON + manifest)
  infra/                       # docker-compose.yml, Caddyfile, .env.example
  docs/                        # CALIBRATION.md, PRIVACY.md, THREAT_MODEL.md
```

Пакетный менеджер — pnpm workspaces (`node-linker=hoisted` в `.npmrc`, иначе Metro/Expo в монорепо ломается).

### 3.3. Стек и версии

| Слой | Выбор | Примечание |
|---|---|---|
| Мобильный шаблон | `npx solana-mobile@latest create -t expo-kit-wallet` | Обязательное требование трека. Шаблон: `expo ~58.0.x`, `react-native 0.88.0`, `@solana/kit ^8.4`, `@wallet-ui/react-native-kit ^4.4`, `@tanstack/react-query ^5`, `@solana-mobile/seeker-connect-react-native ^0.2`, `@solana-mobile/skr-genesis-token ^1.0`. Версии сверить с `package.json` после генерации `[ПРОВЕРИТЬ]`. |
| Сборка | Dev build (`expo prebuild` + `expo run:android`), Expo Go не поддерживается (MWA и свои нативные модули). | Release APK: `cd android && ./gradlew :app:assembleRelease` или `eas build -p android --profile dapp-store` (`buildType: apk`). |
| Нативный код | Один Expo Module `scry-native` (Kotlin) + config plugin. | Все системные интеграции в одном модуле, без россыпи библиотек. |
| UI | Компоненты шаблона + `@gorhom/bottom-sheet` (шторка), `victory-native` (Skia) для графиков, `react-native-view-shot` (карточка для шаринга). | |
| Share intent | Собственные intent-filter на `OverlayActivity` (не `expo-share-intent`, т.к. он маршрутизирует в main activity). | |
| OCR | ML Kit Text Recognition v2, bundled-модель (`com.google.mlkit:text-recognition`). | Работает без GMS на эмуляторе. |
| Push | Firebase Cloud Messaging, собственный `FirebaseMessagingService` в `scry-native` (без `@react-native-firebase`). | Тревога обрабатывается нативно, без запуска JS. |
| Виджет | `react-native-android-widget` `[ПРОВЕРИТЬ совместимость с Expo 58]`. | |
| Бэкенд | Node 22 LTS, TypeScript, Fastify 5, zod, Drizzle ORM, ioredis, pino, `@coingecko/coingecko-typescript`, `@solana/kit`, `firebase-admin`, `@meteora-ag/cp-amm-sdk`, `@pump-fun/pump-swap-sdk`. | |
| БД | Postgres 16, Redis 7. | |
| On-chain | Anchor (Rust), тесты на LiteSVM с загруженными бинарями PumpSwap и DAMM v2. | |
| RPC | Helius (mainnet + devnet), ключ только на сервере. | |
| Своп (mainnet) | Jupiter Swap API v2 (`api.jup.ag/swap/v2`, заголовок `x-api-key`, ключ на сервере). | Jupiter только mainnet. |
| Хостинг | Один VPS + docker compose (caddy, api, worker, postgres, redis). | Масштаб хакатона и первых пользователей. |
| Наблюдаемость | Sentry (app + server), pino-логи, Prometheus-метрики `/metrics`. | |

### 3.4. Сети

- Рыночные данные CoinGecko — всегда mainnet.
- Исполнение транзакций — переключатель **Mainnet / Devnet** в настройках, индикатор сети в шапке каждой поверхности с кнопками транзакций (красная плашка `DEVNET`).
- Смена сети требует повторного `authorize` в кошельке (`solana:mainnet` / `solana:devnet`).
- `scry_guard` развёрнут в обеих сетях с одним Program ID. PumpSwap (`pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`) и DAMM v2 (`cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG`) имеют одинаковые ID в mainnet и devnet.

---

## 4. Мобильное приложение

### 4.1. Карта Android-компонентов

Все компоненты добавляются config plugin'ом модуля `scry-native` (`withAndroidManifest` + `withDangerousMod` для Kotlin-файлов).

| Компонент | Тип | Назначение | Ключевые атрибуты |
|---|---|---|---|
| `MainActivity` | ReactActivity (шаблон) | Центр управления, онбординг, песочница. | — |
| `OverlayActivity` | ReactActivity, компонент `ScryOverlay` | Шторка X-Ray поверх любого приложения. | Тема translucent (`windowIsTranslucent=true`, прозрачный фон, без title), `taskAffinity=""`, `launchMode=singleTask`, `excludeFromRecents=true`, `windowSoftInputMode=adjustResize`. Intent-filter: `PROCESS_TEXT` (`text/plain`), `SEND` (`text/*`, `image/*`), `SEND_MULTIPLE` (`image/*`), `VIEW` для `scry://` deep links. |
| `ClipboardProbeActivity` | Kotlin Activity | Чтение буфера обмена из пузыря/плитки. | Прозрачная, `noHistory`, `excludeFromRecents`. Читает буфер в `onWindowFocusChanged(true)`, затем открывает `OverlayActivity` и `finish()`. |
| `IncomingAlarmActivity` | Kotlin Activity | Экран «входящего звонка» Red Phone. | `showWhenLocked`, `turnScreenOn`, `excludeFromRecents`, своя task. Нативная, без RN. |
| `ScryVoiceInteractionService` + `ScrySessionService` + `ScryRecognitionService` (заглушка) | Services | Роль цифрового ассистента. | `BIND_VOICE_INTERACTION`, `@xml/interaction_service` (`supportsAssist=true`). |
| `BubbleService` | Foreground service | Плавающий пузырь закреплённых токенов. | `foregroundServiceType="specialUse"`, property `PROPERTY_SPECIAL_USE_FGS_SUBTYPE=floating_token_monitor`. |
| `ScryTileService` | TileService | Плитка быстрых настроек. | `BIND_QUICK_SETTINGS_TILE`, на API 34+ только `startActivityAndCollapse(PendingIntent)`. |
| `ScryMessagingService` | FirebaseMessagingService | Приём тревог и обновлений виджета. | — |
| Widget provider | AppWidgetProvider (библиотека) | Виджет щитов. | — |

**Разрешения:** `INTERNET`, `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `ACCESS_NOTIFICATION_POLICY`, `SYSTEM_ALERT_WINDOW`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`, `WAKE_LOCK`, `VIBRATE`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `RECEIVE_BOOT_COMPLETED` (восстановление пузыря). Доступ к медиатеке не нужен: изображения приходят через share-URI.

`targetSdkVersion` = 35 (или выше, если требует шаблон), `minSdkVersion` = как в шаблоне.

### 4.2. Модуль `scry-native` — публичный JS API

```ts
// apps/mobile/modules/scry-native/index.ts
export type LaunchSource = 'process_text' | 'share_text' | 'share_image' | 'assist' | 'clipboard' | 'tile' | 'bubble' | 'deeplink';

export type ScreenText = { text: string; bounds: [l: number, t: number, r: number, b: number] };

export type LaunchPayload = {
  source: LaunchSource;
  text?: string;            // выделенный/расшаренный/скопированный текст
  imageUri?: string;        // file:// в cacheDir (скопирован из content://)
  screen?: { packageName?: string; texts: ScreenText[]; screenshotUri?: string; capturedAt: number };
  entity?: EntityRef;       // если сущность уже выбрана в нативной сессии ассистента
};

export interface ScryNative {
  getLaunchPayload(): Promise<LaunchPayload | null>;     // payload текущего запуска OverlayActivity
  addLaunchListener(cb: (p: LaunchPayload) => void): Subscription; // повторные запуски singleTask
  finishOverlay(): void;                                  // закрыть шторку, вернуть пользователя в исходное приложение
  recognizeText(uri: string): Promise<{ text: string; bounds: number[] }[]>; // ML Kit, даунскейл до 1600 px
  permissions: {
    status(): Promise<Record<PermissionKind, 'granted' | 'denied' | 'unavailable'>>;
    request(kind: PermissionKind): Promise<void>;         // открывает нужный системный экран
  };
  bubble: { show(pins: Pin[]): Promise<void>; update(pins: Pin[]): Promise<void>; hide(): Promise<void> };
  alarm: { test(payload?: AlarmPayload): Promise<void> }; // локальная тестовая тревога для онбординга
  push: { getToken(): Promise<string>; addTokenListener(cb: (t: string) => void): Subscription };
  setSession(s: { apiBase: string; installToken: string; jwt?: string; locale: string }): Promise<void>; // для нативных HTTP-вызовов
}
export type PermissionKind = 'notifications' | 'overlay' | 'fullScreenIntent' | 'dnd' | 'batteryOptimization' | 'assistant';
```

Нативный код хранит `apiBase`, `installToken`, `jwt` в `EncryptedSharedPreferences`, чтобы сессия ассистента, плитка и тревога могли обращаться к серверу без запуска JS.

### 4.3. Точки входа

#### 4.3.1. Жест ассистента (VoiceInteractionService)

1. Пользователь назначает SCRY цифровым ассистентом (онбординг, шаг 3): сначала `RoleManager.createRequestRoleIntent(ROLE_ASSISTANT)`, при недоступности — `Settings.ACTION_VOICE_INPUT_SETTINGS` с подсказкой.
2. По жесту система вызывает `ScrySession.onHandleAssist(AssistState)` и `onHandleScreenshot(Bitmap)`.
3. Нативно (Kotlin): обход `AssistStructure` → список `ScreenText` с координатами; извлечение сущностей той же грамматикой, что и в TS (§4.4), по общим тест-векторам `packages/shared/test-vectors/entities.json`.
4. Если из структуры ничего не извлеклось (WebView, Compose, RN-приложения дают скудную структуру) — ML Kit OCR по скриншоту.
5. Сессия показывает нативный UI поверх экрана (`onCreateContentView`): цветные чипы-метки у найденных сущностей (позиция по `bounds`); цвет чипа — из `POST /v1/resolve/quick` (нативный HTTP, ≤ 1 с, без ответа — серый чип).
6. Тап по чипу → `OverlayActivity` с `entity` → полный X-Ray. Одна сущность на экране → сразу X-Ray без чипов.
7. Скриншот не покидает устройство. В `screenshotUri` он сохраняется во временный файл `cacheDir` и удаляется после OCR.

Краевые случаи: `FLAG_SECURE` (пустой скриншот и структура) → подсказка «Это приложение запрещает чтение экрана. Выделите текст или скопируйте адрес»; ассистент сброшен после переустановки → баннер в приложении «SCRY больше не ассистент — вернуть».

#### 4.3.2. Меню выделения текста (PROCESS_TEXT)

`OverlayActivity` получает `Intent.EXTRA_PROCESS_TEXT`, возвращает `RESULT_CANCELED` (текст в исходном поле не меняем). Пункт меню — `android:label="Scan with SCRY"`.

#### 4.3.3. Системное «Поделиться»

- `text/*`: `EXTRA_TEXT` → извлечение сущностей.
- `image/*`: `EXTRA_STREAM` → копия в `cacheDir` сразу в `onCreate` (права на content-URI живут только с задачей) → OCR → извлечение сущностей → удаление файла.
- Ссылки распознаются по шаблонам (§4.4): GeckoTerminal, CoinGecko, DexScreener, Birdeye, Solscan, Solana Explorer, pump.fun, Meteora, Raydium, Jupiter, Blinks (`solana-action:`, `dial.to`), Solana Pay (`solana:`).

#### 4.3.4. Пузырь, плитка, буфер обмена

- **Пузырь:** `BubbleService` рисует `TYPE_APPLICATION_OVERLAY` с 1–5 закреплёнными токенами; кольцо цвета вердикта и пульсация при инциденте уровня ≥ 1. Тап → `ClipboardProbeActivity` (проверка буфера) или, если буфер пуст, X-Ray закреплённого токена. Долгий тап → меню (открепить, открыть щиты, скрыть пузырь).
- Данные пузыря: пока пузырь виден, сервис держит WebSocket `/v1/live/pins`; при скрытом пузыре — только FCM.
- **Плитка:** короткое нажатие → `ClipboardProbeActivity`; долгое → `MainActivity` (щиты). Предложение добавить плитку — `StatusBarManager.requestAddTileService` (API 33+) `[ПРОВЕРИТЬ]`.
- **Буфер:** читается только в `ClipboardProbeActivity.onWindowFocusChanged(true)`; содержимое не логируется и не отправляется на сервер целиком — только извлечённые сущности.

#### 4.3.5. Deep links

`scry://xray/token/{mint}`, `scry://xray/wallet/{address}`, `scry://xray/ticker/{symbol}`, `scry://incident/{id}`, `scry://drill`, `https://<domain>/r/{hash}` (App Link на квитанцию).

### 4.4. Извлечение сущностей на устройстве

Грамматика едина для TS (`packages/shared/entities.ts`) и Kotlin; совпадение поведения гарантируют общие тест-векторы.

| Тип | Правило |
|---|---|
| Полный адрес | `[1-9A-HJ-NP-Za-km-z]{32,44}`, декодируется base58 ровно в 32 байта. |
| Обрезанный адрес | `([1-9A-HJ-NP-Za-km-z]{3,8})(…|\.{2,3}|\*{2,})([1-9A-HJ-NP-Za-km-z]{3,8})`. |
| Тикер | `\$[A-Za-z][A-Za-z0-9]{1,14}` (исключить суммы вида `$100`). Без `$` — только если слово совпадает с тикером из ссылки/контекста. |
| Ссылки | Регулярки для доменов из §4.3.3, извлечение mint/pool/wallet из пути. |
| Время поста | `\b([01]?\d|2[0-3]):[0-5]\d\b`, относительные `\d+\s?(m|min|h|hr|d)\b`, «вчера/yesterday» — кандидаты для Post-Time Alignment. |
| Название компании | Эшелон 3: сопоставление со списком компаний из `public_treasury` (кешируется с сервера). |

**Коррекция OCR.** Base58 не содержит `0 O I l`. Для строк длиной 32–44, не прошедших декодирование, генерируются варианты по таблице путаниц `{0→[o,D], O→[o,D,Q], I→[1,i,L,j], l→[1,i,L]}` (не более 64 вариантов, ограничение на 3 замены); валидные по base58 варианты уходят на сервер в `POST /v1/resolve`, где проверяется существование аккаунта (`getMultipleAccounts`). Принимается единственный существующий вариант; несколько — показывается выбор.

На сервер уходит только список сущностей (+ тикеры рядом с обрезанным адресом как контекст), без текста переписки.

### 4.5. Экраны (expo-router) и вторая RN-точка входа

**Основное приложение (`MainActivity`):**

| Маршрут | Содержимое |
|---|---|
| `onboarding/[step]` | 3 шага (§4.12). |
| `(tabs)/shields` | Позиции кошелька с вердиктами, спам/неоценённые отдельно, статусы Guard, «Выйти из всех защищённых», счётчик спасённого. |
| `(tabs)/discover` | Лента и Crowd Radar с фильтрами. |
| `(tabs)/history` | Проверки, квитанции, инциденты, голосовая почта. |
| `(tabs)/settings` | Сеть, чувствительность по умолчанию, разрешения, пузырь, язык, профиль SGT/SKR, удаление данных. |
| `sandbox` | Песочница-чат (§8.1). |
| `drill` | Учебная тревога (§8.2). |
| `xray/token/[mint]`, `xray/wallet/[address]`, `xray/ticker/[symbol]`, `xray/rwa/[id]` | Полноэкранные версии X-Ray. |
| `incident/[id]` | Хронология, секундный график, транзакция, сумма спасённого. |
| `receipt/[hash]` | Квитанция проверки. |

**Overlay (`OverlayActivity`, компонент `ScryOverlay`):** собственный стек внутри bottom sheet (без expo-router): `Resolve → XRay(token|wallet|ticker|rwa) → Trade → ArmGuard`. Свайп вниз / «назад» → `finishOverlay()`. Обе Activity используют общий JS-рантайм (один `ReactHost`), поэтому кеш react-query и состояние кошелька общие.

Холодный старт overlay при неактивном JS: `OverlayActivity` сразу показывает нативный скелет шторки (layout в XML) и заменяет его RN-видом после монтирования — цель «скелет < 300 мс» выполняется нативно.

Кошелёк из overlay: `transact()` / Seeker Connect вызываются из `OverlayActivity`. Если спайк S1 (§13.1) покажет, что возврат из кошелька попадает не в ту задачу, подпись переносится в `MainActivity` через deep link `scry://sign?op=...` с возвратом в исходное приложение после подписи.

### 4.6. Карточка X-Ray (overlay)

Порядок блоков строго по PRD §5.C:

1. **Шапка вердикта:** логотип, имя, статус (`Original` / `Clone` / `RWA` / `Launchpad (bonding curve)` / `Graduated`), цена и 24h, цветной вердикт, фраза-диагноз, плашка «Verdict computed by SCRY from CoinGecko data — not a CoinGecko field», бейдж атрибуции.
2. **«Кто на другой стороне»:** создатель и запуск, пульс ликвидности, умные деньги, динамика толпы, живой поток, новости/инсайты, Crowd Radar. Каждая строка раскрывается в факты с цифрами; у каждого факта значок «i» с источником (эндпоинт и время получения).
3. **Персональный контекст** (если кошелёк подключён): «У тебя уже есть: средний вход, результат» — из `wallets/{address}/pnl` по этому токену; доля портфеля для планируемой покупки — из `wallets/{address}/balances`.
4. **Действия:** `Buy` (пресеты $10/$25/$50 + ввод), `Buy + Arm Escape Hatch` (если пул поддерживается), `Pin` (пузырь), `Share card`, `Save receipt`, `Vote` (только SGT), `Switch to original` (для клонов).

**Загрузка:** запросы `GET /v1/xray/token/{mint}` (быстрый, цель ≤ 2 с) и `GET /v1/xray/token/{mint}/deep` (2–4 с) уходят параллельно. Быстрый рендерит вердикт v1 с флагом `partial: true`; глубокий заменяет вердикт целиком (с пометкой «уточнено»). Живой поток — WebSocket `/v1/live?pool=` после рендера шапки.

**Живой поток:** полоса баланса уникальных покупателей/продавцов (m5) из канала `OnchainPoolStats`, лента сделок из `OnchainTrade` с подсветкой `Insider selling now`, если `txf` (отправитель) входит в insider set токена. Подписка снимается при закрытии карточки или через 10 минут бездействия.

### 4.7. Кошелёк и аутентификация

- **Подключение:** на Seeker (определяется по рецепту Solana Mobile «Detecting Seeker Users» `[ПРОВЕРИТЬ]`) — кнопка «Connect with Seeker» (`SeekerConnect.configure/connect/restore`); на прочих устройствах и в эмуляторе — MWA через `@wallet-ui/react-native-kit` (`connect`, кеш авторизации через `cache`). Отмена выбора кошелька — нормальный исход, без ошибки в UI.
- **Вход на сервер:** Sign In With Solana. Сервер выдаёт payload (`GET /v1/auth/siws/challenge`), приложение вызывает `signIn(payload)`, сервер проверяет (§5.9.1) и выдаёт JWT (15 мин) + refresh-токен (30 дней, ротация). Без входа доступны X-Ray и песочница (по анонимному `installToken`).
- **Транзакции:** только `signAndSendTransactions` (батч до `max_transactions_per_request` из `get_capabilities`, иначе по одной). Транзакции собирает сервер (`/prepare`-эндпоинты) и возвращает base64 v0-сообщения; приложение показывает человеческое описание до вызова кошелька.
- После отправки: подтверждение через `POST /v1/tx/confirm {signature, purpose, refId}` (сервер ждёт `confirmed` и обновляет состояние).

### 4.8. Защищённая сделка (Guarded Trade)

Экран поверх X-Ray: сумма (пресеты/ввод в USD или SOL), переключатель `Arm Escape Hatch right away` (виден только для PumpSwap/DAMM v2), сводка проверки цены.

1. `POST /v1/trade/quote` → котировка, проверка цены (§5.7), вердикт, неподписанные транзакции `[buyTx]` или `[buyTx, armTx]`.
2. Отображение: ожидаемое получение, отклонение от цены CoinGecko в % и в $, price impact, итог проверки `OK / WARN / BLOCK`.
3. `BLOCK` — кнопка неактивна, объяснение потерь в долларах; `WARN` — красное предупреждение и подтверждение удержанием.
4. Подпись: один вызов `signAndSendTransactions([buyTx, armTx])`. `armTx` не зависит от результата покупки (делегирование не требует баланса; ATA создаётся идемпотентно; `protected_amount` = `outAmount` котировки), поэтому обе транзакции независимы и могут уйти одним батчем.
5. Devnet: покупка — прямой своп в учебном пуле DAMM v2 (Jupiter не работает в devnet).

### 4.9. Escape Hatch — UI

- **Взвод** (`ArmGuard`): порог Ступени A (по умолчанию от волатильности, §6.4, слайдер 15–60% ниже текущей цены), включение Ступени B, чувствительность (`Quiet` / `Normal` / `Combat`), объём защиты (текущий баланс / баланс + будущие докупки). Пояснение модели доверия: «SCRY может только продать этот токен в SOL/USDC на ваш же кошелёк. Вывести средства на другой адрес технически невозможно».
- **Статусы в «Щитах»:** зелёный — `Armed`; жёлтый — `Needs re-sign` (делегат перезаписан другим приложением или баланс вырос сверх защищённого); серый — `Call-only` (пул не поддерживается); синий — `Executed`; `Cancelled`.
- **Отмена:** одна подпись (`cancel` — отзыв делегата и закрытие Guard, рента возвращается).
- **«Выйти из всех защищённых»:** сервер готовит транзакции продажи по каждой позиции (Jupiter mainnet / прямой своп devnet), один батч на подпись.

### 4.10. Red Phone (нативная часть)

**Канал уведомлений `scry_red_phone`:** `IMPORTANCE_HIGH`, `setBypassDnd(true)` (работает только при выданном доступе к DND), звук — рингтон с `AudioAttributes.USAGE_NOTIFICATION_RINGTONE`, вибропаттерн звонка, `lockscreenVisibility = PUBLIC`.

**Приём тревоги** (`ScryMessagingService.onMessageReceived`, `type=alarm`):
1. Строит `NotificationCompat.CallStyle.forIncomingCall(person, declineIntent, answerIntent)` с `setFullScreenIntent(IncomingAlarmActivity)`, `FLAG_INSISTENT` (звук повторяется до реакции), `setTimeoutAfter(45_000)`.
2. Если `NotificationManager.canUseFullScreenIntent()` = false — обычное heads-up уведомление того же канала + флаг в приложении «Full-screen alerts disabled» с кнопкой исправить.
3. `IncomingAlarmActivity`: имя и логотип токена, главная причина, статус (`Auto-exit executed in 1.4 s · saved $16` или `Manual exit needed`), бейдж CoinGecko и плашка «Computed by SCRY».
4. «Ответить» → Android `TextToSpeech` зачитывает `tts` из payload (язык по локали, `AudioAttributes` = `USAGE_VOICE_COMMUNICATION`; при подключённой гарнитуре — вывод на неё через `AudioManager.setCommunicationDevice`). Нет движка TTS — показывается текст.
5. Кнопки сценария Б: `Exit 100%`, `Exit 50%`, `Dismiss`. Выход требует разблокировки (`KeyguardManager.requestDismissKeyguard`), затем `scry://exit?incident=...&pct=...` → подпись в кошельке.
6. Без ответа 45 с → уведомление «Missed SCRY call», сервер помечает звонок пропущенным (нет `ack`) → запись в голосовую почту. Для ручного режима при сохраняющемся уровне 3 — повторный звонок через 2 минуты, максимум 2 повтора.
7. Ответ/отбой → `POST /v1/incidents/{id}/ack {action}` (нативный HTTP).

**Онбординг-проверка:** кнопка «Test call» (`ScryNative.alarm.test`) — локальная тревога с теми же компонентами, чтобы пользователь и судья проверили звонок на заблокированном экране.

**Фаза 2 (Эшелон 3):** self-managed звонок через Jetpack Core-Telecom (`MANAGE_OWN_CALLS`) за фичефлагом — если на тестовых устройствах он надёжнее пробивает DND.

### 4.11. Виджет, карточка для шаринга, квитанции

- **Виджет:** число активных Guard, статус связи с мониторингом (время последнего heartbeat), последнее критическое событие. Обновление — FCM `type=widget` (сервер ограничивает частоту: не чаще 1 раза в 15 мин, кроме уровня 3) + `updatePeriodMillis` 30 мин.
- **Карточка для шаринга:** `react-native-view-shot` рендерит PNG 1080×1350: вердикт, 3 главных факта, время проверки, ссылка на квитанцию, «Powered by CoinGecko API» с логотипом, «Verdict computed by SCRY». Отправка через системный share sheet (`ACTION_SEND` image + текст со ссылкой).

### 4.12. Онбординг и разрешения

| Шаг | Содержимое | Можно пропустить |
|---|---|---|
| 1. Ценность без разрешений | Поле «вставьте адрес/тикер», кнопки `Open sandbox` и `Judge mode (60 s)`. | — |
| 2. Кошелёк | Seeker Connect / MWA, SIWS, проверка SGT, загрузка позиций. | Да |
| 3. Суперсилы Android | Последовательные карточки с объяснением приватности и кнопкой: уведомления → полноэкранные тревоги → доступ к DND → исключение из оптимизации батареи → ассистент → поверх окон (пузырь) → плитка. Кнопка `Test call`. | Каждое отдельно |

Экран статуса разрешений доступен в настройках; невыданное критичное разрешение (уведомления, полноэкранные тревоги) — баннер на вкладке «Щиты» при наличии активных Guard.

### 4.13. Атрибуция и маркировка (общий компонент)

- `<CoinGeckoAttribution variant="inline|badge|footer" />`: логотип CoinGecko из Brand Kit + текст «Powered by CoinGecko API» со ссылкой `https://www.coingecko.com/en/api?utm_source=scry&utm_medium=referral`. Обязателен на каждой поверхности с рыночными данными: X-Ray, Discover, Shields, incident, виджет, карточка для шаринга, `IncomingAlarmActivity`, публичная страница квитанции. В тексте push-уведомлений — суффикс «Data: CoinGecko».
- `<ComputedBySCRY />`: плашка «Computed by SCRY, not a CoinGecko field» рядом с вердиктом, скором, «коэффициентом выхода», «спасено $X», метками Crowd Radar.
- Lint-правило проекта (простой ESLint-селектор): экран, импортирующий хуки рыночных данных, обязан рендерить `CoinGeckoAttribution` — проверяется ревью-чеклистом и e2e-скриншотами.

### 4.14. Хранилище на устройстве

- `expo-secure-store`: JWT, refresh-токен, installToken.
- Кеш react-query (персистентный, `AsyncStorage` из шаблона): последние X-Ray, позиции.
- Локально не храним скриншоты, буфер, текст переписки.

### 4.15. Эшелон 3: Blinks и Solana Pay

Распознавание `solana-action:`/`https://dial.to/...` и `solana:` (Solana Pay) в шаринге и выделении. Сервер получает Action (`GET` по ссылке Action, `POST` с публичным ключом пользователя → транзакция), симулирует её (`simulateTransaction` с `accounts` для изменения балансов пользователя), раскладывает изменения балансов и сравнивает стоимость по ценам CoinGecko: «спишется X, придёт Y, наценка к рынку Z%, токен-двойник: да/нет». Подписание — только после показа чека.

---

## 5. Бэкенд

### 5.1. Процессы

| Процесс | Ответственность |
|---|---|
| `api` | HTTP/WS API клиента, проксирование CoinGecko и RPC, сборка транзакций, X-Ray, аутентификация. Горизонтально масштабируется. |
| `worker` (один экземпляр, leader-lock в Redis) | `stream-hub` (WebSocket CoinGecko и Solana RPC), `detector`, `keeper`, `notifier` (FCM), `drill`, периодические задачи (подтверждение флагов, обновление индекса токенов, discover). |

Связь между процессами — Redis pub/sub (живые потоки для клиентов) и таблицы Postgres (guards, incidents, executions — источник истины, идемпотентность через уникальные ключи).

### 5.2. HTTP API (v1)

Все ответы валидируются zod-схемами из `packages/shared`. Ошибки — `{ error: { code, message } }`.

| Метод и путь | Auth | Назначение |
|---|---|---|
| `POST /v1/auth/install` | — | Анонимный `installToken` (rate limit по IP). |
| `GET /v1/auth/siws/challenge` | install | SIWS payload (nonce в Redis, TTL 5 мин). |
| `POST /v1/auth/siws/verify` | install | JWT + refresh, список SGT-минтов. |
| `POST /v1/auth/refresh` | refresh | Ротация. |
| `POST /v1/resolve` | install | Сущности → классификация и кандидаты (§5.4). |
| `POST /v1/resolve/quick` | install | До 20 сущностей → цвет вердикта (из кеша или быстрый вердикт), для чипов ассистента. |
| `GET /v1/xray/token/{mint}` | install | Быстрый вердикт. |
| `GET /v1/xray/token/{mint}/deep` | install | Полный вердикт (лимит для бесплатного тарифа, §9.5). |
| `GET /v1/xray/ticker/{symbol}` | install | Граф «Оригинал и клоны». |
| `GET /v1/xray/wallet/{address}?token=&postTs=` | install | Shiller X-Ray + Post-Time Alignment. |
| `GET /v1/xray/rwa/{query}` | install | RWA: эмитенты, токены на Solana, премия. |
| `WS /v1/live?pool=&token=` | install | Сделки, статистика пула, цена. |
| `WS /v1/live/pins` | JWT | Статусы закреплённых токенов для пузыря. |
| `POST /v1/trade/quote` | JWT | Котировка + проверка цены + неподписанные транзакции. |
| `POST /v1/exit/prepare` | JWT | Ручной выход (доля %) из позиции/инцидента. |
| `POST /v1/guards/prepare` | JWT | Неподписанная транзакция `arm`. |
| `POST /v1/guards/{id}/update/prepare` | JWT | Изменение параметров/объёма. |
| `POST /v1/guards/{id}/cancel/prepare` | JWT | Отмена. |
| `GET /v1/guards` | JWT | Список Guard со статусами. |
| `POST /v1/tx/confirm` | JWT | Подтверждение отправленной транзакции и обновление состояния. |
| `POST /v1/devices` | JWT/install | FCM-токен, локаль, настройки тревог. |
| `GET /v1/incidents`, `GET /v1/incidents/{id}` | JWT | Голосовая почта, хронология, график. |
| `POST /v1/incidents/{id}/ack` | JWT | Ответ/отбой/выход. |
| `GET /v1/discover?filter=` | install | Ленты (§5.10). |
| `POST /v1/radar/votes` | JWT + SGT | Голос. |
| `GET /v1/radar/token/{mint}` | install | Сводка радара. |
| `POST /v1/receipts` | JWT | Создать квитанцию + неподписанная memo-транзакция. |
| `GET /r/{hash}` | — | Публичная HTML-страница квитанции. |
| `GET /v1/skr/status` | JWT | Баланс, стейк (если декодируется), тариф. |
| `POST /v1/skr/tip/prepare`, `POST /v1/skr/purchase/prepare` | JWT | Транзакции чаевых и оплаты. |
| `POST /v1/drill/setup`, `POST /v1/drill/{id}/start`, `GET /v1/drill/{id}` | JWT | Режим судьи. |
| `POST /v1/rpc/{cluster}` | install | JSON-RPC прокси, allowlist методов: `getLatestBlockhash`, `getAccountInfo`, `getMultipleAccounts`, `getBalance`, `getTokenAccountsByOwner`, `getSignatureStatuses`, `simulateTransaction`. |
| `DELETE /v1/me` | JWT | Удаление аккаунта и данных (требование dApp Store). |
| `GET /health`, `GET /metrics` | internal | — |

### 5.3. Клиент CoinGecko

**Общие правила.** Base URL `https://pro-api.coingecko.com/api/v3`, заголовок `x-cg-pro-api-key`, ключ только в `.env` сервера (`COINGECKO_API_KEY`), в репозитории — `.env.example`. Все вызовы через одну обёртку: кеш Redis, single-flight (одинаковые параллельные запросы объединяются), ретраи 429/5xx с экспоненциальной задержкой и джиттером (макс. 3), таймаут 4 с, учёт кредитов.

**Эндпоинты и TTL кеша:**

| Данные | Эндпоинт | TTL | Используемые поля |
|---|---|---|---|
| Безопасность и холдеры | `/onchain/networks/solana/tokens/{a}/info` | 5 мин | `mint_authority`, `freeze_authority`, `gt_score`, `gt_score_details`, `gt_verified`, `is_honeypot`, `developer_address`, `developer_holding_percentage`, `holders.count`, `holders.distribution_percentage.*`, `launchpad_details.*`, `coingecko_coin_id`, `image_url`, соцссылки |
| Рынок + топ-пул | `/onchain/networks/solana/tokens/{a}?include=top_pools` | 30 с | `price_usd`, `fdv_usd`, `market_cap_usd`, `total_supply`, `total_reserve_in_usd`, `volume_usd.h24`, `launchpad_details`; пул: `reserve_in_usd`, `pool_created_at`, `transactions.*`, `relationships.dex` |
| Пакет токенов | `/onchain/networks/solana/tokens/multi/{a,b,…}` (≤ 30) | 60 с | то же |
| Цены | `/onchain/simple/networks/solana/token_price/{…}` (≤ 100) + `include_24hr_price_change`, `include_total_reserve_in_usd` | 10 с | `token_prices`, `h24_price_change_percentage`, `total_reserve_in_usd` |
| Пул | `/onchain/networks/solana/pools/{p}?include=base_token,quote_token,dex&include_volume_breakdown=true` | 30 с | `reserve_in_usd`, `locked_liquidity_percentage`, `pool_created_at`, `transactions.*`, `buy_volume_usd`, `sell_volume_usd` |
| Поиск пулов | `/onchain/search/pools?query=&network=solana&include=base_token,quote_token,dex&page=` | 5 мин | base token `address`, `symbol`, `coingecko_coin_id` |
| Megafilter | `/onchain/pools/megafilter` | 5 мин | для Discover |
| Тренды/новые пулы | `/onchain/networks/solana/trending_pools`, `/new_pools` | 2 мин | Discover, индекс токенов |
| Сделки токена | `/onchain/networks/solana/tokens/{a}/trades` (300 за 24 ч) | 10 с | `tx_from_address`, `kind`, `volume_in_usd`, `block_timestamp`, `tx_hash`, суммы, `pool_address`, `pool_dex` |
| Сделки за период | `/pools/{p}/trades/range?from=&to=` (≤ 30 дней, курсор) | 1 ч для завершённых окон | ранние сделки (бандлы), Post-Time Alignment, drill packs |
| События ликвидности | `/onchain/networks/solana/pools/{p}/liquidity_events?kind=&per_page=50` | 15 с | `kind`, `tx_from_address`, `base_token_amount`, `quote_token_amount`, `volume_in_usd`, `block_timestamp`, `tx_hash` |
| Свечи | `/pools/{p}/ohlcv/{second|minute|hour}?aggregate=&before_timestamp=&limit=` | 5 с (second), 60 с (minute) | `ohlcv_list` |
| Топ-холдеры | `/tokens/{a}/top_holders?holders=40&include_pnl_details=true` | 2 мин | `address`, `label`, `percentage`, `average_buy_price_usd`, `realized_pnl_usd`, `unrealized_pnl_usd`, `total_sell_count` |
| История холдеров | `/tokens/{a}/holders_chart?days=7` | 30 мин | `token_holders_list` |
| Топ-трейдеры | `/tokens/{a}/top_traders?traders=50&sort=realized_pnl_usd_desc&include_address_label=true` | 5 мин | `total_buy_token_amount`, `total_sell_token_amount`, `average_buy_price_usd`, `realized_pnl_usd`, `unrealized_pnl_usd`, `token_balance` |
| Кошелёк | `/onchain/wallets/{w}/balances?networks=solana`, `/pnl?networks=solana`, `/onchain/networks/solana/wallets/{w}/trades?from=&to=&token=`, `/transfers?direction=in&token=&from=&to=` | 1–2 мин | см. §5.6 |
| RWA | `/rwas/list`, `/rwas/markets?symbols=`, `/rwas/{id}?tokens=true&tokenized_market_data=true`, `/rwas/{id}/tickers`, `/rwas/{id}/market_chart`, `/rwas/issuers/{id}` | 10 мин | `tokens[].platforms.solana` `[ПРОВЕРИТЬ ключ платформы]`, `issuer_details`, `tokenized_market_data.current_price` |
| Новости/инсайты | `/news?coin_id=`, `/insights?coin_id=` | 10 мин | `title`, `url`, `source_name`, `posted_at`, `description` |
| Монета | `/coins/{id}?market_data=true&tickers=false` | 5 мин | для листинговых монет |
| DEX | `/onchain/networks/solana/dexes` | 24 ч | маппинг ID PumpSwap / DAMM v2 / pump.fun / LaunchLab по имени; переопределение через env `CG_DEX_IDS` `[ПРОВЕРИТЬ реальные ID]` |
| Трежери | `/companies/public_treasury/{coin_id}` | 1 ч | Эшелон 3 |

**WebSocket** (`wss://stream.coingecko.com/v1`, ActionCable-протокол: `subscribe` → `message` с `set_pools`/`set_tokens`/`unset_*`; heartbeat 10 с, переподключение с экспоненциальной задержкой):

| Канал | Применение |
|---|---|
| `OnchainTrade` (G2) | Живая лента в открытой карточке, подсветка инсайдеров по `txf`. |
| `OnchainPoolStats` (G5) | Баланс покупателей/продавцов в карточке (`by`/`sl`, `bvo`/`svo` по окнам). |
| `OnchainOHLCV` (G3, `1s`) | Секундный график в карточке и инциденте. |
| `OnchainSimpleTokenPrice` (G1) | Цены закреплённых в пузыре токенов. |
| `OnchainNewToken` (G4, `launchpad_graduated`, `dex_new`) | Индекс адресов и лента «Свежие выпускники». |

Лимиты: 10 сокетов, 100 подписок на канал на сокет. `stream-hub` раскладывает подписки по сокетам, считает подписчиков (ref-count) и снимает подписку, когда клиентов не осталось.

**Credit governor.** Учёт: REST = 1 кредит, сообщение WS = 0.1. Бюджет `CG_DAILY_CREDIT_BUDGET` (по умолчанию 15 000/сутки для Analyst: 500k/мес). Приоритеты: P0 — атрибуция инцидентов по Guard; P1 — X-Ray пользователя; P2 — живые потоки в карточке; P3 — Discover и фоновые задачи. При опережении графика расхода отключается P3, затем P2 переводится с WS на опрос `pools/{p}` раз в 15 с. Сообщения G2 с одного пула считаются отдельно: если пул шлёт > 2 сообщений/с, лента в карточке переходит на G5 + выборку сделок. Метрики: `cg_credits_total{priority}`, `cg_ws_messages_total{channel}`.

**Ориентировочный суточный расход (Analyst):** X-Ray 300 уникальных проверок × ~10 вызовов × 50% промахов кеша ≈ 1 500; Discover ≈ 3 000; обновление insider set для 50 Guard (3 вызова раз в 30 мин) ≈ 7 200; атрибуция инцидентов ≈ 500; живые карточки ≈ 2 000. Итого ≈ 14 000. Рост выше — переход на тариф выше (вне хакатона).

### 5.4. Resolver сущностей

#### 5.4.1. Классификация полного адреса

`getMultipleAccounts` (батч до 100):
- владелец Token / Token-2022 и размер данных минта → **токен** (для Token-2022 дополнительно парсятся расширения, §5.5 R17);
- владелец System Program или аккаунт не существует, но на адресе есть история (`wallets/{w}/balances` не пуст) → **кошелёк**;
- владелец программы AMM (PumpSwap, DAMM v2, Raydium, Orca, Meteora DLMM, pump.fun) → **пул** → извлечь base token;
- иначе → `unknown` с подсказкой.

#### 5.4.2. Тикер → граф «Оригинал и клоны»

1. Сначала `rwas/list` (кеш): совпадение символа с RWA → группа RWA (§5.8) показывается первой или рядом.
2. `onchain/search/pools?query={symbol}&network=solana` страницы 1–5 (до 100 пулов); отбор base-токенов с точным (регистронезависимым) совпадением символа.
3. `tokens/multi` для кандидатов → цена, ликвидность, возраст, `coingecko_coin_id`.
4. Каноничность: `score = 40·[coingecko_coin_id есть] + 20·[gt_verified] + 15·norm(log(reserve_usd)) + 15·norm(age) + 10·norm(log(holders))`. Максимум — `Original`, остальные — `Clone`; если разница первых двух < 10 баллов — статус «Неоднозначно, проверьте адрес».
5. Ответ: `{ count, canonical, clones[] (сорт. по ликвидности), note: "found in CoinGecko pool index" }`.

#### 5.4.3. Обрезанный адрес

1. Индекс адресов `token_index` (Postgres): все mint, встреченные сервером (X-Ray, search, trending/new pools, G4), с колонками `prefix8`, `suffix8` и B-tree индексами. Пополняется фоновой задачей каждые 2 мин (`new_pools`, `trending_pools`) и из G4.
2. Поиск: `WHERE prefix8 LIKE '{prefix}%' AND suffix8 LIKE '%{suffix}'`.
3. Если рядом был тикер — дополнительно `search/pools` по тикеру и фильтр кандидатов по префиксу/суффиксу.
4. Уверенность: единственный кандидат + совпадение тикера → `high`; единственный без тикера → `medium`; несколько → список с ликвидностью для выбора.

#### 5.4.4. Ссылки

Парсеры путей: GeckoTerminal/DexScreener/Birdeye (pool или token), Solscan/Explorer (account/token/tx — для tx показывается «это транзакция», извлекаются вовлечённые минты), pump.fun (mint), Jupiter (`inputMint/outputMint`).

### 5.5. X-Ray агрегатор и Verdict engine

#### 5.5.1. Быстрый путь (≤ 2 с, параллельно)

`tokens/{a}/info`, `tokens/{a}?include=top_pools`, `simple/token_price`, `pools/{top}/liquidity_events` (только PumpSwap/DAMM v2), `tokens/{a}/trades`, радар из БД, RPC `getAccountInfo` минта (расширения Token-2022).

#### 5.5.2. Глубокий путь (2–4 с)

`top_holders` (+PnL), `top_traders`, `holders_chart?days=7`, `wallets/{developer}/pnl` (серийный запускатор), `pools/{top}/trades/range` для первых 10 минут жизни пула (бандлы/снайперы), `search/pools` по символу (клоны), `news`/`insights` при наличии `coingecko_coin_id`.

#### 5.5.3. Правила

Скор стартует со 100, правила вычитают штрафы; позитивные правила только поясняют. Уровень: `DANGER` при любом критическом правиле или скоре < 40; `CAUTION` при скоре < 70 или любом warn; иначе `CLEAN`. Для токенов из RWA-allowlist (§5.8) правила R01, R02, R17 не применяются — вместо них info-факт «Права эмитента — штатный механизм токенизированных акций».

| ID | Условие | Тяжесть / штраф | Источник |
|---|---|---|---|
| R01 | `mint_authority` активен | warn −25 | token info |
| R02 | `freeze_authority` активен | critical | token info |
| R03 | `is_honeypot = true` | critical | token info |
| R04 | top-10 ≥ 50% (без адресов пулов по `label` топ-холдеров) | warn −20; 30–50% −10 | token info, top_holders |
| R05 | `developer_holding_percentage` > 10% | warn −15; > 5% −7 | token info |
| R06 | Создатель продал > 20% своей позиции за 30 мин | critical | token trades (`tx_from_address = developer_address`) |
| R07 | Вывод ликвидности ≥ 20% резерва за 60 мин | critical; ≥ 10% warn −15 | liquidity_events |
| R08 | DAMM v2: `locked_liquidity_percentage` < 50% | warn −10 | pool |
| R09 | Возраст пула < 1 ч / < 24 ч | −10 / −5 | pool |
| R10 | Ликвидность < $10k / < $50k | −15 / −5 | pool |
| R11 | Токен — клон (не канонический по §5.4.2) | critical | search/pools, multi |
| R12 | ≥ 3 из 5 топ-трейдеров по прибыли продали ≥ 80% купленного | warn −20 | top_traders (`total_sell_token_amount / total_buy_token_amount`) |
| R13 | Цена 24 ч > +30%, а число холдеров за 24 ч падает | warn −15 | holders_chart, token data |
| R14 | m5: продавцов/покупателей ≥ 2.5 и чистый отток | warn −10 | pool `transactions.m5`, volume breakdown |
| R15 | `gt_score` < 50 | warn −10 | token info |
| R16 | Серийный запускатор: у создателя ≥ 3 токенов, где `total_sell_count > 0` и `total_buy_count = 0` | warn −20 | wallet pnl создателя |
| R17 | Token-2022: permanent delegate, transfer hook, transfer fee > 0, pausable, non-transferable | critical (кроме RWA) | RPC |
| R18 | Бандл: кошельки, купившие в первые 2 слота, получили ≥ 20% предложения | warn −15 | trades/range от `pool_created_at` |
| R19 | Crowd Radar: ≥ 10 голосов SGT, ≥ 70% «опасно» | warn −10 | БД |
| R20 | Листинг CoinGecko + `gt_verified` | positive | token info |
| R21 | Bonding curve не завершён (`launchpad_details.completed = false`) | info + статус `Launchpad` | token info |

Стартовые пороги взяты из публичных методик (SolanaTracker risk, SolRugDetector, Solidus Labs) и калибруются на drill packs (§8.3). Все пороги — в `apps/server/src/xray/rules.config.ts`, не в коде правил.

#### 5.5.4. Фраза-диагноз

Шаблоны i18n по ключу правила, подставляются акторы и числа. Порядок: сначала critical по времени события (свежие первыми), затем warn по штрафу; в фразу попадают 2–3 факта. Примеры ключей: `headline.insiders_exiting` → «Insiders exiting: creator removed ${usd} of liquidity {ago} ago, {k} of {n} top traders already sold»; `headline.clone` → «Clone: 1 of {count} tokens named {symbol}, pool is {age} old, top-10 hold {top10}%»; `headline.healthy` → «Healthy inflow: no liquidity removed, holders growing, smart money holding».

#### 5.5.5. DTO

```ts
type Verdict = {
  id: string; mint: string; level: 'CLEAN' | 'CAUTION' | 'DANGER'; score: number;
  status: 'ORIGINAL' | 'CLONE' | 'RWA' | 'LAUNCHPAD' | 'GRADUATED' | 'UNKNOWN';
  headline: { key: string; params: Record<string, string | number> };
  facts: Fact[]; partial: boolean; computedBy: 'SCRY'; dataAsOf: string; rulesVersion: string;
};
type Fact = {
  rule: string; severity: 'critical' | 'warn' | 'info' | 'positive'; group: 'creator' | 'liquidity' | 'smart_money' | 'crowd' | 'flow' | 'context' | 'community';
  title: { key: string; params: object }; detail?: { key: string; params: object };
  actors?: { address: string; role: 'creator' | 'top_holder' | 'top_trader' | 'lp' | 'unknown'; label?: string }[];
  sources: { endpoint: string; fetchedAt: string }[];
};
```

Вердикт сохраняется (`xray_verdicts`), `hash = sha256(canonical JSON)` используется в квитанциях.

### 5.6. Shiller X-Ray и Post-Time Alignment

Вход: кошелёк `W`, опционально токен `T` и время поста `postTs`.

1. **Реальная прибыльность:** `wallets/W/pnl?networks=solana` → `total_realized_pnl_usd`, `total_unrealized_pnl_usd`, доля прибыльных токенов (`realized_pnl_usd > 0` среди токенов с продажами), топ-5 по прибыли и по убытку.
2. **«Получил бесплатно»:** по `token_stats` — если `total_sell_token_amount > 1.05 × total_buy_token_amount`, флаг «Sells more than bought — the rest came in for free». Подтверждение за последние 30 дней: `transfers?direction=in&token=T` и `trades?token=T`; входящие переводы, чей `tx_hash` не встречается в сделках, — бесплатные поступления (с отправителем). Ограничение окна 30 дней показывается в UI.
3. **Мусорные активы:** балансы с `value_usd = null` выводятся отдельной группой «Unpriced / look-alike» и не учитываются в стоимости портфеля.
4. **Post-Time Alignment** (если есть `T` и `postTs`): сделки `W` по `T` в окне `[postTs − 24 ч, now]` (≤ 30 дней), OHLCV пула (`minute`, а рядом с моментом поста `second` агрегат 15), события ликвидности. Вывод: время первой покупки относительно поста, доля предложения (`Σ to_token_amount / total_supply`), продажи после поста (число, %), «продаёт сейчас» при продаже за последние 15 мин. Фраза: «Bought 2.1% of supply 6 min before the post · selling into the pump right now».
5. **Время поста:** кандидаты из §4.4 показываются чипами (`12:41 today`, `2h ago`), пользователь подтверждает или двигает ползунок. Без подтверждения выравнивание не строится.

### 5.7. Проверка цены (Guarded Trade)

- Котировка: mainnet — Jupiter Swap API v2 (`/quote` и сборка транзакции на сервере с `x-api-key`); devnet — `cp-amm-sdk` по учебному пулу.
- `expectedOut = amountIn × refPrice(in) / refPrice(out)`, где референс — `simple/token_price` CoinGecko (для SOL — wSOL-адрес).
- `deviationBps = (expectedOut − quotedOut) / expectedOut × 10 000`; `impact` — по цене котировки против спот-цены пула из резервов (`pools/{p}` или RPC).
- Пороги (конфиг): `WARN` при отклонении > 100 bps или impact > 3%, `BLOCK` при > 500 bps или impact > 10% или если сделка > 5% котируемого резерва пула. RWA вне часов работы биржи — `WARN` при премии > 2% к агрегированной цене CoinGecko.
- Если у CoinGecko нет цены токена (новый токен) — только `WARN` «нет референсной цены», без блокировки.
- Вердикт `DANGER` по токену — `WARN` на покупку с явным текстом причины; `BLOCK` по вердикту не делаем (решение за пользователем).

### 5.8. RWA

1. Allowlist RWA-минтов: из `/rwas/{id}?tokens=true` для всех RWA (`rwas/list`) берутся `tokens[].platforms.solana`; обновление раз в сутки, таблица `rwa_mints`. Подделка «под RWA» не проходит: послабления применяются только к минтам из allowlist.
2. Экран RWA по тикеру: все токены актива на Solana (эмитент, ликвидность топ-пула, цена), агрегированная цена токенизированного рынка (`tokenized_market_data.current_price`), премия каждого токена к ней, график `/rwas/{id}/market_chart`.
3. Флаг «Биржа закрыта» по календарю NYSE (статичная таблица праздников в конфиге): «Price on Solana may diverge from last close».
4. Опционально (за фичефлагом): цена базовой акции из внешнего источника с пометкой «External data, not CoinGecko».

### 5.9. Безопасность сервера

#### 5.9.1. SIWS и SGT (по официальному рецепту Solana Mobile)

1. Сервер выдаёт nonce и полный SIWS payload (`chainId: solana:mainnet`, domain, uri, `expirationTime` +5 мин), nonce — Redis с TTL.
2. Клиент присылает только `address`, `nonce`, `signature`, `signedMessage`.
3. Сервер атомарно потребляет nonce (`GETDEL`), выводит публичный ключ из `address`, проверяет подпись `verifySignIn` и соответствие ключа адресу.
4. `getSeekerGenesisTokens(rpc, address)` (`@solana-mobile/skr-genesis-token`) → минты SGT; ошибка RPC → 503.
5. Каждый минт — `INSERT INTO sgt_claims ... ON CONFLICT (sgt_mint) DO UPDATE SET wallet = EXCLUDED.wallet` (минт может переехать на другой кошелёк пользователя; голос привязан к минту, §9.2).

#### 5.9.2. Прочее

- JWT (EdDSA), короткий срок; refresh в Postgres с ротацией и отзывом.
- Rate limit (Redis token bucket): по `installToken` и IP; отдельные квоты на `/deep`, `/xray/wallet`, `/trade/quote`.
- Валидация всех входов zod; адреса — base58 + 32 байта.
- Ключи (`COINGECKO_API_KEY`, `HELIUS_API_KEY`, `JUPITER_API_KEY`, FCM service account, `KEEPER_KEYPAIR`, `RECEIPT_SIGNING_KEY`, `DRILL_AUTHORITY_KEYPAIR`) — только в env/secret store, `.env.example` с пустыми значениями, `gitleaks` в pre-commit и CI.
- Keeper и drill-ключи загружаются только процессом `worker`.
- Логи не содержат JWT, ключей, текстов пользователя; адреса кошельков — только в audit-таблицах.

### 5.10. Discover

| Фильтр | Источник |
|---|---|
| Fresh graduates | G4 `launchpad_graduated` + `megafilter?networks=solana&dexes={pumpswap,meteora-damm-v2}&pool_created_hour_max=24&sort=h1_trending&checks=good_gt_score` |
| LP dumps (1h) | Собственные инциденты детектора + `liquidity_events?kind=remove` для топ-20 трендовых пулов PumpSwap/DAMM v2 (раз в 15 мин, P3) |
| Clean gainers | `megafilter` `sort=h24_price_change_percentage_desc&reserve_in_usd_min=50000&h24_volume_usd_min=100000&checks=good_gt_score` + быстрый вердикт `CLEAN` |
| Tokenized stocks | `megafilter?quote_token_preset=rwa_stock` / `rwas/markets` |
| Seeker radar | Токены с наибольшим числом проверок и голосов SGT за час |

Лента кешируется на сервере для всех пользователей (обновление раз в 5 мин).

### 5.11. Деплой и эксплуатация

- `infra/docker-compose.yml`: `caddy` (TLS, домен), `api` (2 реплики), `worker` (1), `postgres:16` (том + ежедневный `pg_dump` во внешнее хранилище), `redis:7` (AOF).
- Миграции Drizzle применяются при старте `api` (advisory lock).
- CI (GitHub Actions): lint, typecheck, Vitest, `anchor test`, сборка APK (артефакт), `gitleaks`.
- Алерты (Prometheus/uptime): падение `worker` > 30 с, нет heartbeat stream-hub > 15 с, расход кредитов > 120% графика, задержка «событие → FCM» P95 > 10 с, баланс keeper < 0.5 SOL (mainnet) / < 5 SOL (devnet).

---

## 6. On-chain программа `scry_guard` (Escape Hatch)

### 6.1. Выбор механизма

| Вариант | Суть | Почему не основной / основной |
|---|---|---|
| A. Durable nonce + пред-подписанные транзакции | Пользователь подписывает Ступени A и B на одном nonce; исполнится только одна. | Отклонён. SIMD-0723 (Anza) отключает nonce-инструкции, подписанные ранее транзакции перестанут работать (не раньше 5 May 2027). Нужен `signTransactions` (deprecated в MWA 2.0, нет в Fake Wallet). Сумма и priority fee заморожены при подписи; частичная продажа ломает план; упавшая Ступень A сжигает nonce и вместе с ним Ступень B. После взлома Drift (Apr 2026, пред-подписанные nonce-транзакции) кошельки и судьи настороженно относятся к «подпиши сейчас, исполним потом». |
| B. Своя программа + SPL-делегат на PDA | Пользователь один раз делает `arm` (внутри — `approve` на PDA Guard). Keeper вызывает `execute`, программа сама проводит своп и отправляет выручку владельцу. | **Основной.** Продаётся текущий баланс (частичная продажа не ломает план), взаимоисключение ступеней — один аккаунт состояния, keeper формирует свежую транзакцию с актуальной комиссией, работает с `signAndSendTransactions`. Цена — аудит программы. |
| C. Jupiter Trigger (OCO/стоп-лосс) | Ордер с депозитом в хранилище Jupiter. | Отклонён как основа: средства уходят в хранилище (не на кошельке пользователя), триггер только по цене — событие «вывели LP» его не запустит. Может быть предложен как отдельная опция в будущем. |

### 6.2. Аккаунты

```text
Config  PDA ["config"]
  admin: Pubkey                 // Squads multisig на mainnet
  keepers: [Pubkey; 2]          // активный и резервный ключ keeper
  paused: bool                  // блокирует execute, не блокирует cancel
  allowed_quote_mints: [Pubkey; 2]   // wSOL, USDC
  exec_fee_bps: u16             // комиссия с выручки, по умолчанию 0
  treasury: Pubkey
  bump: u8

Guard   PDA ["guard", owner, mint]          // ≈ 220 байт, рента ≈ 0.0024 SOL, возвращается владельцу
  version: u8, bump: u8
  owner: Pubkey
  mint: Pubkey
  token_account: Pubkey         // ATA владельца (Token или Token-2022)
  pool: Pubkey
  dex: u8                       // 1 = PumpSwap, 2 = Meteora DAMM v2
  quote_mint: Pubkey
  base_is_a: bool               // ориентация токенов в пуле DAMM v2
  floor_q64: u128               // Ступень A: минимум quote-атомов за 1 base-атом, Q64.64
  stage_b_enabled: bool
  b_trigger_bps: u16            // падение котируемого резерва, открывающее Ступень B (по умолчанию 3000)
  reference_quote_reserve: u64  // эталон резерва, только растёт
  protected_amount: u64         // сумма делегирования при взводе
  armed_at: i64, updated_at: i64
```

### 6.3. Инструкции

| Инструкция | Подписант | Действие |
|---|---|---|
| `init_config`, `set_config` | admin | Настройка keeper-ключей, паузы, разрешённых quote-минтов, комиссии. |
| `arm(params)` | owner (он же плательщик ренты) | Проверяет: пул принадлежит PumpSwap/DAMM v2 (Program ID зашиты), base-минт пула = `mint`, quote-минт разрешён, у минта нет опасных расширений Token-2022 (permanent delegate, transfer hook, transfer fee > 0, pausable, non-transferable). Снимает `reference_quote_reserve` = баланс котируемого vault пула. Создаёт Guard. CPI `approve_checked(token_account → delegate = Guard, amount = protected_amount)` от имени владельца. |
| `update(params)` | owner | Меняет порог, Ступень B, объём; повторный `approve_checked`. |
| `cancel()` | owner | CPI `revoke`, закрытие Guard, рента владельцу. |
| `refresh_reference()` | keeper | `reference = max(reference, текущий баланс quote vault)`; значение читается из vault внутри инструкции, keeper не может его подделать. Вызывается раз в 10 мин, если резерв вырос > 5%. |
| `execute(stage, min_out_b)` | keeper (плательщик временных аккаунтов) | См. §6.4. |
| `close_stale()` | keeper или owner | Если делегат токен-аккаунта ≠ Guard или баланс = 0 — закрыть Guard, рента владельцу. |

События: `GuardArmed`, `GuardUpdated`, `GuardCancelled`, `GuardExecuted { owner, mint, stage, amount_in, amount_out, fee, slot }`.

### 6.4. `execute`: логика и CPI

1. `config.paused = false`; подписант ∈ `config.keepers`; Guard существует (иначе — уже исполнен или отменён).
2. `token_account.delegate == Guard` и `delegated_amount > 0`; `amount = min(token_account.amount, delegated_amount)`; `amount > 0`.
3. Ступень A: `min_out = (amount × floor_q64) >> 64`.
   Ступень B: `stage_b_enabled` и `quote_vault.amount × 10 000 ≤ reference_quote_reserve × (10 000 − b_trigger_bps)`; `min_out = max(min_out_b, 1)` (keeper передаёт `min_out_b` = ожидаемый выход по текущим резервам × 0.85).
4. `transfer_checked` `amount` из `token_account` во временный input-аккаунт, принадлежащий Guard (ATA PDA, создаётся идемпотентно за счёт keeper), подпись — seeds Guard как делегата.
5. CPI свопа, где «пользователь» — Guard PDA:
   - **PumpSwap** `sell(base_amount_in = amount, min_quote_amount_out = min_out)`; аккаунты пула (`pool`, `global_config`, vault'ы, получатели протокольной комиссии, `coin_creator_vault_*`, `event_authority` и др.) — по актуальному IDL `[ПРОВЕРИТЬ полный список и новые fee-аккаунты]`.
   - **DAMM v2** `swap` (или `swap2`, если SDK собирает его) в режиме ExactIn `(amount_in = amount, minimum_amount_out = min_out)` `[ПРОВЕРИТЬ по IDL]`.
   Выход — во временный quote-аккаунт Guard PDA.
6. `out = temp_quote.amount`, повторная проверка `out ≥ min_out`.
7. Комиссия `out × exec_fee_bps / 10 000` → treasury (если > 0).
8. Если quote = wSOL: `close_account(temp_quote, destination = owner)` — владелец получает нативный SOL. Иначе `transfer_checked` на ATA владельца для quote-минта (создаётся идемпотентно), адрес ATA выводится из `owner` внутри программы.
9. Закрыть временный input-аккаунт (рента keeper'у), эмитировать `GuardExecuted`, закрыть Guard (рента владельцу).

Аккаунты пулов и vault'ы валидируются десериализацией состояния пула (типы из IDL через `declare_program!`), Program ID PumpSwap и DAMM v2 зашиты константами.

### 6.5. Порог Ступени A

По умолчанию `d = clamp(2.5 × σ15, 15%, 50%)`, где `σ15` — стандартное отклонение минутных лог-доходностей за 6 ч (OHLCV `minute`), масштабированное на √15. `floor_price = price_now × (1 − d)`; пользователь двигает слайдер 15–60%. Перевод в `floor_q64`: `price_in_quote × 10^(quote_decimals − base_decimals) × 2^64`. Порог фиксируется при взводе; обновление — через `update` (подпись владельца).

### 6.6. Инварианты безопасности (каждый покрыт тестом)

| ID | Инвариант |
|---|---|
| I1 | Выручка уходит только владельцу: получатель закрытия wSOL = `guard.owner`, ATA для USDC выводится из `guard.owner`. |
| I2 | Перемещается только `guard.mint` и только из `guard.token_account`. |
| I3 | Исполнение одно: Guard закрывается в той же инструкции; повторный вызов падает. |
| I4 | Ступень A никогда не продаёт дешевле `floor`. |
| I5 | Ступень B возможна только при on-chain выполнении условия падения резерва. |
| I6 | Keeper не меняет порог, владельца, объём; это делает только владелец. |
| I7 | Пул и vault'ы проверяются по состоянию пула; подмена аккаунтов отклоняется. |
| I8 | Пауза блокирует `execute`, но не `cancel`. |
| I9 | Опасные расширения Token-2022 отклоняются при `arm`. |
| I10 | Последствия компрометации keeper-ключа ограничены: продажа по цене не ниже порога (A) или только при реальном падении резерва ≥ `b_trigger_bps` (B); деньги всё равно приходят владельцу. Ротация ключа — `set_config` мультисигом. |

### 6.7. Последовательности

```mermaid
sequenceDiagram
  participant U as Пользователь
  participant App as SCRY app
  participant S as SCRY api
  participant W as Кошелёк
  participant P as scry_guard
  participant K as worker (detector+keeper)
  U->>App: Buy + Arm Escape Hatch
  App->>S: POST /v1/trade/quote (guard: true)
  S-->>App: buyTx, armTx, проверка цены
  App->>W: signAndSendTransactions([buyTx, armTx])
  W-->>App: signatures
  App->>S: POST /v1/tx/confirm
  S->>K: watch armed (pool, vaults, insider set)
  Note over K: RPC accountSubscribe на vault'ы пула
  K->>K: S1/S3 → уровень 3
  K->>P: execute(A) (симуляция → отправка)
  alt A не проходит, условие B выполнено
    K->>P: execute(B)
  end
  P-->>U: SOL/USDC на кошелёк владельца
  K->>App: FCM alarm (auto_executed, signature, saved)
```

### 6.8. Наблюдение за Guard вне программы

- `worker` подписан (`accountSubscribe`) на `token_account` каждого Guard: смена делегата → статус `Needs re-sign` + уведомление; рост баланса выше `protected_amount` → предложение расширить защиту; баланс 0 → `close_stale`.
- Keeper формирует транзакцию `execute` заново на каждой попытке: priority fee = `getRecentPrioritizationFees` × 1.5 (с потолком), на mainnet отправка через Helius Sender с чаевыми по требованиям Sender `[ПРОВЕРИТЬ актуальный минимум]`, повтор каждые 400 мс до 20 с; на devnet — обычный `sendTransaction` с `skipPreflight`.
- Баланс keeper'а мониторится; рента временных аккаунтов возвращается в той же транзакции.

### 6.9. Тесты и развёртывание

- `anchor test` на LiteSVM: загружены `.so` PumpSwap и DAMM v2 (дамп с mainnet), аккаунты реальных пулов (дамп), минты Token и Token-2022. Сценарии: оба DEX × wSOL/USDC × Token/Token-2022; все инварианты I1–I10; частичная продажа владельцем до `execute`; перезапись делегата; пауза; повторный `execute`; Ступень B при невыполненном условии; подмена vault'а.
- Devnet: развёртывание сразу; учебный пул DAMM v2 (§8.4) — сквозной тест на реальной сети.
- Mainnet: upgrade authority и `admin` — Squads multisig; перед mainnet — внешний аудит или как минимум независимое ревью + публичный `THREAT_MODEL.md`. До аудита mainnet-взвод ограничен лимитом `protected_amount` в USD (проверка на сервере в `/guards/prepare`).
- Риск UX кошельков: `approve` на делегата часто подсвечивается кошельками как подозрительный. Приложение до подписи показывает экран «Что вы разрешаете»; Program ID регистрируется у провайдеров проверки транзакций (Blowfish и аналоги) `[ПРОВЕРИТЬ процесс]`.

---

## 7. Детектор угроз и эскалация

### 7.1. Что отслеживается

| Объект | Режим | Как появляется |
|---|---|---|
| Guard (PumpSwap/DAMM v2) | `auto` — авто-выход + звонок | Взвод Escape Hatch. |
| Watch | `call_only` — звонок + выход в 1 тап | Любая позиция кошелька или токен из X-Ray (кнопка `Watch`), любой DEX, крупные монеты, стейблкоины, SKR. |
| Pin | Только пузырь и уведомления уровня ≤ 2 | Закрепление в пузыре. |

### 7.2. Пути данных

1. **On-chain быстрый путь (Guard):** `accountSubscribe` на base/quote vault'ы пула (Helius WS) → поток резервов и цены из резервов без затрат кредитов CoinGecko. При оттоке quote ≥ 0.5% резерва в слоте — `getTransaction` по подписям из `logsSubscribe(mentions: pool)` → подписант и тип операции (своп/вывод ликвидности).
2. **Атрибуция CoinGecko (P0):** при аномалии — `pools/{p}/liquidity_events?kind=remove` и `pools/{p}/trades` → кто вывел LP, инсайдер ли продавец, сумма в USD.
3. **Insider set** (раз в 30 мин на токен под наблюдением): `developer_address` (token info) + топ-20 `top_holders` без адресов пулов/бирж по `label` + `top_traders` с `realized_pnl_usd` > $1 000 или крупным `token_balance` + топ-5 провайдеров ликвидности (`liquidity_events?kind=add`, по объёму). Хранится в `insider_sets`.
4. **Пакетный опрос для `call_only`:** `simple/token_price` с `include_total_reserve_in_usd` и `include_24hr_price_change` пачками по 100 токенов раз в 30 с (≈ 2 900 кредитов/сутки на 100 токенов).

### 7.3. Сигналы

| ID | Сигнал | Условие | Уровень |
|---|---|---|---|
| S1 | Вывод ликвидности | Оба резерва пула падают ≥ 10% за ≤ 2 мин без соответствующего свопа; подтверждение `liquidity_events kind=remove`. | ≥ 30%, или удаляющий ∈ insider set и ≥ 15% → L3; ≥ 10% → L2 |
| S2 | Аномалия резерва | Для CP-пула котируемый резерв ∝ √цены. Фактическое падение резерва за 5 мин превышает ожидаемое по цене на > 10 п.п. | L2; > 25 п.п. → L3 |
| S3 | Слив инсайдеров | Продажи insider set за 5 мин ≥ 10% котируемого резерва или ≥ 2% предложения → L2. ≥ 3 разных инсайдера за 5 мин, или создатель продал ≥ 50% своей позиции → L3. | L2/L3 |
| S4 | Давление продавцов | m5: продавцов/покупателей ≥ 3 и объём продаж ≥ 2× покупок. С падением цены −15% за 5 мин → L2. | L1/L2 |
| S5 | Импульс обвала | Цена −30% за 60 с. | L3 |
| S6 | Топ-холдер продаёт | Один из топ-10 продал ≥ 25% своей позиции. | L1 |
| S7 | Депег стейблкоина | Отклонение от $1 > 1% 5 мин → L2; > 3% → L3. | L2/L3 |
| S8 | Крупные активы и SKR | −10% за 1 ч → L1, −15% → L2, −25% → L3; новый `insight` по `coin_id` → L1. Для застейканного SKR в тексте тревоги — напоминание о 48-часовой разблокировке. | L1–L3 |

Дедупликация: одна активная тревога на пару (объект, сигнал) в течение 10 минут; повышение уровня внутри инцидента добавляет событие в хронологию. Пороги — в `detector.config.ts`, калибровка — §8.3.

### 7.4. Эскалация по чувствительности

| Уровень | Quiet | Normal | Combat |
|---|---|---|---|
| L1 | Только пузырь/лента | Тихое уведомление + пульсация пузыря | Заметное уведомление |
| L2 | Тихое уведомление | Heads-up поверх экрана с кнопкой выхода | Звонок; для Guard — авто-выход Ступенью A |
| L3 | Звонок + авто-выход | Звонок + авто-выход | Звонок + авто-выход |

Авто-выход возможен только при активном Guard. Решение «Combat исполняет на L2» требует подтверждения (§16).

### 7.5. Политика keeper

1. Инцидент с правом на авто-выход → симуляция `execute(A)`.
2. Симуляция успешна → отправка, ожидание `confirmed`.
3. Неуспешна (цена ниже порога) и Ступень B включена → симуляция `execute(B)`; успешна → отправка.
4. Ни одна ступень не проходит → звонок в ручном режиме (сценарий Б) с кнопками выхода.
5. Результат → запись `executions`, событие в хронологии, FCM `alarm` с `mode=auto_executed`, подписью и оценкой спасённого.

### 7.6. Инцидент, голосовая почта, «спасено»

- Хронология (`incident_events`): каждый сигнал, атрибуция, транзакция, статус звонка, ответ пользователя.
- Секундный график: OHLCV пула (`second`, агрегат 15) от −5 до +60 мин относительно инцидента, дозагрузка по мере времени.
- **Оценка «спасено» (вычисление SCRY):** `saved = выручка_выхода_USD − стоимость_того_же_количества_токенов_по_текущей_цене`; пересчитывается через 5 мин, 1 ч и 24 ч; в звонке — значение на момент звонка с пометкой «estimate».
- Пропущенный звонок → запись в «Голосовой почте» с тем же содержимым и графиком «что было после тревоги».

### 7.7. Бюджет задержки (mainnet)

| Шаг | Цель |
|---|---|
| Изменение vault on-chain → уведомление Helius WS | ≤ 1 с |
| Детектор → решение | ≤ 100 мс |
| Симуляция и отправка `execute` | ≤ 300 мс |
| Попадание в блок | 1–3 слота |
| FCM-отправка → звонок на устройстве | ≤ 3 с |
| **Итог: событие → транзакция отправлена (P50)** | **≤ 1.5 с** |
| **Итог: событие → телефон звонит (P50)** | **≤ 5 с** |

Метрики: `detector_event_to_decision_ms`, `keeper_decision_to_confirm_ms`, `alarm_send_to_ack_ms`.

---

## 8. Режим судьи и Rug Drill

### 8.1. Песочница-чат

Экран внутри приложения, стилизованный под мессенджер (собственный дизайн, не копия Telegram). Четыре поста, адреса и тикеры — из `apps/mobile/src/features/sandbox/sandbox.config.json` (выбираются командой перед релизом, проверяются скриптом `pnpm sandbox:check` на актуальность через CoinGecko):

1. Обрезанный адрес популярного токена + его тикер (демонстрация клонов и разрешения обрезанного адреса).
2. Адрес активного кошелька трейдера (Shiller X-Ray, Post-Time Alignment по времени поста).
3. Картинка-скриншот (собственный ассет, отрисованный из шаблона) с адресом и тикером — шаринг в SCRY и OCR.
4. Упоминание `$NVDA` — RWA-логика.

Текст постов выделяемый, поэтому работают настоящие системные входы: пункт «Scan with SCRY» в меню выделения, жест ассистента поверх экрана, системный share sheet для картинки. Все X-Ray — на живых данных CoinGecko.

### 8.2. Учебная тревога

```mermaid
sequenceDiagram
  participant J as Судья
  participant App as SCRY app (Devnet)
  participant S as SCRY api/worker
  participant W as Fake Wallet / Seed Vault
  participant D as Devnet: DAMM v2 + scry_guard
  J->>App: Judge mode → Connect (solana:devnet) → SIWS
  App->>S: POST /v1/drill/setup
  S->>D: DRILL-xxxx mint, пул DAMM v2 (незаблокированная LP), 0.05 SOL на кошелёк судьи
  S-->>App: drillId, pool, pack (реальный инцидент CoinGecko)
  J->>App: Buy DRILL + Arm Escape Hatch
  App->>W: signAndSendTransactions([buyTx, armTx])
  J->>App: Start drill (можно заблокировать экран)
  App->>S: POST /v1/drill/{id}/start
  S->>App: повтор таймлайна инцидента ×20 (OHLCV, сделки, события LP с CoinGecko)
  S->>D: T+12 с: drill authority выводит долю LP, как в реальном инциденте
  D-->>S: изменение vault (accountSubscribe) → детектор S1 → L3
  S->>D: keeper: execute(A или B)
  S->>App: FCM alarm (auto_executed, подпись devnet)
  App-->>J: входящий звонок поверх блокировки, TTS, ссылка в Solana Explorer (devnet)
```

- В интерфейсе постоянная плашка: «Drill: replay of a real CoinGecko-recorded incident from {date}. Execution: real devnet transaction on a SCRY training pool».
- Итог: подтверждённая devnet-транзакция в Solana Explorer + «In the real incident, exiting at our trigger would have saved ${x} per $100» — расчёт по ценам из drill pack (цена в момент срабатывания детектора против цены через 5 мин), помечено как вычисление SCRY.
- Детектор в учебной тревоге — тот же код, что в mainnet (on-chain быстрый путь). CoinGecko devnet не индексирует, поэтому атрибуция LP в devnet — по транзакции drill authority; рыночная часть сюжета — из drill pack.
- Лимиты: 1 учебная тревога на кошелёк в 10 мин, 5 в сутки; резерв devnet SOL у сервера ≥ 50 SOL (пополняется вручную, т.к. faucet ограничен).

### 8.3. Drill packs и калибровка

- `tools/drill-capture`:
  - `find` — поиск кандидатов: для трендовых и недавних пулов PumpSwap/DAMM v2 (с May 2026) читает `liquidity_events?kind=remove` и OHLCV, отбирает пулы с выводом ≥ 30% резерва или падением цены ≥ 80% за 10 мин.
  - `capture --pool <addr> --from <ts> --to <ts>` — сохраняет сырые ответы CoinGecko: `ohlcv/second` (агрегат 1), `trades/range`, `liquidity_events` (страницы до начала окна), `tokens/{a}/info`, `top_holders`, `top_traders` (на момент записи), `pools/{p}`. Пишет `drill-packs/<slug>/manifest.json` (эндпоинты, параметры, `captured_at`, sha256 каждого файла).
  - `replay <slug>` — прогон детектора по событиям пакета, отчёт: момент срабатывания каждого сигнала, опережение до минимума цены.
- Кандидат №1: Iceberg ($ICE), PumpSwap, 2026-12-05, mint `Fktdf3tGLDdbPms4NYUq2mqB4vmXGfvcDwsAXdBrV5NT`, деплойер `EaNhi1m1m23gndk2m7fpnp2YqDw6Rahww3KAiqC6H8bs` (единственный вторичный источник — `[ПРОВЕРИТЬ]` по данным CoinGecko и on-chain до записи). Остальные кандидаты — из `find` (нужен хотя бы один пул DAMM v2 с выводом LP).
- Правило честности: в пакетах только сырые ответы CoinGecko; никаких ручных правок; в UI дата инцидента и ссылка на manifest в репозитории.
- **Калибровка (Эшелон 2):** `docs/CALIBRATION.md` — прогон детектора по ≥ 10 инцидентам и ≥ 20 контрольным токенам без рага; таблица precision/recall и медианного опережения; пороги §7.3 подбираются по ней. Ориентиры из литературы: SolRugDetector (117 подтверждённых рагов, порог падения холдеров 0.73 за 24 ч), SolRPDS.

### 8.4. Devnet-инфраструктура

- `DRILL_AUTHORITY_KEYPAIR` (только `worker`): создаёт минт `DRILL-<short>` на каждую учебную тревогу, пул DAMM v2 (`isLockLiquidity = false`, стартовая ликвидность 5 devnet SOL + токены), выводит ликвидность по сценарию.
- Покупка судьёй — прямой своп DAMM v2 (`cp-amm-sdk`), собирается сервером.
- Капельница: 0.05 devnet SOL на кошелёк судьи при `drill/setup` (одна на кошелёк в сутки). Спонсирование через co-sign fee payer не используется: поведение кошельков с чужим fee payer не подтверждено, а капельница работает с любым кошельком.
- Учебные пулы закрываются через 24 ч задачей очистки.

---

## 9. Сообщество Seeker: SGT, Crowd Radar, квитанции, SKR

### 9.1. SGT

- Проверка — §5.9.1 (официальный рецепт: SIWS + `getSeekerGenesisTokens`, ключ — минт SGT, `UNIQUE(sgt_mint)`).
- SGT группа/метаданные: `GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`. Токен не строго soulbound: переносится между кошельками пользователя с разрешения, минт сохраняется — поэтому всё привязано к минту.
- Эмулятор не может держать SGT. Для разработки — `SGT_DEV_ALLOWLIST` (только в devnet-режиме, голоса из allowlist не попадают в публичный радар и помечены `dev`).

### 9.2. Crowd Radar

- Голос: `POST /v1/radar/votes {mint, label: 'danger' | 'clone' | 'safe'}`. Условия: JWT + подтверждённый SGT; повторная проверка владения, если последняя > 24 ч назад. Один голос на пару (`sgt_mint`, `mint`), изменение перезаписывает.
- Без SGT пользователь может сохранять квитанции, но голос не учитывается («unweighted»).
- «Проверили владельцы Seeker»: просмотры X-Ray пользователями с SGT, уникальные по (`sgt_mint`, `mint`, час).
- Сводка: проверки за 1 ч/24 ч, голоса и доли меток, «спасительные флаги». В X-Ray: «Checked by 214 Seeker owners · 81% flagged rug risk».
- Анти-абьюз: ограничение частоты голосов на SGT, исключение голосов кошельков-создателей и инсайдеров этого токена.

### 9.3. Квитанции проверки (Lens Receipt)

1. `POST /v1/receipts {verdictId}` → payload `{v:1, mint, level, score, headlineKey, factsDigest, verdictHash, dataAsOf, issuedAt}` + подпись сервера ed25519 (`RECEIPT_SIGNING_KEY`, публичный ключ в README и на странице).
2. Опциональная фиксация on-chain: неподписанная транзакция Memo Program с текстом `scry:receipt:v1:<verdictHash>` — пользователь подписывает и отправляет (`signAndSendTransactions`), сервер сохраняет подпись. Это даёт проверяемое время в блокчейне («красный сигнал был до рага»).
3. Публичная страница `GET /r/{hash}`: payload, проверка подписи, ссылка на memo-транзакцию, атрибуция CoinGecko и пометка «Computed by SCRY».

### 9.4. Подтверждение флагов

Задача раз в 15 мин: голос `danger` считается подтверждённым, если в течение 24 ч после голоса по токену (`liquidity_events`, OHLCV) произошёл вывод ≥ 30% ликвидности или падение цены ≥ 70% от цены на момент голоса. Автор получает бейдж «Saving flag», флаг становится доступен для чаевых.

### 9.5. SKR

- Mint `SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3` (SPL Token, decimals читаются из минта), стейкинг-программа `SKRskrmtL83pcL4YqLWt6iPefDqwXQWHSw9S9vz94BZ`, разблокировка 48 ч.
- **Чаевые:** на подтверждённом флаге кнопки 10/50/100 SKR → сервер готовит `transfer_checked` + memo `scry:tip:<flagId>` → `signAndSendTransactions` → сервер проверяет транзакцию и записывает в `tips`.
- **Тарифы:** Free — 20 глубоких X-Ray/сутки, 1 Guard, 3 Watch. Premium — без лимитов на X-Ray, до 20 Guard, 50 Watch. Premium бесплатно для подтверждённых SGT и для кошельков с ≥ `SKR_PREMIUM_MIN` SKR (баланс или стейк); иначе оплата в SKR (перевод в treasury с memo `scry:order:<id>`, сервер проверяет, 30 дней).
- **Статус стейка:** чтение стейк-аккаунтов программы SKR по IDL `[ПРОВЕРИТЬ: официального SDK нет, IDL не найден]`. Если IDL недоступен — показываем ликвидный баланс и ссылку на `stake.solanamobile.com`.
- **Тревога по застейканному SKR (Эшелон 2):** сигнал S8; кнопка в звонке «Start unstake» — инструкция программы при наличии IDL, иначе deep link на портал стейкинга.
- Мониторинг цены и ликвидности SKR — через CoinGecko, как любой токен.

### 9.6. Rug-Bounty пул (Эшелон 3)

Пул SKR в treasury-аккаунте; при подтверждении флага автор получает фиксированную награду, раз в сутки сервер готовит батч выплат на подпись мультисигом. Требует отдельного решения по экономике и защите от сговора (§16).

---

## 10. Модель данных (Postgres)

| Таблица | Ключевые поля |
|---|---|
| `users` | `wallet` PK, `locale`, `created_at`, `deleted_at` |
| `installs` | `install_token` PK, `platform`, `app_version`, `last_seen` |
| `sessions` | `refresh_hash` PK, `wallet`, `expires_at`, `revoked` |
| `devices` | `id`, `wallet?`, `install_token`, `fcm_token` UNIQUE, `locale`, `alarm_prefs` jsonb |
| `sgt_claims` | `sgt_mint` PK, `wallet`, `verified_at` |
| `token_index` | `mint` PK, `symbol`, `name`, `prefix8`, `suffix8`, `source`, `first_seen`, `last_seen`; индексы `prefix8`, `suffix8`, `lower(symbol)` |
| `rwa_mints` | `mint` PK, `rwa_id`, `issuer_id`, `symbol`, `updated_at` |
| `xray_verdicts` | `id`, `mint`, `level`, `score`, `payload` jsonb, `hash` UNIQUE, `rules_version`, `created_at` |
| `xray_views` | PK (`sgt_mint`, `mint`, `hour_bucket`) |
| `receipts` | `hash` PK, `verdict_id`, `wallet?`, `memo_signature?`, `created_at` |
| `votes` | PK (`sgt_mint`, `mint`), `label`, `wallet`, `price_at_vote`, `created_at`, `updated_at`, `confirmed_at?` |
| `tips` | `signature` PK, `vote_ref`, `from_wallet`, `to_wallet`, `amount` |
| `watches` | `id`, `wallet`, `mint`, `pool`, `dex`, `cluster`, `mode` (`auto`/`call_only`/`pin`), `sensitivity`, `status`, `guard_pda?`, `floor_q64?`, `stage_b`, `b_trigger_bps`, `protected_amount`, `armed_signature?`; UNIQUE (`wallet`, `mint`, `cluster`) для активных |
| `insider_sets` | `mint` PK, `addresses` jsonb (адрес → роль), `computed_at` |
| `incidents` | `id`, `watch_id`, `level`, `signals` jsonb, `headline` jsonb, `started_at`, `call_status`, `execution_id?`, `saved_usd_est`, `resolved_at` |
| `incident_events` | `id`, `incident_id`, `ts`, `kind`, `data` jsonb |
| `executions` | `id`, `watch_id`, `incident_id`, `stage`, `signature` UNIQUE, `status`, `amount_in`, `amount_out`, `latency_ms` |
| `drills` | `id`, `wallet`, `pack_slug`, `drill_mint`, `drill_pool`, `status`, `started_at`, `result` jsonb |
| `skr_payments` | `signature` PK, `wallet`, `purpose`, `amount`, `order_id`, `verified_at` |
| `entitlements` | `wallet` PK, `tier`, `source`, `expires_at` |
| `credits_usage` | PK (`day`, `priority`), `rest_calls`, `ws_messages` |
| `audit_log` | `id`, `wallet`, `action`, `data` jsonb, `ts` |

Redis: кеш CoinGecko (`cg:<endpoint>:<params-hash>`), SIWS nonce, rate limit, single-flight-локи, pub/sub каналов `live:<pool>`, leader-lock worker.

---

## 11. Нефункциональные требования

### 11.1. Производительность

| Метрика | Цель |
|---|---|
| Скелет шторки после жеста/выделения/шаринга | < 300 мс (нативный скелет) |
| Быстрый вердикт и рыночные данные | ≤ 2 с P50, ≤ 3 с P95 (кеш тёплый ≤ 500 мс) |
| Глубокие данные | ≤ 4 с P50 |
| OCR скриншота 1080p | ≤ 800 мс на Seeker |
| Событие → телефон звонит | ≤ 5 с P50 (§7.7) |
| Открытие/закрытие шторки | Не сбрасывает состояние исходного приложения |

### 11.2. Надёжность

- Источник истины по Guard — on-chain; сервер восстанавливает состояние после рестарта из `watches` + `getProgramAccounts` по `scry_guard`.
- Keeper идемпотентен (`executions.signature` UNIQUE; повторный `execute` безопасен — Guard уже закрыт).
- Потеря WebSocket CoinGecko или Helius → переподключение с backoff; на время разрыва — опрос vault'ов через RPC раз в 2 с для Guard.
- Heartbeat worker виден в приложении («Monitoring online, last check 3 s ago»); при отсутствии > 60 с — предупреждение в «Щитах» и в виджете.

### 11.3. Приватность

- Скриншоты, текст экрана, буфер и переписка обрабатываются только на устройстве; на сервер уходят только извлечённые крипто-сущности.
- Аналитика без PII; адреса кошельков — только для функций, которые без них невозможны.
- `docs/PRIVACY.md` + публичная страница политики конфиденциальности и условий использования (требование dApp Store); экран «Delete my data» (`DELETE /v1/me`).

### 11.4. Соблюдение правил хакатона

- Атрибуция CoinGecko на каждой поверхности с данными (§4.13), проверяется e2e-скриншотами.
- Все вычисленные значения помечены как SCRY.
- Ни один ключ (CoinGecko, Helius, Jupiter) не попадает в APK: проверка CI — `apktool`-распаковка release APK + поиск по шаблонам ключей.
- Учебные данные — только записанные ответы CoinGecko с датой.

### 11.5. Доступность и локализация

- Английский и русский (i18n-ключи для всех строк, включая фразы-диагнозы и TTS).
- TalkBack-метки на всех интерактивных элементах; цвет вердикта дублируется текстом и иконкой; поддержка увеличенного шрифта до 200%; контраст ≥ 4.5:1.

### 11.6. Энергопотребление

- Без пузыря приложение не держит фоновых соединений: только FCM.
- С пузырём — один WebSocket к серверу, обновления не чаще 1 раза в 5 с.

---

## 12. Тестирование и критерии приёмки

### 12.1. Уровни тестов

| Уровень | Инструмент | Что покрывает |
|---|---|---|
| Unit (TS) | Vitest | Извлечение сущностей (общие тест-векторы), коррекция OCR, правила вердикта, проверка цены, формулы детектора, генерация фраз. |
| Unit (Kotlin) | JUnit | Та же грамматика сущностей по тем же тест-векторам, разбор AssistStructure. |
| Контракты API | Vitest + записанные ответы CoinGecko | zod-схемы ответов CoinGecko; падение теста при изменении формата. |
| Детектор | `drill-capture replay` | Срабатывание на каждом drill pack, отсутствие срабатываний на контрольных токенах. |
| Программа | `anchor test` (LiteSVM) | §6.9. |
| E2E мобильные | Maestro + эмулятор API 35 + Fake Wallet (`e2e/fakewallet.sh` из шаблона) | Онбординг, песочница, PROCESS_TEXT, share картинки, connect/SIWS, devnet покупка + взвод, учебная тревога, экран звонка на заблокированном экране (`adb shell input keyevent KEYCODE_SLEEP`). |
| Ручные | Seeker + Pixel (API 34/35/36) | Ассистент поверх Telegram/X, DND, гарнитура, Seeker Connect + Seed Vault. |

Правило PRD §7.3: ≥ 85% сценариев проходят на эмуляторе с Fake Wallet. На физическом устройстве обязательно проверяются только SGT, Seeker Connect и поведение DND/производителя.

### 12.2. Критерии приёмки по модулям

| Модуль | Принимается, когда |
|---|---|
| Точки входа | Каждый из 4 входов открывает X-Ray поверх Chrome и Telegram на эмуляторе API 35; при `FLAG_SECURE` показывается подсказка; закрытие шторки возвращает в исходное приложение без потери состояния. |
| Распознавание | 100% тест-векторов проходят в TS и Kotlin; обрезанный адрес популярного токена из песочницы разрешается с `high`; OCR находит адрес на ассете песочницы. |
| X-Ray | Быстрый вердикт ≤ 2 с P50 на 20 эталонных токенах; у каждого факта есть источник; атрибуция и «Computed by SCRY» на экране; RWA-токен из allowlist не получает штраф за права эмитента. |
| Клоны | Для 5 эталонных тикеров канонический токен совпадает с ручной разметкой. |
| Shiller X-Ray | На эталонном кошельке PnL совпадает с ответом CoinGecko; флаг «получил бесплатно» срабатывает на тестовом кошельке с входящим переводом. |
| Guarded Trade | Котировка с отклонением > 500 bps блокируется; покупка + взвод одной подписью в Fake Wallet на devnet. |
| Escape Hatch | Все инварианты I1–I10 покрыты тестами; сквозной devnet-сценарий: взвод → вывод LP → `execute` → SOL на кошельке владельца; отмена возвращает ренту. |
| Детектор | Срабатывает на всех drill packs с выводом LP; на контрольном наборе ложных L3 нет. |
| Red Phone | На эмуляторе API 35 с заблокированным экраном полноэкранный звонок появляется ≤ 5 с после события; TTS зачитывает текст; пропуск создаёт запись в голосовой почте. |
| Режим судьи | Сценарий §8.2 проходит от установки APK до ссылки в Explorer за ≤ 3 мин с пустым кошельком. |
| SGT / Radar | На Seeker голос с SGT учитывается один раз на минт; без SGT — помечен как невзвешенный. |
| Атрибуция | Скриншот-тест каждой поверхности содержит бейдж CoinGecko. |
| Безопасность | В release APK нет ключей; `gitleaks` чист; RPC-прокси отклоняет методы вне allowlist. |

---

## 13. План реализации

### 13.1. Спайки (до основной разработки соответствующего модуля)

| ID | Вопрос | Готово, когда |
|---|---|---|
| S1 | MWA и Seeker Connect из `OverlayActivity` (translucent, отдельная задача). | Connect + `signAndSendTransactions` из шторки работают в Fake Wallet и Seed Vault, пользователь возвращается в шторку. Иначе — фолбэк через `MainActivity` (§4.5). |
| S2 | Роль ассистента на API 34/35/36 и Seeker: AssistStructure и скриншот поверх Telegram, X, Chrome. | Известно, где структура пуста и нужен OCR; поведение после переустановки. |
| S3 | Red Phone: `canUseFullScreenIntent()` при установке APK вне Play, звонок на заблокированном экране при включённом DND, TTS. | Работающий прототип на эмуляторе и Seeker; список разрешений для онбординга. |
| S4 | CoinGecko: реальные DEX ID, `search/pools` по символу и частичному адресу, задержка `liquidity_events` относительно on-chain, кредиты WS на активном пуле, лимит `tokens/multi`, ключ `solana` в RWA `platforms`, `include_pnl_details`. | Таблица фактов, обновлены TTL и бюджет §5.3. |
| S5 | CPI свопа из `scry_guard` в PumpSwap и DAMM v2 с PDA в роли пользователя; Token-2022 base-минты; закрытие wSOL на владельца. | Зелёный тест в LiteSVM на дампах реальных пулов обоих DEX. |
| S6 | Кошельки: батч из 2 транзакций, отображение `approve` на PDA (Fake Wallet, Seed Vault, Phantom, Solflare). | Таблица совместимости; тексты экрана «Что вы разрешаете». |
| S7 | Devnet: пул DAMM v2 с незаблокированной ликвидностью, вывод LP, своп через `scry_guard`. | Скрипт `pnpm drill:smoke` проходит на devnet. |
| S8 | Второй RN root (`ScryOverlay`) в Expo 58 / RN 0.88, общий рантайм, холодный старт. | Замерено время до интерактивности; нативный скелет закрывает < 300 мс. |

### 13.2. Фазы

| Фаза | Содержание | Зависит от | Готово, когда |
|---|---|---|---|
| Ф1. Фундамент | Монорепо, шаблон `expo-kit-wallet`, модуль `scry-native` (пустой), сервер (Fastify, Postgres, Redis, миграции), клиент CoinGecko с кешем и credit governor, SIWS, RPC-прокси, CI, `.env.example`, docker compose. | — | APK ставится, connect + SIWS в Fake Wallet, сервер отвечает данными CoinGecko. |
| Ф2. X-Ray ядро | Resolver (полные/обрезанные адреса, тикеры, кошельки, ссылки), быстрый и глубокий X-Ray, правила R01–R21, фразы, клоны, RWA, Shiller X-Ray, Post-Time Alignment, атрибуция, песочница, экраны X-Ray в основном приложении. | Ф1, S4 | Критерии X-Ray, клонов, Shiller X-Ray из §12.2. |
| Ф3. Точки входа | `OverlayActivity`, PROCESS_TEXT, share текста и картинок, OCR, ассистент с чипами, пузырь, плитка, `ClipboardProbeActivity`, живой поток в карточке. | Ф2, S1, S2, S8 | Критерии точек входа. |
| Ф4. Кошелёк и сделки | Seeker Connect + MWA, Guarded Trade (Jupiter mainnet, DAMM v2 devnet), ручной выход, персональный контекст, переключатель сетей. | Ф1, S1, S6 | Покупка из шторки на devnet и mainnet с проверкой цены. |
| Ф5. Escape Hatch | Программа `scry_guard`, тесты, devnet-деплой, `/guards/*`, наблюдение за делегатом и балансом, UI взвода/статусов/отмены. | Ф4, S5, S7 | Критерии Escape Hatch. |
| Ф6. Детектор и Red Phone | Stream-hub (Helius + CoinGecko WS), insider sets, сигналы S1–S8, эскалация, keeper, FCM, `IncomingAlarmActivity`, TTS, инциденты, голосовая почта, «спасено». | Ф5, S3 | Критерии детектора и Red Phone. |
| Ф7. Режим судьи | `drill-capture` (find/capture/replay), drill packs, оркестратор учебной тревоги, devnet-инфраструктура, капельница, онбординг Judge mode. | Ф6 | Критерий режима судьи. |
| Ф8. Сообщество Seeker | Проверка SGT, Crowd Radar, квитанции (+ memo), подтверждение флагов, чаевые SKR, тарифы, карточка для шаринга. | Ф2, Ф4 | Критерии SGT/Radar. |
| Ф9. Эшелон 2 | Виджет, чипы нескольких токенов при жесте ассистента (если не сделаны в Ф3), стейк SKR и разблокировка из звонка, калибровка и `CALIBRATION.md`. | Ф6–Ф8 | Документ калибровки опубликован. |
| Ф10. Релиз | Нагрузочный прогон, ревью безопасности программы, полировка UI, i18n, доступность, README, видео, APK-релиз, пакет dApp Store. | Ф1–Ф9 | §14 выполнен. |
| Ф11. Эшелон 3 | Blinks/Solana Pay, публичные компании с трежери, тихие часы, Core-Telecom звонки, Rug-Bounty пул, внешний аудит и mainnet-запуск без лимитов. | Ф10 | По отдельным решениям. |

### 13.3. Параллельные потоки

- **A. Android-нативный:** `scry-native` (Ф1 → Ф3 → Ф6: точки входа, OCR, пузырь, FCM, звонок).
- **B. RN UI:** экраны и шторка (Ф2 → Ф4 → Ф5 UI → Ф7/Ф8 UI).
- **C. Бэкенд:** CoinGecko, X-Ray, детектор, keeper, drill (Ф1 → Ф2 → Ф6 → Ф7).
- **D. On-chain:** `scry_guard` (S5/S7 → Ф5), затем поддержка keeper и drill.

Контракт между потоками — zod-схемы в `packages/shared` (фиксируются в начале Ф2) и API программы (IDL после S5).

---

## 14. Сдача хакатона и публикация в dApp Store

### 14.1. Сабмит (трек Seeker Mobile Apps)

- Публичный GitHub-репозиторий; README: шаги запуска (сервер и приложение), `.env.example` без ключей, разделы «How CoinGecko API is used» (таблица эндпоинтов → функции) и «How Solana Mobile is used» (Seeker Connect/MWA, SIWS, `scry_guard`, SGT, SKR, memo-квитанции), 2–4 скриншота/GIF, публичный ключ подписи квитанций, ссылки на drill packs.
- APK в GitHub Release: подписанный release, universal (`arm64-v8a` + `x86_64` для эмуляторов судей); отдельно `arm64-v8a` для dApp Store.
- Демо-видео ≤ 3 мин по сценарию PRD §6 с правкой: эпизод «создатель снял LP» показывается на пуле DAMM v2 или неканоническом пуле PumpSwap (§1.2); звонок — реальный (учебная тревога devnet или mainnet), с плашкой Drill, если это учебная тревога.
- Форма: однострочный питч, роль CoinGecko, использование Solana Mobile, X-хэндлы, фидбек по API (из S4).
- Пост в X с тегами @coingecko_api, @superteam, @solanamobile.

### 14.2. dApp Store

- Аккаунт в Publisher Portal (`publish.solanamobile.com`), KYC/KYB, кошелёк издателя (резервная копия обязательна).
- Отдельный ключ подписи APK (RSA 2048, не ключ Google Play), `versionCode` растёт с каждым релизом.
- Пакет: иконка 512×512 без прозрачности, баннер 1200×600, 4–8 скриншотов, описание, сайт, публичные страницы Terms of Use и Privacy Policy (раздаёт `caddy` с нашего домена), email поддержки.
- Минт App NFT в портале (package name неизменяем), загрузка APK, релиз; CLI `@solana-mobile/dapp-store-cli` для последующих версий.
- Раскрытие в листинге и политике: назначение роли ассистента, отображения поверх окон, полноэкранных тревог, foreground service, торговых функций, некастодиальной модели.
- Ревью ~3–4 рабочих дня; вопросы по политике overlay/full-screen — заранее в Discord Solana Mobile (#dev-answers).

---

## 15. Риски и непроверенные допущения

| Риск | Вероятность | Влияние | Митигация |
|---|---|---|---|
| Роль ассистента на Android 15/16 или Seeker не отдаёт структуру/скриншот | Средняя | Высокое (главный «вау»-вход) | S2; OCR-фолбэк; остальные три входа не зависят от ассистента. |
| `USE_FULL_SCREEN_INTENT` не выдан по умолчанию для установки вне Play | Средняя | Высокое | Проверка `canUseFullScreenIntent()`, шаг онбординга, `Test call`, heads-up фолбэк. |
| DND не пробивается на конкретной прошивке | Средняя | Среднее | Доступ к DND в онбординге; фаза Core-Telecom. |
| Возврат из кошелька в translucent-шторку ломается | Средняя | Среднее | S1; подпись через `MainActivity`. |
| CPI-своп с PDA в роли пользователя не принимается одним из DEX | Низкая–средняя | Высокое | S5; при отказе — временные аккаунты другой схемы или исключение DEX из авто-режима (call-only). |
| Кошельки пугают предупреждением на `approve` | Высокая | Среднее | Экран «Что вы разрешаете», регистрация Program ID у провайдеров проверки, ограниченный `protected_amount`. |
| Задержка `liquidity_events` CoinGecko велика для триггера | Средняя | Низкое (триггер on-chain) | CoinGecko используется для атрибуции, не как триггер. |
| Бюджет кредитов Analyst (WS = 0.1 за сообщение) | Высокая при росте | Среднее | Credit governor, on-chain мониторинг, общий серверный кеш. |
| ID DEX, поведение `search/pools`, поля RWA отличаются от ожидаемых | Средняя | Среднее | S4; маппинг DEX через `/dexes` + env-override. |
| Канонические пулы PumpSwap не дают сценария «вывод LP» | Высокая | Низкое | Детектор на сливах инсайдеров; демо LP-вывода на DAMM v2. |
| Ни одного подходящего инцидента после May 2026 для drill pack на DAMM v2 | Средняя | Среднее | `drill-capture find` по многим пулам; PumpSwap-инцидент (ICE) как запасной. |
| Компрометация keeper-ключа | Низкая | Высокое | Инвариант I10, ротация мультисигом, пауза, отдельный процесс, лимиты. |
| Durable nonce (для справки) | — | — | Не используется (§6.1). |
| Стейк SKR не декодируется без IDL | Средняя | Низкое | Фолбэк на портал стейкинга. |
| Политика dApp Store к overlay/full-screen/ассистенту не описана | Средняя | Среднее | Раскрытие в листинге, вопрос в Discord до сабмита. |
| Второй RN root медленно стартует холодным | Средняя | Среднее | Нативный скелет, пузырь держит процесс тёплым. |

Сводный список `[ПРОВЕРИТЬ]`: версии шаблона; рецепт определения Seeker; `requestAddTileService`; совместимость `react-native-android-widget` с Expo 58; ID DEX PumpSwap/DAMM v2 в CoinGecko; ключ `solana` в RWA `platforms`; полный список аккаунтов PumpSwap `sell` и DAMM v2 `swap`; Token-2022 у новых минтов pump.fun; минимальные чаевые Helius Sender; процесс регистрации Program ID у провайдеров проверки транзакций; адреса и детали инцидента ICE; IDL стейкинга SKR.

---

## 16. Открытые вопросы

1. **Режим Combat:** исполнять авто-выход Ступенью A уже на уровне 2 (предложено в §7.4) или только на уровне 3?
2. **Монетизация keeper:** оставить `exec_fee_bps = 0` или брать небольшую комиссию с выручки авто-выхода для пользователей без Premium?
3. **«Защищать будущие докупки»:** разрешать `approve` на объём больше текущего баланса (по умолчанию выключено)?
4. **Внешняя цена базовой акции для RWA:** нужен ли сторонний источник (с отдельной пометкой) или достаточно сравнения с агрегированной ценой CoinGecko?
5. **Издатель в dApp Store:** физическое лицо или организация (влияет на KYC/KYB), домен и юридические страницы.
6. **Rug-Bounty пул:** экономика, источник средств и защита от сговора — решить до Эшелона 3.
7. **Распределение потоков A–D** по участникам команды.
