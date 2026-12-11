# Long Tail — Solana-хакатон от Coingecko API × Superteam

Собрано 11 Dec 2026 со страниц Superteam Earn и Long Tail Builder Kit.
Полные исходные тексты: [docs/tracks/](docs/tracks/) (по файлу на трек), [docs/builder-kit-KIT.md](docs/builder-kit-KIT.md) (шпаргалка для coding-агентов), [docs/coingecko-docs-index.txt](docs/coingecko-docs-index.txt) (индекс всей документации Coingecko API).

- Страница: https://superteam.fun/earn/hackathon/long-tail
- Builder Kit: https://faint-thicket-5vqq.here.now/
- Telegram билдеров: https://t.me/+uEoXo_kXpe84NjM9
- Форма на бесплатный ключ: https://tally.so/r/4arjxO

## Сроки

| Что | Когда |
|---|---|
| Окно разработки | 1–15 Dec 2026 |
| **Форма на бесплатный Analyst-ключ** | **до 12 Dec, 23:59 UTC** (форма спрашивает профиль на Earn — сначала зарегистрироваться там) |
| **Дедлайн сабмита** | **15 Dec 2026, 23:59:59 UTC** |
| Объявление победителей | 22 Dec |
| Бесплатный ключ работает до | 31 Dec 2026 |

## Призы

Пул $125k+: $31,250 USDC + API-планы на $90,432 + 8 телефонов Seeker. 5 треков × 5 мест = 25 победителей.
USDC получают только места 1–3, в каждом треке одинаково: **$3,000 / $2,000 / $1,250** (итого $6,250 на трек). Остальное — подписки на Coingecko API, в деньги не конвертируются.

| Трек | 1–3 место | 4–5 место | Сабмитов на 11 Dec |
|---|---|---|---|
| Analytics, Data & Media | USDC + 1 год Lite ($5,988) | 1 год Analyst ($1,548) | 408 |
| AI Agents | USDC + 1 год Lite ($5,988) | 1 год Analyst ($1,548) | 510 |
| Consumer Apps | USDC + 1 год Lite ($5,988) | 1 год Analyst ($1,548) | 320 |
| Trading & Financial Markets | USDC + 1 год Lite ($5,988) | 1 год Analyst ($1,548) | 350 |
| Seeker Mobile Apps | USDC + Seeker'ы (3/2/1) + 1 год Analyst | 1 Seeker + 6 мес Analyst | **117** |

Вывод: денежная часть во всех треках одинаковая, а конкурентов в Seeker в 3–4 раза меньше. Но там жёстче требования (нативное Android-приложение + рабочий wallet flow в APK).

Условия призов: места могут остаться невручёнными, если проект не дотягивает. Один проект — один приз. План применяется к аккаунту Coingecko до 15 Jan 2027, email отправить в течение 14 дней после 22 Dec.

## Обязательные условия (все треки)

- Участвуют индивидуально или командой, по всему миру (с учётом списка исключённых стран Coingecko). AI-инструменты можно, но владелец заявки и получатель приза — реальный человек. На Earn у листингов стоит `agentAccess: HUMAN_ONLY`.
- Только новая работа с 1 Dec. Существующий проект — только с новой, чётко отделённой фичей, описанной в README.
- Один проект — один трек. Можно подать разные проекты в разные треки, выиграть максимум один раз на трек.
- **Данные Coingecko API — ядро продукта.** Другие API, данные и инфраструктура разрешены.
- **Обязательно Solana**: onchain-данные Solana, либо подключение кошелька, подпись транзакции, платёж, использование программы (Actions/Blinks тоже считаются).
- Никогда не коммитить API-ключи. Утечка ключа или сфабрикованные результаты — снятие с конкурса. В браузерных приложениях ходить в API через свой сервер/прокси.
- Атрибуция Coingecko везде, где показаны данные: https://brand.coingecko.com/resources/attribution-guide
- Свои скоры, метки и торговые решения — не поля Coingecko, это нужно явно указать в UI.

### Что сдавать

- Ссылка на live-приложение или демо (для агента/бота без UI — ссылка на репо).
- Публичный GitHub-репозиторий.
- Демо-видео до 3 минут (YouTube, Loom или X), доступное по ссылке.
- README: шаги запуска, `.env.example` без ключей, раздел «How Coingecko API is used», раздел «How Solana is used», 2–4 скриншота или GIF, для старого проекта — что сделано с 1 Dec.
- Пост на X с тегами @coingecko_api и @superteam (для Seeker ещё @solanamobile). Это рекомендация, не жёсткое требование.

