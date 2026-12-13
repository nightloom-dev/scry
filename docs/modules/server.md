# Модуль server

- Владелец: artem (см. OWNERS)
- Пути: `apps/server/`
- Контракты: `@scry/shared` (DTO API v1); IDL `scry_guard` (с модулем `guard`)
- Связанные ADR: ADR-0003

## Назначение

Поток C. Процессы `api` (Fastify, HTTP/WS v1) и `worker` (stream-hub, detector, keeper, notifier,
drill, jobs). SPEC: §5 (395–647), §7 (783–852), §8.2–8.4 (869–914), §9 (918–955), §10 (959–986).

## Публичный API

HTTP/WS API v1 — таблица §5.2 (406–445); все ответы по схемам `@scry/shared`, ошибки
`{ error: { code, message } }`. Публичная страница квитанции `GET /r/{hash}`. FCM `type=alarm|widget`.

## Зависит от

CoinGecko Pro (`COINGECKO_API_KEY`), Helius (mainnet + devnet), Jupiter v2, Firebase service account,
Postgres 16, Redis 7, программа `scry_guard`, ключи KEEPER/DRILL_AUTHORITY/RECEIPT_SIGNING (§5.9.2).

## Заметки для воркера

Раскладка §3.2: `src/api`, `src/cg`, `src/solana`, `src/xray`, `src/worker`. Ключи только в `.env`
сервера; мобильному — прокси. Мобильная половина ждёт в первую очередь: `auth/install`, SIWS,
`resolve`, `xray/token` (+deep), `trade/quote`, `guards/*`, `tx/confirm`, `devices`, `drill/*`.

## Тесты

`pnpm exec vitest run --project @scry/server`. Юнит-тестам ничего не нужно. Интеграционные тесты (миграции, `/health`
на реальных сервисах) пропускаются, пока не заданы обе переменные; каждый прогон работает в одноразовой базе и удаляет её:

```bash
export SCRY_TEST_DATABASE_URL=postgres://scry:scry@127.0.0.1:55432/scry_test SCRY_TEST_REDIS_URL=redis://127.0.0.1:56379
```

Локальный запуск: `pnpm --filter @scry/server api` (нужны `DATABASE_URL`, `REDIS_URL`; `PORT` по умолчанию 8787).
Миграции: правим `src/db/schema.ts`, затем `pnpm --filter @scry/server db:generate`.

RPC-прокси `POST /v1/rpc/:cluster`: `HELIUS_API_KEY`, `HELIUS_MAINNET_URL`, `HELIUS_DEVNET_URL` (URL по умолчанию — хосты Helius); без ключа маршрут отвечает 503.

Торговля и Guard (devnet, DAMM v2): `POST /v1/trade/quote`, `/v1/guards/*`, `GET /v1/guards`, `POST /v1/tx/confirm`. Сервер ничего не подписывает: все транзакции — неподписанные v0. `mainnet` в `trade/quote` отвечает 501 `mainnet_unsupported` (Jupiter — scry-9t0.6). Инструкции `scry_guard` собираются из `programs/scry-guard/idl/scry_guard.json` (после смены программы: `anchor build` и копия `target/idl/scry_guard.json` туда). Пул токена: таблица `drills` (`drill_mint` → `drill_pool`), иначе env `DEVNET_DAMM_POOLS` (JSON `{"<mint>":"<pool>"}`). Env `SCRY_GUARD_PROGRAM_ID` — необязательный, по умолчанию адрес из IDL. Состояние взвода в `watches`; параметры подготовленных arm/update лежат в `audit_log` (`guard.arm.prepare`, `guard.update.prepare`) до подтверждения подписи.

