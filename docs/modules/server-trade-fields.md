# server: сделки, поля ADR-0024 (scry-9t0.79)

Код: `apps/server/src/trade/fill.ts`, вызовы в `trade/routes.ts`. Тесты: `fill.test.ts`, `jupiter.test.ts`, `trade.test.ts`.

## `feeUsd` в `POST /v1/trade/quote` («Fee ≈»)
- Лампорты складываются как BigInt, в USD переводятся один раз по референсной цене SOL ответа (`refPrices`); цены нет или bundle нет (`BLOCK`) = `null`.
- mainnet: `NETWORK_FEE_LAMPORTS` (5000, одна подпись) + приоритетная комиссия транзакции, которую отдаём (`JupiterSwap.finalPriorityFee(consumed)`: цена x лимит после симуляции, а если лимит в ответе Jupiter свой, то он; лимит не больше 1 400 000, как в сети) + чаевые Jupiter (`tipInstruction` ответа, `tipOf`), если это обычный перевод System (тег 2, u64 из данных); нечитаемые не добавляем. Запрос `/build` параметров чаевых не задаёт, но если ответ их вернёт, они в `feeUsd`, и они же входят в «потрачено» у `fill`: оба поля согласованы.
- Комиссия маршрута Jupiter в сумму НЕ входит: `/build` не отдаёт её в виде, который можно перевести в лампорты без догадок (читаем только поля из раздела выше, в них комиссии нет). Появится документированное поле, добавим его в `feeLamports`.
- devnet: 5000 на каждую транзакцию bundle (buy, с arm ещё arm); приоритетной комиссии в наших транзакциях нет.

## `fill` в `POST /v1/tx/confirm`
- Только `purpose: buy` и `status: confirmed`; иначе поля нет. Одна дополнительная `getTransaction` (jsonParsed, `confirmed`) через `rpc(cluster)` с теми же бюджетами `timed`.
- `outUi`: балансы токенов кошелька после минус до (`pre/postTokenBalances`, `owner` = кошелёк), по минту суммой по всем токен-счетам, Token и Token-2022 одинаково. Должен вырасти ровно один минт кроме wSOL.
- Потрачено: (лампорты fee payer + лампорты всех токен-счетов кошелька из `preTokenBalances`) до, минус то же после (`postTokenBalances`), минус `meta.fee`, как считает `swapsim.ts`: wrap/unwrap, закрытый существующий wSOL-счёт и новые счета взаимно гасятся. `priceUsd` = потрачено USD / `outUi`; без цены SOL или без положительной траты `null`.
- Цена SOL: тот же кеш, что у котировки (`refPrices(mint)`, ключ `WSOL,mint`), в пределах дедлайна `until` маршрута; не успела: `priceUsd: null`, `outUi` отдаётся.
- `fill: null`: транзакция не читается (нет, ошибка RPC, `err`, fee payer не кошелёк, не вырос ровно один минт).