Вопросы формы сабмита: GitHub, видео, название + однострочный питч, роль Coingecko API, как используется Solana, X-хэндлы команды, фидбек по API (опционально). В Seeker дополнительно: ссылка на APK.

### Не рассматриваются

- Слайды, моки, концепт-видео без рабочего билда.
- Упоминание Coingecko без осмысленного использования API.
- Шаблон, стартер или рецепт из Builder Kit с новым скином.
- Утёкшие ключи, фейковые результаты, один проект в нескольких треках.

## Критерии судейства (общие)

1. **Usefulness**: реальная проблема конкретного пользователя. Будет ли кто-то пользоваться через неделю?
2. **Coingecko data at work**: данные двигают продукт и используются грамотно.
3. **Execution**: работает end to end, судья запускает по README.
4. **Solana integration**: осмысленное использование: onchain-данные, кошельки, платежи, программы, Actions/Blinks.
5. **Design and demo**: понятный UX и внятная история на 3 минуты.

Как выбрать трек (официальное правило): нативное Android-приложение — Seeker; главное в проекте агент — AI Agents; инструмент для трейдинга или управления деньгами, включая ботов, — Trading; люди в основном читают результат — Analytics; люди в основном что-то делают — Consumer.

## Треки

### 1. Analytics, Data & Media

Дашборды, ресёрч-тулы, встраиваемые графики, рассылки, автоотчёты, data stories про Solana. Планка — инсайт: показать, что значат цифры, а не просто цифры.
**Линза:** инсайт оригинальный и точный, будут ли им делиться?
Идеи от организаторов: выживаемость токенов с лаунчпадов (ликвидность через 7/30 дней); трекер ротации нарративов (AI, DePIN, payments, RWA); live-эмбеды графиков для авторов; риск-трекер компаний с криптотрезори (cost basis против рынка); генератор дневного рыночного обзора (видео или X-тред).
FAQ: сдавать нужно инструмент, который делает отчёт или видео, с примером вывода; одноразовая статья не считается. Бэкенд не обязателен: статический сайт с кешированием подходит.
Рецепт-референс: «Tokenized stocks on Solana» (`rwa-analytics`).

### 2. AI Agents

Агенты, которые делают реальную работу на live-данных: ресёрч, мониторинг, решения и действия на Solana. Каждая цифра должна прослеживаться до данных, без выдумок. MCP, Agent Skill, SDK или REST.
**Линза:** действует ли надёжно сам, и обоснованы ли ответы данными?
Идеи: агент due diligence токена (мемо со ссылкой на данные у каждой цифры); агент «почему выросло/упало» (Coin Insights + категории + новые пулы); treasury-агент для Squads multisig (порог runway или концентрации, черновик ребаланса в Squads); скаут новых пулов (фильтры, отсев рисков, дайджест в Telegram/Discord); price check для агентских свопов (плагин Solana Agent Kit или MCP, блокирует своп при большом отклонении от рынка).
FAQ: торговать не обязательно. Агент может двигать средства сам — на ваше усмотрение.
Рецепт-референс: «24/7 market agent» (`market-agent`).

### 3. Consumer Apps

То, чем люди пользуются в обычной жизни: компаньоны кошелька, платёжные флоу, расширения, Blinks, виджеты, боты. Простой интерфейс без жаргона.
**Линза:** сможет ли новичок в крипте пользоваться без помощи?
Идеи: проверка токена перед свопом (Blink, расширение или TG-бот: ликвидность, возраст пула, mint/freeze authority, концентрация холдеров, давление продаж); «плати любым токеном» (Solana Pay, цена в фиате мерчанта, расчёт в USDC); недельный дайджест кошелька (PnL простым языком); налоговый инструмент (цена каждого свопа на момент сделки); приложение для токенизированных акций и RWA.
FAQ: мобильным быть не обязано (нативный Android — в Seeker). Пользователи до сабмита не нужны, ранний фидбек — плюс.
Рецепт-референс: «Wallet interface» (`consumer-wallet`).

### 4. Trading & Financial Markets