Дедлайны и коды торговли: каждый RPC-вызов сервера ограничен 3 с (`RPC_BUDGET_MS`) и не больше остатка общего дедлайна запроса. `POST /v1/tx/confirm` для любого `purpose` (`arm`, `update`, `cancel`, `exit`, `tip`): опрос подписи до 20 с (`CONFIRM_WAIT_MS`) плюс 3 с на последний вызов и всё, что идёт после подтверждения (`CONFIRM_GRACE_MS`), итого ответ не позже ~23 с; зависший узел даёт 502 `rpc_unavailable`. `POST /v1/exit/prepare`: весь запрос в пределах `EXIT_DEADLINE_MS` (20 с), каждый вызов (RPC и цена CoinGecko) ограничен остатком; в `target: all` непродаваемые позиции пропускаются с одной строкой в логе (поля в контракте нет, `scry-9t0.42`). Новые коды: 409 `cluster_mismatch` (кластер запроса не совпадает с кластером записи; раньше `guard_account_mismatch`, он остался только для несовпадения аккаунта Guard) и 400 `amount_too_small` (сумма продажи после округления выплаты равна 0; `no_liquidity` 409 — только пул без ликвидности). Подтверждённый выход инцидента закрывает его, только если баланс токена у владельца равен нулю; нет mint или токен-аккаунта — это нулевой баланс.

## Устройства, инциденты, пуши (scry-0ow.37)

- `installs.wallet` — сверх SPEC §10: кошелёк, с которым установка прошла SIWS verify (последний вошедший владеет установкой). Устройство и ack привязываются к кошельку только через `installs` в момент использования; `devices.wallet` не заполняется.
- `FCM_SERVICE_ACCOUNT` — JSON сервис-аккаунта строкой, необязателен. Нет или битый: worker пишет в лог только имя ошибки и работает без отправки пушей.
- `createIncident` (`src/incidents/notifier.ts`) — единственный писатель `incidents`: инцидент, событие `signal` и (при `ring`) событие `call` одной транзакцией, пуш после коммита. Тревога без ack 45 с — `missed`; уровень 3 без исполнения повторно звонит через 2 мин, не более 2 повторов (`sweepMissed`, `sweepRepeats` в worker).
- `incidents.last_ring_at` и `incidents.ring_count` — сверх SPEC §10: состояние звонка живёт в строке (события — только журнал). `sweepMissed`: `call_status = 'pending' and last_ring_at <= now - 45 с`; `sweepRepeats`: в одном UPDATE ставит `pending`, `last_ring_at = now`, `ring_count + 1`, пока `ring_count < 1 + MAX_REPEATS`. Инцидент без звонка (`ring = false`) имеет `last_ring_at = null` и в API `call: null`.
- Контракт для детектора (scry-0ow.38): повторные звонки прекращает ack пользователя (ответ или отбой), а со стороны детектора — только понижение `incidents.level`, выставленный `resolved_at` или привязанное исполнение (`execution_id`); других причин остановки нет.
- Порядок: `incident_events.seq` (bigint identity, миграция 0005) — порядок вставки; лента `GET /v1/incidents/{id}` и выбор «последнего push» сортируют по `ts`, затем `seq`; список `GET /v1/incidents` — по `started_at desc`, затем `id desc`.

## Детектор (scry-0ow.38)

