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

### Симуляция перед выдачей (scry-9t0.72, `trade/swapsim.ts`)
Минимум на выходе: `otherAmountThreshold` («Minimum output amount after slippage», api-reference/swap/build.md; формулы нет). `slippageBps` ответа равен запросу и
`outAmount x (10000 - slippage) / 10000` (вниз) <= порог <= `outAmount`, иначе 502. `outAmount` привязан проверкой цены к CoinGecko.
Дальше транзакцию симулируем на mainnet RPC (`simulateAccounts` из `market.ts`, как devnet-котировка: `sigVerify: false`, `replaceRecentBlockhash: true`, `confirmed`).
Список счетов: кошелёк и все ЗАПИСЫВАЕМЫЕ счета собранного сообщения (статические ключи по заголовку и записываемые адреса lookup-таблиц), без повторов (`claimsOf`). Таблицы адресов из ответа не верим: их адреса читаем с цепочки в том же `getMultipleAccounts`; счета плюс таблицы больше 100 (`MAX_WRITABLE`, лимит RPC) = 502. Таблица должна принадлежать программе Address Lookup Table (`AddressLookupTab1e1111111111111111111111111`: заголовок 56 байт, дальше адреса по 32), и на каждом загруженном индексе (записываемом и только для чтения) адрес цепочки равен адресу ответа; нет таблицы, чужой владелец или индекс за концом = 502.
RPC-вызовов на котировку два, одним раундом: `getMultipleAccounts(список)` (до) и `simulateTransaction` с `accounts` того же списка (после). Таймаут 3 с, повторов нет.
U = токен-счета (Token: ровно 165 байт; Token-2022: от 165, длиннее только с типом 2 в байте 165; состояние не 0), чей owner = кошелёк до или после. Раскладка по документированным смещениям, без нового пакета: mint 0, owner 32, amount 64, delegate 72, state 108, close authority 129.
502 `swap_unavailable` без bundle (в лог только фиксированное слово и имя ошибки), если:
- симуляция вернула ошибку, ответ кривой, нет `unitsConsumed`, любой нужный счёт не разобрать;
- кошелёк после не принадлежит System или имеет данные;
- SOL кошелька плюс lamports его токен-счетов упал больше чем на `inLamports` + 5000 (`NETWORK_FEE_LAMPORTS`) + приоритетная комиссия симулируемой транзакции. Счёт, что был до: `min(после, до)` (закрытый или переданный = 0); новый выходной счёт: `min(после, рента)`, рента = (128 + длина данных) x 6960 (`rentExempt`); любой другой новый: 0. Lamports, запертые в чужом минте, кошельку не засчитываются;
- счёт из U, не wSOL: токенов после меньше, чем до (закрыт или передан = 0); любой счёт из U после: owner не кошелёк, delegate или close authority появились или изменились, delegated amount (u64, смещение 121) вырос (wSOL освобождён только от правила количества);
- ATA кошелька выходного минта (по программе минта, Token или Token-2022) не в U после, с другим минтом, или вырос меньше чем на `minOut`.
Лимит compute units: `finalize(consumed)` = первой инструкцией `SetComputeUnitLimit` = израсходовано x 1,2 (`CU_MARGIN`, вверх, не больше 1 400 000); потолок комиссии считается по этому лимиту (иначе 502);
если лимит есть в ответе, транзакция та же. Обе транзакции собираются одним `assemble` из одного списка инструкций, вторая отличается только этой инструкцией (тест сравнивает их). Повторной симуляции нет.
Без настоящего mainnet RPC (нет `HELIUS_API_KEY` и `SOLANA_RPC_URL`, `hasMainnetRpc`) покупка на mainnet отвечает 501 `mainnet_unsupported`. `SOLANA_RPC_URL` теперь и mainnet-адрес симуляции: devnet-адрес даст 502 на каждую покупку.
Худший убыток чужому за транзакцию: не более `inLamports` + 5000 + приоритетная комиссия (до 0,005 SOL) SOL, и только вместе с получением `minOut` токенов; токены кошелька (кроме wSOL) и права на его токен-счета уйти не могут.
Остаток: «до» читается отдельным вызовом, возможно из другого слота; оценка приоритетной комиссии может отличаться от рантайма в пределах потолка; записываемые счета не из U (stake кошелька, NFT) не проверяются; вне записываемых счетов ничего не меняется.

### tx/confirm
`buy` не «stateful»: маршрут читает только статус подписи через `rpc(cluster)`, поэтому для mainnet работает без изменений. Поле `fill` не заполняется.
