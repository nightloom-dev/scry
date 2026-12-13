# server: Discover и RWA, живые ответы CoinGecko

Правки по спайку S4 (`docs/spikes/S4.md`): парсеры сверены с живыми ответами.

- Megafilter (все ленты Discover): запрос всегда с `include=base_token,quote_token,dex`. Без него в ответе нет `included`, и у карточек нет имени и логотипа.
- Лента `stocks` (`quote_token_preset=rwa_stock`): акция это КОТИРУЕМЫЙ токен пула, база обычно мемкоин. `cg/parse.ts` `parsePools(doc, valid, side)`: для `stocks` читается `side='quote'` (решение по ленте, не по списку mint). Цена карточки `quote_token_price_usd`; `change24hPct` там `null`: 24-часовое изменение пула относится к базовому токену, у акции своего в этом ответе нет.
- Остальные ленты читают базовый токен, как раньше.
- `ENRICH_MAX_MINTS` = 50 (живой лимит `tokens/multi`; 80 адресов дают 400). `MULTI_BATCH` в `xray/rules.config.ts` остался 30 (вне задачи).
- RWA, `xray/rwa.ts`: эмитент токена из `issuer_details.name`, иначе `issuer_details.id`, иначе пусто (раньше попадало название токена). График читается из `tokenized_prices`; старый ключ `prices` больше не читается. Адрес Solana: `platforms.solana` (как было, проверено живым ответом).
- Поля, которых нет в живом ответе: `change24hPct` у карточки акции (см. выше).