- `src/detector/`: `detector.config.ts` (все пороги §7.3, окно дедупликации, матрица §7.4, `AUTO_EXIT_RING_BUDGET_MS`, интервалы worker), `engine.ts` (чистый движок S1–S8), `escalation.ts` (матрица × режим watch, `AlarmBook`), `detector.ts` (инцидент, звонок, хук `autoExit`), `replay.ts` (drill pack: `manifest.json` с sha256 + сырые ответы CoinGecko), `fixtures/synthetic-*` (СИНТЕТИЧЕСКИЕ пакеты для тестов, не записи; `synthetic-borderline` едва пересекает пороги S1/S3/S5).
- Движок считает по самому новому времени, которое видел; событие старше окна своего сигнала (атрибуция CoinGecko приходит со старыми временами блоков) отбрасывается при поступлении. `ago` не бывает отрицательным.
- Авто-выход: детектор вызывает внедрённую `autoExit({incidentId, watchId})` и ждёт не дольше `AUTO_EXIT_RING_BUDGET_MS` (4 с). Успел `executed` → звонок `auto_executed`; `manual` или reject (`internal_error`) → `manual_needed` с причиной; не успел → звонок `manual_needed` с текстом «авто-выход идёт, можно выйти и вручную», а позднее `executed` → один повторный `AlarmPush` `auto_executed` для того же инцидента (сохранённый push в событии `call` обновляется, нового звонка нет); позднее `manual` — ничего. Без хука — `manual`.
- Кто что пишет. Детектор: `incidents` (строка, уровень, сигналы, заголовок), события `signal` и `call` (`event.call.ring`), состояние звонка (`call_status`, `last_ring_at`, `ring_count`), push. Keeper (scry-0ow.61) — единственный писатель `executions`, `incidents.execution_id`, `incidents.saved_usd_est`, статуса watch и события `tx` `event.auto_exit {sec}`. Результат хука: `{status:'executed', stage, signature, executionId, amountOut: bigint|null, latencyMs, savedUsdEst: number|null} | {status:'manual', reason}`.
- Push уходит только для звонка (`call`, `call_autoexit`): нативная служба приложения показывает полноэкранный звонок на любой `type=alarm`, а уведомления без звонка в контракте нет. `silent` и `headsup` пишутся в инцидент (приложение читает список) без push; добавить push позже — одна строка в `PUSH_ACTIONS`.
- Один открытый инцидент на watch: частичный уникальный индекс `incidents_open_watch_uq` (миграция 0004); устаревший (нет активности ≥ 10 мин) закрывается (`resolved_at`) перед открытием следующего. После рестарта открытый инцидент и дедупликация поднимаются из БД (`last_ring_at`, события `signal`): повторного звонка по тому же (watch, сигнал) нет. Перед звонком строка watch перечитывается: отменённый или исполненный watch не звонит.
- `insider_sets.meta` (миграция 0004): `{creator, creatorBalance, topHolders, supply, snapshotAt}` для восстановления после рестарта; миграция 0004 перед уникальным индексом закрывает все открытые инциденты watch, кроме новейшего.
- Сделки: событие `trade` несёт `sig` (подпись транзакции; on-chain и CoinGecko). Движок игнорирует подпись, которую уже держит, пока запись живёт в своём окне (24 ч для создателя); `Seen` в worker — только дешёвый первый фильтр, подпись попадает в него после успешного `ingest`, `getTransaction` с пустым ответом повторяется один раз (`TX_RETRY_MS`).
- Правило создателя (S3): продажи за окно / позиция в начале окна = баланс из снимка + продажи создателя за окно, сделанные до `snapshotAt`. Снимок обновляется каждые 30 мин и уже учитывает более ранние продажи.
- Резервы: оба vault одного слота выходят вместе или через `PAIR_DELAY_MS` после первого уведомления; более поздний слот не сбрасывает ранний. Vault перечитываются при каждом открытии WebSocket (и первом). Время события никогда не в будущем: время блока ограничено локальными часами.
- Закрытие инцидента (`resolved_at`; нового вида события нет): (1) keeper при `executed` ставит `resolved_at` в той же транзакции, что и `execution_id` (порядок блокировок `watches`, затем `incidents`); (2) отмена или закрытие watch (`cancelIfClosed` в `trade/watches.ts`, единственное место перевода в `CANCELLED`) закрывает его открытый инцидент в той же транзакции, исполнение в пути не трогается; (3) тишина: под блокировкой строки в `openOrJoinIncident`, если у инцидента нет исполнения (ни завершённого, ни в пути) и последний сигнал и последний звонок старше `INCIDENT_QUIET_MS` (6 ч), он закрывается и открывается новый; (4) ручной выход с нулевым остатком (`settleExit`). `finalize` keeper на уже закрытом инциденте записывает исполнение и не открывает его заново. Сигнал по watch в `EXECUTED`/`CANCELLED` не открывает инцидент и не записывается (`openOrJoinIncident` читает строку watch `FOR SHARE` до инцидента: порядок `watches`, затем `incidents`; запись keeper или отмены держит её до коммита, так что сигнал после неё видит итоговый статус). Инцидент, по которому авто-выход не удался и который молчит 6 ч, закрывается как `resolved`, новый сигнал открывает новый инцидент. Статус в API: есть `execution_id` — всегда `auto_executed` (закрыт или нет); `resolved` — закрыт без исполнения; иначе `manual_needed`.
- Инциденты: сигнал присоединяется к открытому (решает база, строка читается `FOR UPDATE`). Звонок занимается одним оператором (`claimRing`: не resolved, нет execution, ещё не звонил / ранг действия выше / прошлый звонок старше `DEDUPE_MS`); пуш и хук вызывает только победитель. `silent`/`headsup` не пушатся (`PUSH_ACTIONS`, место для `NoticePush`, ADR-0022).
- Тревога принадлежит сигналу, который сработал сейчас: действие считается по уровню этого сигнала (`decideAction(s.level, ...)`), в пуше его уровень и его тексты; уровень строки инцидента — максимум для показа, действие по нему не решается, памяти процесса о прошлых сигналах нет. `claimRing` хранит ранг и уровень последнего занятого звонка (`signals.ring`, `signals.ringLevel`, перезапись) и обнуляет счёт повторов (`signals.repeats`): после каждого занятого звонка уровня 3 `sweepRepeats` даёт до `MAX_REPEATS` повторов.
- Сделки CoinGecko без `tx_hash` пропускаются (одна debug-строка на пачку): составной ключ не совпал бы с on-chain подписью. Подписи в движке чистятся не чаще раза в 30 с времени событий (или при размере > `SIG_MAX`) и живут: 24 ч для создателя и insider set, окно S3 для остальных.
- Прочтения спеки (константы в `detector.config.ts`): S3 L3 — не менее 3 разных инсайдеров, у каждого продажи не меньше `S3_MIN_INSIDER_SALE_SHARE` (0.5%) котируемого резерва (без объёмного порога; без USD-резерва — та же доля предложения); создатель — нарастающим итогом за `S3_CREATOR_WINDOW_MS` (24 ч) против позиции из снимка insider set; S5, S8 и ценовая часть S4 меряются от цены в начале окна, не от пика; S7 L3 — более 3% на `S7_L3_CONFIRM_SAMPLES` (2) подряд идущих замерах, L2 — более 1% на каждом замере за 5 мин; решение A-4: авто-выход только на L3 (`COMBAT_EXECUTES_AT_L2 = false`). Тексты пока английские (локаль устройства — отдельная задача).
- `src/worker/`: `leader.ts` (Redis leader-lock: детектор, потоки, задачи и sweeps звонков — только у лидера), `stream-hub.ts`, `pool-feed.ts`, `cgjobs.ts` (атрибуция P0, insider set P3 раз в 30 мин, опрос цен P2 раз в 30 с), `watchlist.ts`. WebSocket-адрес берётся из конфига RPC (`clusterWsUrl`), новых переменных нет.

