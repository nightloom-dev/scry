# server: сделки

## Покупка на mainnet через Jupiter (scry-9t0.6)

`POST /v1/trade/quote` с `cluster: 'mainnet'`: покупка токена за SOL с кошелька пользователя через Jupiter Swap API v2.
Код: `apps/server/src/trade/jupiter.ts` (клиент и проверка транзакции), ветка `mainnetQuote` в `trade/routes.ts`.
Тесты: `trade/jupiter.test.ts` (Jupiter за подменным fetch, сеть не трогаем).

### API Jupiter: почему `/build`, а не `/order` (документация прочитана 13.12.2026; сам API не вызывали)
- https://developers.jup.ag/docs/swap , .../swap/order-and-execute , .../swap/build , .../api-reference/swap/build.md. База `https://api.jup.ag/swap/v2`, ключ в заголовке `x-api-key`.
- `/order`: для JupiterZ «there is an additional signer which is the MM», подпись в `/execute`, который мы не зовём (приложение шлёт само): получили бы два подписанта.
- `/build`: «returns raw swap instructions instead of an assembled transaction»; интегратор собирает v0, подписывает, «send through your own RPC or through `/submit`»; Router только Metis, посадка «self-managed». Выбран он.
- `GET /build`: `inputMint`, `outputMint`, `amount`, `taker`, `slippageBps` (`payer` по умолчанию taker, мы его не задаём). Ответ (читаем): `inAmount`, `outAmount`,
  `otherAmountThreshold`, `slippageBps`, `priceImpactPct` (строка, доля: 0.001 = 0,1%, в процентах умножаем на 100), `computeBudgetInstructions`, `setupInstructions`, `swapInstruction`,
  `cleanupInstruction`, `otherInstructions`, `tipInstruction`, `addressesByLookupTableAddress` (таблица: адреса), `blockhashWithMetadata`
  (`blockhash` массив из 32 байт, `lastValidBlockHeight`). Инструкция: `programId`, `accounts[{pubkey,isSigner,isWritable}]`, `data` base64.
- Сервер сам собирает v0-транзакцию: плательщик taker, блокхеш из ответа, порядок: compute budget, setup, swap, cleanup, other, tip; таблицы адресов берёт из ответа (проверяются по цепочке, см. ниже).
- Ошибки: документирован только 400 с телом `{"error": string}`; «No routes found» (нет маршрута или неизвестная DEX). Сравниваем это тело и больше ничего,
  текст не логируем и не отдаём. «Не хватает средств» в `/build` не документировано: его покажет симуляция. Примера тела успеха нет, форму проверяем сами (zod).
- Приоритетная комиссия: в `computeBudgetInstructions` только цена (`SetComputeUnitPrice`, тег 3, u64 LE, микролампорты за единицу); лимит (`SetComputeUnitLimit`, тег 2, u32 LE)
  ставит интегратор. До симуляции лимит из ответа, иначе 200 000 на каждую не-ComputeBudget инструкцию (максимум 1 400 000); цена x лимит не больше `MAX_PRIORITY_FEE_LAMPORTS` = 5 000 000 лампортов, иначе 502.
  Кривая или повторная ComputeBudget-инструкция: 502. Теги сверены с docs.rs и `guard/ix.ts`.
- Размер: собранная транзакция с местом под подписи больше 1232 байт даёт 502.
- `priceImpactPct`: только непустая десятичная строка с конечным числом (отрицательное: документации нет, берём модуль), иначе 502.

### Как отвечает маршрут
- Сумма в SOL или в USD (цена SOL с CoinGecko). Проверка цены SPEC 5.7 через `priceCheck`, как на devnet; вместо доли пула `priceImpactPct` Jupiter. `BLOCK` отдаёт `bundle: null`.
- `verdictLevel`: быстрый вердикт X-Ray, бюджет 2 с; иначе null.
- `guardSupported: false`, `floorPct: null`, в пакете одна транзакция `buy`, кластер `mainnet`. `audit_log` не пишется.
- Без `JUPITER_API_KEY` ответ 501 `mainnet_unsupported`. Выход и гварды на mainnet по-прежнему 501.
- `arm` не null на mainnet: 501 `mainnet_unsupported` (решение лида 13.12).
- Ошибки: документированное «No routes found» 404 `pool_not_found`; mint-аккаунт не принадлежит Token или Token-2022 или короче 82 байт 409 `pool_unsupported` (как на devnet); таймаут, 401/429/5xx, кривой ответ, не наша пара или сумма, проваленная проверка: 502 `swap_unavailable`. Ключ не попадает в ответы и логи.

### Проверка транзакции от Jupiter (`swapTxProblem`)
v0; плательщик равен кошельку запроса; обязательный подписант один; подписей нет (или все нули); после сообщения нет лишних байт; ответ относится к нашей паре и сумме.

### Симуляция перед выдачей (scry-9t0.72, .87)
Правила, допуски и пределы: `server-swapsim.md`.

### tx/confirm
`buy` не «stateful», работает и на mainnet. `fill`, `feeUsd`: `server-trade-fields.md`.

### Лимит котировок на кошелёк (scry-9t0.73)
`POST /v1/trade/quote`: не больше `QUOTES_PER_HOUR` = 240 в окне часа на кошелёк и кластер. Механизм тот же, что у `rl:tip` и `rl:vote`: `hourlyHit` (`api/rate-limit.ts`), ключ `<prefix>rl:quote:<cluster>:<wallet>` (`scry:` по умолчанию), кошелёк из сессии, не из тела. Счёт идёт после проверок тела, 403 и 501, до любого вызова Jupiter, CoinGecko и RPC: отказ ничего не стоит. Превышение: 429 `rate_limited`, `Retry-After` = оставшийся TTL ключа в секундах (не меньше 1).
Число: приложение перезапрашивает котировку раз в срок её жизни (60 с, не чаще 5 с) и через 400 мс после правки суммы (`use-trade.ts`); живой пользователь за час даёт десятки запросов, цикл — сотни за минуту. В SPEC (§9.x, «отдельные квоты на /trade/quote») числа нет.
Redis недоступен: `hourlyHit` бросает, ответ 500 (как у остальных маршрутов, fail closed). `TradeDeps.redis` не задан (тесты других маршрутов): лимита нет; `api/main.ts` его передаёт. Без лимита остаются остальные маршруты `trade/routes.ts` и `exit.ts` (guards/prepare, update, cancel, exit, tx/confirm). Ключ `rl:quote:*` не удаляется `DELETE /v1/me`, истекает сам за час.
