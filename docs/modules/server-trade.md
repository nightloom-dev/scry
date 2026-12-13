# server: сделки

## Покупка на mainnet через Jupiter (scry-9t0.6)

`POST /v1/trade/quote` с `cluster: 'mainnet'`: покупка токена за SOL с кошелька пользователя через Jupiter Swap API v2.
Код: `apps/server/src/trade/jupiter.ts` (клиент и проверка транзакции), ветка `mainnetQuote` в `trade/routes.ts`.
Тесты: `trade/jupiter.test.ts` (Jupiter за подменным fetch, сеть не трогаем).

### API Jupiter: почему `/build`, а не `/order` (документация прочитана 13.12.2026; сам API не вызывали)
- Обзор https://developers.jup.ag/docs/swap ; `/order` и `/execute`: https://developers.jup.ag/docs/swap/order-and-execute ;
  `/build`: https://developers.jup.ag/docs/swap/build и https://developers.jup.ag/docs/api-reference/swap/build.md
- База `https://api.jup.ag/swap/v2`, ключ в заголовке `x-api-key`.
- Про `/order`: «Jupiter handles transaction landing for you via `/order` + `/execute`»; для маршрута JupiterZ «there is an additional signer which is the MM»,
  подпись добавляется в `/execute`; на JupiterZ комиссию платит маркет-мейкер (газлесс). Про самостоятельную отправку `/order`-транзакции через свой RPC
  документация молчит. Мы `/execute` не зовём (приложение подписывает и шлёт само), так что RFQ-победитель дал бы транзакцию с двумя подписантами.
- Про `/build`: «returns raw swap instructions instead of an assembled transaction»; шаги интегратора: собрать v0, подписать, «send through your own RPC
  or through `/submit`»; таблица: Router (`/build`) только Metis, посадка «self-managed». Значит `/build` и есть документированный путь для сборки на сервере и отправки пользователем. Выбран он.
- `GET /build`: `inputMint`, `outputMint`, `amount`, `taker`, `slippageBps` (`payer` по умолчанию taker, мы его не задаём). Ответ (читаем): `inAmount`, `outAmount`,
  `priceImpactPct` (строка, доля: 0.001 = 0,1%, в процентах умножаем на 100), `computeBudgetInstructions`, `setupInstructions`, `swapInstruction`,
  `cleanupInstruction`, `otherInstructions`, `tipInstruction`, `addressesByLookupTableAddress` (таблица: адреса), `blockhashWithMetadata`
  (`blockhash` массив из 32 байт, `lastValidBlockHeight`). Инструкция: `programId`, `accounts[{pubkey,isSigner,isWritable}]`, `data` base64.
- Сервер сам собирает v0-транзакцию: плательщик taker, блокхеш из ответа, порядок: compute budget, setup, swap, cleanup, other, tip; таблицы адресов подставляет из ответа (RPC для них не нужен).
- Ошибки: документирован только 400 с телом `{"error": string}`; «No routes found» (нет маршрута или неизвестная DEX). Сравниваем это тело и больше ничего,
  текст не логируем и не отдаём. Документированного «у taker не хватает средств» в `/build` нет (оно было в `errorCode` у `/order`), поэтому 409 `insufficient_funds` убран:
  нехватку средств покажет симуляция (scry-9t0.72). Кода ошибки и пример тела успеха в документации нет, форму ответа проверяем сами (zod).
- Приоритетная комиссия: Jupiter отдаёт в `computeBudgetInstructions` только цену (`SetComputeUnitPrice`, тег 3, u64 LE, микролампорты за единицу);
  лимит (`SetComputeUnitLimit`, тег 2, u32 LE) ставит интегратор после симуляции. Симуляции пока нет (scry-9t0.72, она же задаст лимит), поэтому лимит compute units
  мы не ставим и инструкции не меняем. Верхняя граница худшего случая: цена x лимит (из ответа, иначе 200 000 на каждую не-ComputeBudget инструкцию, максимум 1 400 000)
  не больше `MAX_PRIORITY_FEE_LAMPORTS` = 5 000 000 лампортов, иначе 502. Кривая или повторная ComputeBudget-инструкция тоже 502.
  Раскладку (теги 1..4, u32/u64) сверили с docs.rs `ComputeBudgetInstruction` (порядок вариантов; номера тегов там прямо не названы, совпадают с кодом keeper в `guard/ix.ts`); 200 000 и 1 400 000 там не названы.
- Размер: собранная транзакция с местом под подписи больше 1232 байт (`isTransactionWithinSizeLimit` из kit) даёт 502.
- `priceImpactPct`: только непустая десятичная строка с конечным числом; про отрицательное значение в `/build` документация молчит, берём модуль (знак не может снизить влияние). Иначе 502.

### Как отвечает маршрут
- Сумма в SOL или в USD (по цене SOL с CoinGecko, как на devnet). Проверка цены SPEC 5.7 через общий `priceCheck`: те же пороги и причины;
  доли пула нет (пула нет), вместо неё работает `priceImpactPct` Jupiter. `BLOCK` отдаёт `bundle: null`, как на devnet.
- `verdictLevel`: быстрый вердикт X-Ray (`fetchFastSources` + `buildXray`, те же ключи кэша CoinGecko), бюджет 2 с; не успели или нет `cg`: null.
- `guardSupported: false`, `floorPct: null`, в пакете одна транзакция `buy`, кластер `mainnet`. Строк в `audit_log` mainnet-котировка не пишет (на devnet они только у взвода).
- Без `JUPITER_API_KEY` (только env, `infra/.env.example`) ответ 501 `mainnet_unsupported`, как раньше. Выход (`exit/prepare`) и гварды на mainnet по-прежнему 501.
- `arm` не null на mainnet: 501 `mainnet_unsupported` (тот же код, что у гвардов и выхода на mainnet; решение лида 13.12).
- Ошибки: документированное «No routes found» 404 `pool_not_found`; mint-аккаунт не принадлежит Token или Token-2022 или короче 82 байт 409 `pool_unsupported` (как на devnet); таймаут, 401/429/5xx,
  кривой ответ, не наша пара или сумма, не прошедшая проверку транзакция 502 `swap_unavailable`. Ключ не попадает ни в ответы, ни в логи (пишем только вид ошибки).

### Проверка транзакции от Jupiter (`swapTxProblem`)
Раскодируется как версионная v0 (транзакцию собираем мы, проверка ловит и чужого подписанта в инструкциях Jupiter); первый аккаунт (плательщик) равен кошельку из запроса; обязательный подписант один; подписей нет (или все нули).
Проверяем также, что ответ относится к нашей паре и сумме (`inputMint`, `outputMint`, `inAmount`).
Не проверяем: программы в инструкциях, куда уходят токены и SOL, блокхеш, симуляцию (scry-9t0.72), содержимое таблиц адресов. Лишние байты после сообщения отклоняются (длина пере-кодированного сообщения должна совпасть).

### tx/confirm
`buy` не «stateful»: маршрут читает только статус подписи через `rpc(cluster)`, поэтому для mainnet работает без изменений. Поле `fill` не заполняется.