## Удаление данных: `DELETE /v1/me` (scry-9t0.48, SPEC §11.3)

Ответ `200 {"ok":true}` (контракт `Ok`). Код: `src/auth/delete-me.ts`, маршрут в `src/auth/index.ts`. Порядок: маркер в Redis, затем одна транзакция БД в порядке FK, затем чистка ключей Redis. Redis недоступен для маркера: 503 `unavailable`, ничего не удалено. Сбой транзакции: откат, маркер снимается, 500 `internal`. **Сервер не трогает сеть: взведённый Guard остаётся в сети, отменить его может только пользователь.**

- Удаляются: `executions`, `incident_events`, `incidents`, `watches` (по `watch_id` кошелька); `devices` (токены FCM; по `installs` кошелька); `sessions` (refresh-токены); `sgt_claims`; `xray_views` по SGT-минтам кошелька и по `unweighted:<wallet>`; `votes` (реальные и `unweighted:<wallet>`); `receipts`; `drills`; `skr_payments`; `entitlements`; `users`.
- Отвязываются: `installs.wallet` → null (строка и install-токен остаются: приложение регистрирует установку один раз, и новый вход через SIWS на том же токене работает).
- Обезличиваются: `tips.from_wallet` и `tips.to_wallet` кошелька → `deleted` (строка — запись и другого пользователя, остаётся; чаевые между двумя удалёнными кошельками удаляются); `audit_log`: `wallet` и `data` → null (в `data` Guard-id, производные от кошелька). Строки без кошелька `keeper.saved` (`incidentId`) и `keeper.backfill` (`signature`) находятся по id инцидентов и подписям исполнений кошелька, у них `data` → null; `keeper.send` имеет `wallet`.
- Остаются без привязки к кошельку: `token_index`, `rwa_mints`, `xray_verdicts`, `insider_sets`, `credits_usage`. `tips.vote_ref` может указывать на удалённый флаг (id, не кошелёк).
- Токены: refresh-токены — строки `sessions` удалены. Access JWT без состояния: в Redis `<prefix>deleted:<sha256(wallet)>` = время удаления (TTL 16 мин); `jwtAuth` отклоняет токен с `iat` не позже этого времени (токен без `iat` — тоже). Ошибка чтения Redis или мусорное значение: запрос проходит (fail open, одна строка warn без кошелька), не 401. `DELETE /v1/me` со старым токеном после удаления отвечает 200 и ничего не делает, в том числе после повторного входа. `issue()` ставит `iat = max(now, marker + 1)`, поэтому вход в ту же секунду работает.
- Redis: `<prefix>rl:vote:unweighted:<wallet>` и `<prefix>rl:vote:<sgt_mint>` по SGT кошелька удаляются; `<prefix>rl:tip:<wallet>` тоже; `siws:<nonce>` и `rl:install:<ip>` кошелька не содержат и истекают сами.
- Маркер пишется до транзакции. `DELETE /v1/me` с токеном не новее маркера отвечает 200 без удаления, только если аккаунта нет или `users.created_at` не раньше начала секунды маркера (пользователь вернулся); иначе прошлое удаление не дошло до конца и выполняется заново. Маркер никогда не опережает часы и не старше `iat` вызывающего токена: если `iat` в текущей секунде, вызов ждёт до 2 с.
- Цена fail open: пока Redis недоступен, старый access-токен удалённого кошелька работает до 15 минут и может создавать строки.
- Известный предел: запрос того же кошелька, прошедший проверку до фиксации удаления, может записать строку после неё; удаление, встретившее параллельную запись в те же строки, может ответить 500 без изменений, повтор проходит.

