# Допущения

Дыры и противоречия в ТЗ, которые агент закрыл допущением. Каждое показывается на ближайшем демо.
Статусы: `open` (ждёт демо) · `confirmed` · `rejected` (→ задачи на переделку).

| ID | Дыра в ТЗ | Допущение | Веха | Статус |
| --- | --- | --- | --- | --- |
| A-1 | ТЗ (§12.1) требует эмулятор API 35 + Fake Wallet, у агентов их нет | На машине naezo лид ставит Android SDK + эмулятор API 35 в `~/Android/Sdk` (JDK 21 системный). APK собирает CI (артефакт). Проверки только на Seeker (SGT, Seeker Connect, DND, OCR ≤ 800 мс) — люди | M0 | open |
| A-2 | ТЗ — «полная реализация без привязки к дедлайну», срок 3.5 дня | Режем до сценария демо PRODUCT §6; отметки ✅/⚠️/❌ в `BRIEF.md` — источник scope | M0 | open |
| A-3 | Сеть исполнения для демо (§3.4) | Сделки, Guard, тревога — devnet; рыночные данные — mainnet CoinGecko. Покупка на mainnet через Jupiter — M2 | M1 | open |
| A-4 | §16.1 Combat: авто-выход на уровне 2? | Нет: авто-выход только на L3 во всех режимах; Combat отличается только громкостью L1/L2 | M1 | open |
| A-5 | §16.2 комиссия keeper | `exec_fee_bps = 0` | M1 | open |
| A-6 | §16.3 «Защищать будущие докупки» | Выключено и в UI не показывается: `approve` = `outAmount` котировки / текущий баланс | M1 | open |
| A-7 | §16.4 внешняя цена акции для RWA | Не нужна: премия только к агрегированной цене CoinGecko и между эмитентами | M1 | open |
| A-8 | §16.5 издатель dApp Store; ревью 3–4 рабочих дня | Решает человек. К дедлайну — только «готовность» (APK, ассеты, раскрытия в README), публикация после | M3 | open |
| A-9 | §16.6 Rug-Bounty; SKR-стейкинг (`[ПРОВЕРИТЬ]` IDL) | Вне дедлайна | — | open |
| A-10 | §16.7 распределение потоков | Решение человека (PHASE0): naezo — A+B + `packages/shared` + корень; artem — C+D | M0 | confirmed |
| A-11 | §13.3: zod-схемы фиксируются «в начале Ф2» | Фиксируем в M0 (до реализации обеих половин); дальше только через ADR | M0 | open |
| A-12 | IDL программы как контракт между потоками (§13.3) | Мобильное приложение программу напрямую не вызывает: транзакции собирает сервер (§4.7). IDL — внутренний контракт artem (server ↔ guard); в `packages/shared` только Program ID и коды статусов Guard | M0 | open |
| A-13 | Unit-тесты RN UI в ТЗ не описаны; шаблонный e2e — Playwright | Vitest только для логики (`packages/shared`, `apps/mobile/src/lib`, сервер). UI проверяют Maestro-флоу `e2e/maestro/*.yaml` на эмуляторе + вручную. Playwright удаляется | M0 | open |
| A-14 | §1.2/§11.5: EN + RU | Все строки через i18n-ключи; `ru.ts` — все ключи `en.ts` (tsc и тест сверяют), язык по локали устройства (`Intl`, Hermes), фолбэк ru → en; атрибуция §4.13 — по-английски. Параметры, которые сервер присылает строкой («ago»), пока в EN-формате (scry-164) | M3 | open |
| A-15 | Sentry (§3.3) без DSN | Подключаем в M3, если человек даст DSN; иначе вне дедлайна | M3 | open |
| A-16 | Определение Seeker `[ПРОВЕРИТЬ]` | M1: везде MWA через `@wallet-ui/react-native-kit` (работает и на Seeker). Кнопка Seeker Connect — M2 после проверки рецепта на устройстве | M2 | open |
| A-17 | Мобильная половина зависит от сервера artem | До готовности сервера мобильное работает против мок-клиента на фикстурах из `packages/shared` (`EXPO_PUBLIC_API_MOCK=1`); фикстуры валидируются теми же zod-схемами | M0 | open |
| A-18 | FCM требует Firebase-проект (`google-services.json`) от людей | Без него: Red Phone проверяется локальной тревогой (`alarm.test`); экран учебной тревоги опрашивает `GET /v1/drill/{id}` и сам поднимает локальный звонок, пока процесс жив | M1 | open |
| A-19 | Домен для App Link квитанций `/r/{hash}` и caddy (§5.11) | До домена — только `scry://receipt/{hash}`; публичная страница квитанции на IP/временном домене | M2 | open |
| A-20 | README: «How Solana is used» (H:54) vs «How Solana Mobile is used» (T:168) | Раздел называется «How Solana Mobile is used» и покрывает обе формулировки | M3 | open |
| A-21 | Виджет (`react-native-android-widget` `[ПРОВЕРИТЬ]` Expo 58), плитка QS (`requestAddTileService` `[ПРОВЕРИТЬ]`) | Вне дедлайна (Эшелон 2) | — | open |
| A-22 | Жест ассистента (S2) — главный «вау», но рискованный | M1 демо идёт через выделение текста и share; ассистент с чипами — M2 | M2 | open |
| A-23 | Ступень B, PumpSwap CPI (S5) | M1 — Ступень A на DAMM v2; PumpSwap и Ступень B — если S5 зелёный | M1 | open |
| A-24 | Регистрация Program ID у Blowfish и аналогов `[ПРОВЕРИТЬ]` | Вне дедлайна; экран «Что вы разрешаете» объясняет `approve` текстом | — | open |
| A-25 | Порог «тикер без `$`» (§4.4) | Только при совпадении с тикером из ссылки в том же тексте; иначе не извлекаем | M1 | open |
| A-26 | Package name Android (неизменяем после минта App NFT в dApp Store, §14.2) | `dev.nightloom.scry`, scheme `scry`; человек может поменять до минта | M0 | open |
| A-27 | §3.2 называет `app/` и AsyncStorage; шаблон `expo-kit-wallet` (Expo 58) даёт `src/app/` (expo-router), MMKV, HeroUI Native + Uniwind, без Seeker Connect и bottom-sheet | Следуем шаблону: маршруты в `apps/mobile/src/app/`, кеш — MMKV, UI — HeroUI Native/Uniwind; bottom-sheet и Seeker Connect добавляются задачами по ADR-0003 | M0 | open |
| A-28 | §4.4: строка 32–44 символа, не декодируемая base58, — всегда OCR-кандидат? | Только если в ней есть цифра и `ocrVariants` непуст (иначе любое длинное слово с `l`/`I` — мусор). Варианты: т.к. `0 O I l` вне base58, валиден только вариант с заменой всех путаемых позиций (≤3 → ≤64) | M1 | open |
| A-29 | Как отправить OCR-кандидата: схема `Address` не принимает `0OIl` | `EntityInput.address.value` = первый вариант, остальные — в `ocrVariants` | M1 | open |
| A-30 | Откуда «тикер из ссылки» для A-25 | Slug CoinGecko `/coins/<slug>` (по грамматике тикера), параметры `?symbol=`/`?ticker=`; совпадение без учёта регистра, дубль с `$`-тикером не добавляется | M1 | open |
| A-31 | §4.4 «извлечение mint/pool/wallet из пути» ссылки — на клиенте или сервере | Клиент отправляет `link{url}` целиком (только хосты §4.3.3, без двойников), разбор пути — сервер (§5.4.4) | M1 | open |
| A-32 | Грамматика обрезанного адреса §4.4 ловит прозу (`wait...what`) | Принимаем, только если в prefix+suffix есть цифра или заглавная буква | M1 | open |
| A-33 | §4.2 использует типы `EntityRef`, `Pin`, `AlarmPayload` без определения | `EntityRef` = `EntityInput` (@scry/shared); `Pin` = `{mint, level: Level \| null, incidentLevel, symbol?}` по `PinMessage` + подпись из кэша клиента (ADR-0013); `AlarmPayload` = поля `AlarmPush` без `type`. События модуля — объекты (`onPushToken` → `{token}`), JS-обёртка разворачивает | M0 | open |
| A-34 | §4.13 Brand Kit-логотип в атрибуции к M0 | В M0 — текст «Powered by CoinGecko API» со ссылкой; логотип — scry-0ow.18 (M1) | M1 | open |
| A-35 | §7.3–7.4: уровни инцидента L1–L3 без соответствия визуальному Level | L3 → DANGER, L1–L2 → CAUTION (цвет+текст+иконка §11.5); номер уровня выводится текстом «Alert level {n}» | M1 | open |
| A-36 | §4.5 History: «проверки, квитанции, голосовая почта» без GET-эндпоинтов в §5.2 | History в M1 — только инциденты (GET /v1/incidents); проверки — заглушка; пропущенный звонок — статус «Missed call» в строке инцидента | M1 | open |
| A-37 | §5.2 SIWS: domain/uri не заданы (домен — люди, scry-wisp-oq3) | domain `scry.nightloom.dev`, uri `https://scry.nightloom.dev` = identity MWA приложения и шторки; сервер берёт из env (`SIWS_DOMAIN`, `SIWS_URI`) с этими значениями по умолчанию; человек меняет до релиза в одном месте на каждой стороне | M1 | open |
| A-38 | §5.2: ack инцидента по JWT, но нативный ack (§4.10 п.7) идёт из убитого приложения, JWT 15 мин | ack принимает installToken, сервер проверяет, что инцидент адресован устройству (ADR-0007, proposed) | M1 | open |
| A-39 | §4.3.1: роль ASSISTANT через createRequestRoleIntent | Роль не requestable (GooglePermissionController, API 29+): request(assistant) сразу открывает ACTION_VOICE_INPUT_SETTINGS, это фолбэк §4.3.1 | M1 | open |
| A-40 | §4.1: REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Google Play пускает его только для отдельных категорий | В dApp Store и для демо оставляем; для Play заменить на ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS без этого права (FCM high-priority всё равно обходит Doze) | M1 | open |
| A-41 | §4.12 шаг 3: плитка Quick Settings среди прав, но её нет в PermissionKind §4.2 (requestAddTileService = смена контракта) | Плитки в онбординге нет; при необходимости — decision + ADR | M1 | open |
| A-42 | §4.12:375 баннер критичных прав «при активных Guard» — в mobile нет списка Guard | Баннер (notifications, затем fullScreenIntent) показывается на «Щитах» при denied без условия Guard; условие — с задачей Shields | M1 | closed: #42 — баннер на «Щитах» только при активных Guard |
| A-43 | §4.12 шаг 3 — пошаговый мастер прав; на шаге 1 пропуск «—» | Шаг 3 — список прав по порядку, Done = Skip; Skip на шаге 1 добавлен (критерий задачи); онбординг «пройден» при Done или уходе с шага 1 в sandbox/drill/X-Ray | M1 | open |
| A-44 | §5.8: `GET /v1/xray/rwa/{query}` — query это тикер или id CoinGecko RWA? | Клиент шлёт тикер (`NVDA`), как в фикстуре; сервер сам маппит тикер в id RWA CoinGecko | M1 | open |
| A-45 | §4.9 порог Arm по умолчанию от волатильности (§6.4), но floorPct обязателен в контракте | ADR-0008 (accepted): по умолчанию «Auto» — клиент шлёт floorPct null, сервер считает clamp(2.5σ15, 15%, 50%) и возвращает итог в квоте и prepare; ручной выбор ±5 шлёт число (scry-9t0.38) | M1 | open |
| A-46 | §4.5: маршрута Trade в приложении нет | Buy есть только в шторке (стек X-Ray → Trade); в карточке X-Ray приложения кнопки Buy нет | M1 | open |
| A-47 | §4.7: батч по max_transactions_per_request из get_capabilities — wallet-ui не даёт capabilities без отдельной сессии | Один батч [buy, arm]; при отказе кошелька до подписи (MWA code -5, TOO_MANY_PAYLOADS) — по одной транзакции; частичный успех подтверждается (txConfirm префикса), UI «куплено, Guard не взведён» | M1 | open |
| A-48 | §4.1 SEND_MULTIPLE image/*: LaunchPayload.imageUri одиночный | Берётся первая картинка, которую удалось скопировать; остальные игнорируются | M1 | open |
| A-49 | §4.1 «VIEW для scry://» — какая Activity | scry://xray/{token,wallet,ticker}/… открывает шторку (OverlayActivity); incident, drill, receipt, sign, exit — MainActivity (отдельный intent-filter, схема dev-клиента exp+scry не затронута) | M1 | open |
| A-50 | §4.2/§4.5: «назад» в шторке при общем JS-рантайме — BackHandler один на обе Activity | JS API scry-native расширен `addOverlayBackListener` (ADR-0009); шторка не использует BackHandler | M1 | open |
| A-51 | §5.6 п.5: пользователь подтверждает время поста «ползунком» | Чипы кандидатов post_time + поле ручного ввода (HH:MM, «2h», YYYY-MM-DD HH:MM); без выбора alignment не строится | M1 | open |
| A-52 | §4.10.4: TTS «тревоги» без гарнитуры — USAGE_VOICE_COMMUNICATION в разговорный динамик почти не слышен у лежащего телефона (ревью scry-0ow.5, S3) | Без гарнитуры TTS идёт USAGE_ALARM (громкость будильника, игнорирует беззвучный; при DND без будильников — только текст на экране); с гарнитурой (API 31+) — setCommunicationDevice + USAGE_VOICE_COMMUNICATION. Проверить на Seeker | M1 | open |
| A-53 | §4.10.3: логотип токена по logoUrl из payload тревоги — произвольный хост = пиксель-трекер создателя токена (§11.3) и запросы в LAN | Загружаем только https с хостов CDN CoinGecko/GeckoTerminal (`*.coingecko.com`, `*.geckoterminal.com`), иначе показываем символ | M1 | open |
| A-54 | §4.9: порог Arm выбирается «слайдером» 15–60% | Степпер ± с шагом 5% (15–60, по умолчанию 30% до ADR-0008) — доступнее для TalkBack, без новых зависимостей | M1 | open |
| A-55 | §4.5:292 «Щиты»: позиции кошелька с вердиктами, «спам/неоценённые отдельно» — эндпоинта позиций и определения спама нет | Позиции — `getTokenAccountsByOwner` через RPC-прокси (allowlist §5.2, SPL и Token-2022, amount > 0), вердикты — `GET /v1/xray/token/{mint}` (кеш запросов, не больше 20 минтов; ponytail). «Спам/неоценённые» — нет вердикта (ошибка/нет данных) или `status: UNKNOWN`; свёрнутый блок. Контракт не меняется | M1 | open |
| A-56 | §9.3 квитанции: memo-транзакция с recentBlockhash устаревает до подписи с экрана квитанции | Клиент перед якорением повторно зовёт `POST /v1/receipts {verdictId}` за свежим memo; сервер идемпотентен по `verdictId` (тот же `hash`, новый memo). Подпись хранится только при `confirmed` | M2 | open |
| A-57 | §5.2:423 `WS /v1/live?pool=&token=` — как передаётся install-auth | `token` — mint токена (как в `xray/wallet?token=`); install-токен — заголовком `x-install-token` в WS-апгрейде (RN WebSocket, третий аргумент) | M2 | open |
| A-58 | §4.11 share card: «ACTION_SEND image + текст со ссылкой» — expo-sharing не передаёт EXTRA_TEXT | Ссылка на квитанцию печатается внутри PNG; текст в интенте не шлём. Честный EXTRA_TEXT — метод `share` в scry-native (смена JS API §4.2) или новый пакет, оба через ADR, после демо | M2 | open |
| A-59 | §4.2/§4.3.4: меню пузыря меняет состояние на нативной стороне, а у `bubble` нет обратного канала | Событие `onBubble` (`unpin {mint}` / `hidden`) и `bubble.addListener` (ADR-0013); тап по кружку — `source: 'bubble'` | M2 | open |
| A-60 | §4.7/§4.8 подпись через Seeker Connect: SDK не различает «не отправлено» (-4 MWA) и «слишком много транзакций» (-5) — только строковые коды | Seeker-путь: отказ пользователя (`cancelled`, `authorization-declined`, `request-declined`) — нейтрально; любая другая ошибка после `signAndSendTransactions` = «статус неизвестен» (как -4: кнопка не разблокируется, ссылка на Explorer, без авто-повтора — защита от двойной покупки); бандл режется заранее по `capabilities.maxTransactionsPerRequest` из авторизации. Проверка на Seeker — человек | M2 | open |
| A-61 | §4.3.1: «ассистент сброшен после переустановки → баннер» — чем помнить, что роль назначалась | Флаг в MMKV (переживает переустановку только с Android Auto Backup, вместе с онбордингом). Без восстановления — чистый старт, роль просит онбординг шаг 3. Баннер — при флаге и `assistant === 'denied'` (также если роль сняли в настройках); кнопки «скрыть» нет. Демо: сменить ассистента по умолчанию в настройках → вернуться в приложение | M2 | open |
| A-62 | §4.3.1 п.7: скриншот сессии ассистента сохраняется во временный файл (`screenshotUri`), файл удаляется после OCR | OCR скриншота идёт в памяти (`Ocr.recognizeBitmap`), файл не создаётся, `screenshotUri` не заполняется (JS его не читает). Строже ТЗ: на диск скриншот не попадает вовсе | M2 | open |
| A-63 | §4.8, A-60: исход подписи на пути MWA | Граница — метка `sent`, которую ставит `keepSignatures` прямо перед `signAndSendTransactions` внутри `transact`. Ошибка до неё — «не удалось», замок снимается; после — «статус неизвестен» (в том числе незнакомая), кроме -5, отмены и отказа; замок держится до TTL 90 с. Без метки (ошибка вне `keepSignatures`, например вход) — список кодов (-4, таймаут ответа, EUNSPECIFIED, сбой закрытия сессии). Меньше подписей, чем транзакций, без ошибки — «неизвестно». Seeker: любая ошибка, кроме отмены и отказа, — «неизвестно», неполный ответ — partial | M2 | open |
| A-64 | §3.3 называет SDK `@coingecko/coingecko-typescript`, §5.3 требует одну обёртку с кешем, single-flight, таймаутом и учётом кредитов на каждый HTTP-вызов | Клиент CoinGecko сервера (scry-2ez.9) ходит через `fetch`, без SDK: так ключ кеша, таймаут 4 с, ретраи и кредит считаются на каждый запрос. Ключ — только заголовок `x-cg-pro-api-key`. «Ретраи (макс. 3)» прочитано как до 3 повторов, то есть 4 попытки | M0 | open |
| A-65 | §5.3 credit governor: «при опережении графика» без чисел; что делать при исчерпании бюджета, не сказано | График — линейный расход `CG_DAILY_CREDIT_BUDGET` за сутки UTC. Опережение на 5% бюджета — P3 отключается; на 10% — P2 переводится на опрос `pools/{p}` раз в 15 с. При исчерпании бюджета жёсткого стопа нет: P3 выключен, P0–P2 разрешены и считаются. Счётчик пока на процесс (api и worker считают отдельно) | M0 | open |
| A-66 | §5.2: `POST /v1/auth/install` — «rate limit по IP» без чисел; как сервер узнаёт IP клиента за прокси, не сказано | Лимит — 30 установок в час на IP, счётчик в Redis одним атомарным шагом (ключ не живёт без TTL). IP клиента задаёт env `TRUST_PROXY`: не задан — адрес сокета, заголовкам прокси не верим; число — сколько прокси перед сервером; иначе — список CIDR. За Caddy в проде `TRUST_PROXY=1` (scry-2ez.13) | M0 | open |
| A-67 | §5.9.2: «JWT (EdDSA), короткий срок; refresh в Postgres с ротацией и отзывом» — срок access-токена и имя ключа не названы; что делать при повторе уже использованного refresh, не сказано | Access-токен — 15 минут, refresh — 30 дней (§4.7). Ключ подписи — env `JWT_PRIVATE_KEY` (Ed25519, PKCS8 PEM, допускаются `\n`); без него процесс api не стартует. При ротации старый refresh помечается `revoked` одним UPDATE, повтор не находит строку и получает отказ. Отзыва всей цепочки сессии при повторе нет — добавить до mainnet | M0 | open |

## Нужен спайк

Спайки §13.1 и `[ПРОВЕРИТЬ]` из §15. Спайк = задача bd типа `task` с меткой `spike`, результат —
таблица фактов в `docs/spikes/S<n>.md` и обновление этого файла.

| Спайк | Вопрос | Машина | Нужно | Веха |
| --- | --- | --- | --- | --- |
| S1 | MWA и Seeker Connect из translucent `OverlayActivity`, возврат в шторку | naezo | эмулятор + Fake Wallet; Seed Vault — Seeker (люди) | M0 |
| S2 | Роль ассистента API 34/35/36: AssistStructure и скриншот поверх Telegram/X/Chrome | naezo | эмулятор; Seeker и Pixel — люди | M2 |
| S3 | Red Phone: `canUseFullScreenIntent()` вне Play, звонок поверх блокировки при DND, TTS | naezo | эмулятор; Seeker — люди | M1 |
| S4 | CoinGecko: DEX ID, `search/pools` по символу/префиксу, задержка `liquidity_events`, кредиты WS, лимит `tokens/multi`, ключ `solana` в RWA `platforms`, `include_pnl_details`, supply LP канонических PumpSwap | artem | ключ CoinGecko Analyst (люди) | M0 |
| S5 | CPI свопа из `scry_guard` в PumpSwap `sell` и DAMM v2 `swap` с PDA; Token-2022 минты pump.fun; закрытие wSOL | artem | — | M0 |
| S6 | Кошельки: батч из 2 транзакций, показ `approve` на PDA (Fake Wallet, Seed Vault, Phantom, Solflare) | naezo | эмулятор + Fake Wallet; остальные — люди | M1 |
| S7 | Devnet: пул DAMM v2 с незаблокированной LP, вывод LP, своп через `scry_guard` (`pnpm drill:smoke`) | artem | devnet SOL | M1 |
| S8 | Второй RN root `ScryOverlay` в Expo 58 / RN 0.88, общий рантайм, холодный старт < 300 мс | naezo | эмулятор | M0 |

Прочие `[ПРОВЕРИТЬ]`: версии шаблона — проверяются генерацией в M0; минимальные чаевые Helius Sender —
только mainnet (M2, artem); инцидент ICE (адреса, детали) — S4/`drill-capture find` (artem).