Инструменты для трейдеров, LP и трезори: найти, рассчитать размер, исполнить, управлять позициями на Solana. Боты, бэктестеры, риск-дашборды, LP-планировщики, execution-тулы. Можно работать с токенизированными акциями, ETF и сырьём.
**Линза:** цифры верны, риск учтён?
Идеи: DEX-бэктестер без survivorship bias (Coingecko хранит историю умерших пулов, OHLCV с 2021 вплоть до секунд); LP-планировщик для Raydium/Orca/Meteora (fees против IL); монитор funding/basis (перпы против спота); отчёт о качестве исполнения свопов кошелька (скрытая стоимость slippage); трекер премии/дисконта токенизированных активов к референсной цене.
FAQ: mainnet, devnet или paper trading — всё подходит. Профит показывать не нужно.
Рецепт-референс: «Screener with a decision log» (`trading-screener`).

### 5. Seeker Mobile Apps (Solana Mobile)

Нативное Android-приложение для Seeker, которое имеет смысл только на телефоне: камера, NFC, пуши, геолокация, tap to pay. Победители — то, что хочется увидеть в Solana dApp Store завтра.
**Линза:** имеет ли смысл только на телефоне, и работает ли wallet flow, когда судья ставит APK?
Бонусы: SKR, Seeker Genesis Token, готовность к публикации в dApp Store.
Жёсткие требования:
- Старт с официального шаблона: `npx solana-mobile@latest create` (https://templates.solanamobile.com), там уже есть Mobile Wallet Adapter.
- Нативное приложение: Expo, React Native или Kotlin. PWA, Bubblewrap и webshell-обёртки не принимаются.
- Рабочие connect и sign через Mobile Wallet Adapter или Seeker Connect.
- Ключ Coingecko не кладётся в APK: нужен свой прокси или бэкенд.
- Работает на devnet или mainnet.
- Сдать: репо + APK (GitHub release) + видео с wallet flow (можно эмулятор с Fake Wallet).
- Не считаются: заявленные, но отсутствующие в коде интеграции, шаблон без доработки.
Идеи: пуш-алерты по цене, ликвидности или холдерам со свопом в один тап; «сканируй перед покупкой» (камера + QR + проверка безопасности); tap to pay любым токеном (NFC/QR, расчёт в USDC); виджет портфеля на домашнем экране; токенизированные акции в кармане.
FAQ: Seeker не нужен, хватит любого Android или эмулятора с Fake Wallet.

## Тех. часть: Coingecko API

**Доступ (бесплатный ключ хакатона):** Analyst plan (обычно $129/мес): 500k вызовов, 500 RPM, REST + WebSocket (10 сокетов), 100+ эндпоинтов, эксклюзивные: megafilter, top traders, wallet-данные, news/insights. Вебхуков нет: для них писать на support@coingecko.com с темой `[Hackathon] Webhook access`.

- Base URL: `https://pro-api.coingecko.com/api/v3`
- Заголовок: `x-cg-pro-api-key: <key>`, ключ в `.env` как `COINGECKO_API_KEY=`
- SDK: TS `@coingecko/coingecko-typescript` (`new Coingecko({ proAPIKey, environment: "pro" })`), Python `coingecko-sdk` (`Coingecko(pro_api_key=..., environment="pro")`). Имена методов смотреть в блоке SDK Examples на странице эндпоинта.
- Network ID Solana: `solana`. Wrapped SOL: `So11111111111111111111111111111111111111112`. Нативный SOL в balances: `11111111111111111111111111111111`.

Настройка AI-тулов (Claude Code):

```bash
npx skills add coingecko/skills -g -y
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp
npx skills add https://github.com/solana-foundation/solana-dev-skill
claude mcp add --transport http solana-mcp https://mcp.solana.com/mcp
npx skills add solana-mobile/solana-mobile-skills -g -y   # только для Seeker
```

### Ключевые эндпоинты для Solana

| Что | Эндпоинт | План |
|---|---|---|
| Цена, 24h change, ликвидность по адресу | `/onchain/simple/networks/{network}/token_price/{addresses}` | All |
| Имя, лого, GT Score, mint/freeze authority, холдеры | `/onchain/networks/{network}/tokens/{address}/info` | All |
| Маркет-данные токена + топ пулы | `/onchain/networks/{network}/tokens/{address}?include=top_pools` | All |
| До 30 токенов разом (лого, coin ID, топ пул) | `/onchain/networks/{network}/tokens/multi/{addresses}` | All |
| Трендовые и новые пулы | `/onchain/networks/{network}/trending_pools`, `/new_pools` | All |
| Скрининг пулов (ликвидность, объём, возраст, checks) | `/onchain/pools/megafilter` | Analyst+ |
| Свечи пула (от секунд до дней) | `/onchain/networks/{network}/pools/{pool}/ohlcv/{timeframe}` | All |
| Последние сделки | `/onchain/networks/{network}/tokens/{address}/trades` | Paid |
| Топ холдеры / история холдеров | `.../tokens/{address}/top_holders`, `/holders_chart` | Analyst+ |
| Топ трейдеры токена (Beta) | `.../tokens/{address}/top_traders` | Analyst+ |
| PnL кошелька | `/onchain/wallets/{address}/pnl?networks=solana` | Analyst+ |
| Сделки кошелька | `/onchain/networks/solana/wallets/{address}/trades` | Analyst+ |
| Балансы кошелька (топ-50 по стоимости, уже с ценой) | `/onchain/wallets/{address}/balances?networks=solana` | Analyst+ |
| Трансферы кошелька | `/onchain/networks/solana/wallets/{address}/transfers` | Analyst+ |
| Цены и маркет-данные монет | `/simple/price`, `/coins/markets`, `/coins/{id}` | All |
| История цен | `/coins/{id}/market_chart`, `/market_chart/range` | All |
| Тренды, гейнеры/лузеры | `/search/trending`, `/coins/top_gainers_losers` | All / Paid |
| Новости и AI Coin Insights (с `related_coin_ids`) | `/news`, `/insights` | Analyst+ |
| Токенизированные акции, ETF, сырьё | `/rwas/list`, `/rwas/{id}`, `/rwas/{id}/tickers`, `/rwas/{id}/market_chart`, `/rwas/issuers/list`, `/rwas/issuers/{id}` | Varies |
| Капитализация категорий | `/coins/categories` | All |
| Деривативы (funding, OI) | `/derivatives`, `/derivatives/exchanges` | см. доки |
| Публичные трезори компаний | `/companies/public_treasury/{coin_id}` + entity endpoints | см. доки |

Полный список: https://docs.coingecko.com/reference/endpoint-overview. Поиск по докам для агентов: `https://docs.coingecko.com/.well-known/search?q=...`

**WebSocket-каналы:** `C1` цены монет, `G1` onchain-цены токенов, `G2` onchain-сделки, `G3` onchain OHLCV, `G4` новые onchain-токены, `G5` статистика пулов. Стоимость: 0.1 кредита за ответ (REST — 1 за вызов).

**Подводные камни:**
- `no_honeypot` в megafilter не работает на Solana. Вместо него: `checks=good_gt_score` + `mint_authority`, `freeze_authority` и распределение холдеров из Token Info.
- Top traders покрывают только токены, созданные после 1 Sep 2023, без стейблов и wrapped native.
- `value_usd: null` в balances — токен не оценён (часто это look-alike/скам).
- Megafilter не фильтрует по base token (поэтому в рецепте трейдинга отдельная ветка для акций).
- У токенизированных акций mint/freeze authority у эмитента по дизайну, это не красный флаг.

### Рецепты Builder Kit (референсы, не сдавать как есть)

Исходники: https://github.com/cg-growth/content/tree/main/hackathon-kits/long-tail-builder-kit (`site/recipes/<slug>/`, в каждом `xray.json` связывает элементы UI с эндпоинтами).

- `consumer-wallet`: balances (Solana или 13 EVM-сетей) → tokens/multi (лого) → token info (безопасность) → wallet PnL. Токены с ликвидностью пула < $10K не учитываются.
- `market-agent`: balances → news/insights, сматченные по `related_coin_ids` → `market_chart/range` от времени новости до сейчас. Live-режим с ключом Anthropic/OpenAI/OpenRouter/Gemini, tool use, каждая цифра цитирует вызов.
- `trading-screener`: megafilter (`reserve_in_usd_min=50000&h24_volume_usd_min=100000&pool_created_hour_min=24&tx_count_min=500&checks=good_gt_score`) + ветка xStocks → token info + top holders → top traders + их wallet PnL → скор 0–100 → Buy/Watch/Avoid в `decisions.jsonl` → алерт в Telegram. Только paper.
- `rwa-analytics`: доля токенизации из `/coins/categories` против публичных бенчмарков → все эмитенты одной акции через `/rwas/{id}` → Solana-пулы → холдеры и сделки → движения цены при закрытом NYSE → лидерборд эмитентов.

## Поддержка

- Вопросы по хакатону: Telegram-группа билдеров.
- Вопросы по API: AI-ассистент в https://docs.coingecko.com/ или support@coingecko.com.
- Документация Solana Mobile: https://docs.solanamobile.com (MWA, Seeker Connect, Fake Wallet, публикация в dApp Store).