## Подтверждение флагов и SKR (scry-9t0.4)

- `confirmFlags` (`src/radar/confirm.ts`, интервал `CONFIRM_INTERVAL_MS` = 15 мин; в worker подключает отдельная задача): открытый флаг = голос `danger` реального SGT, не подтверждён, моложе 24 ч. За проход берутся уникальные токены открытых флагов, новые флаги первыми, не больше `CONFIRM_MAX_MINTS` = 120 (в лог один раз, если что-то отрезано); оцениваются все открытые флаги выбранных токенов. Baseline голоса (`votes.price_at_vote`, `votes.liquidity_at_vote`) пишет `POST /v1/radar/votes` свежим чтением без кэша; при сбое пусто и baseline = первое чтение задачи; каждый повторный голос сбрасывает baseline и окно 24 ч.
- Правила (отклонение от SPEC 9.4, где `liquidity_events`: таблицы нет, пул токена не известен): цена упала на ≥ 70% от цены голоса; либо вывод ≥ 30% ликвидности, где считается только часть, которую не объясняет цена: `10000*r1^2*p0 <= (100-30)^2*r0^2*p1` (r — USD-резерв токена из `tokens/multi`, p — цена; в constant-product пуле резерв без вывода движется как sqrt(цены)). Правило ликвидности пропускается, если цена нулевая или неизвестна. Известные ошибки: пулы, чья стоимость движется линейно с ценой (вывод будет занижен или завышен); движение USD-цены котируемого актива. Стоимость прохода в CoinGecko (P3): `ceil(токенов/30)` вызовов `tokens/multi`, не больше 4 (1 флаг — 1, 10 — 1, 100 — 4).
- `votes.id` — публичный id флага (`flagId`, ADR-0011); `savingFlagIds` в сводке радара — до 5 последних подтверждённых.
- `POST /v1/skr/tip/prepare` — неподписанный v0: ATA автора (idempotent), `transfer_checked` минта SKR, memo `scry:tip:<flagId>`; 10/50/100 SKR. Отказы: `flag_not_found` 404, `flag_not_confirmed` 409, `own_flag` 403, `author_unknown` 409, `skr_unavailable` 503.
- Проверка чаевых — `POST /v1/tx/confirm` с `purpose: 'tip'`, `refId` = flagId: после подтверждения подписи сервер читает транзакцию (`getTransaction`, jsonParsed) и пишет `tips` только если флаг существует и не принадлежит вызывающему (подтверждённость проверяет только prepare) и в ней ровно один `transferChecked` минта SKR от кошелька вызывающего на ATA автора суммой 10/50/100 SKR и ровно одно memo `scry:tip:<flagId>`; иначе 409 `tip_mismatch`, ничего не записано. Повтор подписи — 200 без новой строки.
- `GET /v1/skr/status`: баланс по ATA, `staked` = null, premium по SGT (`sgt`) или по балансу ≥ `SKR_PREMIUM_MIN` (`skr`); `paid` ждёт покупку. Лимиты SPEC 9.5.
- Env: `SKR_MINT` (по умолчанию адрес из SPEC 9.5), `SKR_CLUSTER` (по умолчанию `mainnet`), `SKR_PREMIUM_MIN` (целые SKR; пусто = без премиума по балансу).

## Keeper (scry-0ow.61)
`src/keeper/`: `createKeeper(deps).autoExit({ incidentId, watchId })` (SPEC 7.5): симуляция `execute(A)`, при отказе и включённой Ступени B — `execute(B)` с `min_out_b` = оценка × 0.85; иначе `manual` с причиной. Ключ — файл по пути `KEEPER_KEYPAIR (путь к файлу)`, читает только worker (`loadKeeperSigner`); без ключа всегда `manual`/`keeper_not_configured`. Одна отправка на watch: строка `executions` (`sent`) пишется до отправки под advisory-локом, неподтверждённая решается по подписи, не переотправляется. `refreshSaved` (§7.6) вызывается циклом worker примерно раз в минуту. PumpSwap не поддержан: нет правила вывода аккаунтов #22/#23 (S5).
Контракт вызывающего: не ждать `autoExit` внутри транзакции, которая трогала строку инцидента (keeper обновляет её сам, ожидание блокировки ограничено).
При ответе `execution_in_progress` или `execution_pending` вызвать `autoExit` снова: повторная отправка исключена.

## Сборка worker (scry-0ow.64)
- `src/worker/compose.ts` (`composeWorker`) собирает `Detector` с keeper за ним (`withRetry(keeper.autoExit)` из `src/keeper/retry.ts`: при `execution_in_progress` / `execution_pending` повтор каждые 500 мс, не дольше `KEEPER_CONFIRM_WAIT_MS` + 5 с, не бросает) и периодические задачи лидера: `refreshSaved` раз в минуту, `confirmFlags` каждые `CONFIRM_INTERVAL_MS`, heartbeat. `worker/main.ts` создаёт соединения, ключ и вызывает `composeWorker`; `startJobs` — в `lead()`, `stopJobs` — в `lose()`. Метрики keeper (`keeper_decision_to_confirm_ms`) идут в тот же `Metrics`, что и у детектора. Упавшая задача пишет warn и не останавливает остальные.
- Ключ keeper: файл по пути `KEEPER_KEYPAIR`, читается один раз при старте worker. Нет переменной или файл нечитаем (в лог только имя переменной) — детектор работает, каждый авто-выход отвечает `manual`.
- Heartbeat: ключ Redis `scry:worker:heartbeat` = ISO-время, пишет только лидер раз в 30 с (и сразу при старте), TTL 90 с, то есть «детектор работает». `GET /v1/guards` отдаёт его как `heartbeatAt`; ключа нет или Redis недоступен — `null`.
- keeper: `finalize` обновляет `watches` раньше `incidents` (порядок `settleExit`), код 40P01 (deadlock) отвечает как блокировка: `manual` / `execution_in_progress`, вызывающий повторяет. Строка `executions` удалена во время исполнения (удаление аккаунта) — `manual` / `execution_removed`, без ошибки в логе.
- Новых переменных нет: `KEEPER_KEYPAIR` уже в `.env.example`.
