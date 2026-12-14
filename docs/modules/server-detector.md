# server: детектор, живые ответы CoinGecko

Правки по спайку S4 (scry-0ow.73).

- Resolve: адрес без аккаунта on-chain считается кошельком, если `balances` (живой ответ: `data` — объект, `attributes.balances`) содержит ненулевой баланс; разбор тот же `parseBalances`, что у X-Ray. `MULTI_BATCH` = 50 (лимит `tokens/multi`).
- Supply insider set: в `/info` его нет. Берётся из `top_holders` (уже запрашивается): `amount * 100 / percentage` по строке с наибольшим процентом. Единицы те же (нормированные), что у `amount` держателей и `token_balance` трейдеров. Лишних вызовов нет.
- `liquidity_events` отвечает 400 для pump-fun, DLMM, DBC, LaunchLab: пул запоминается до перезапуска процесса (`noLiquidity` в `worker/cgjobs.ts`), повторных вызовов нет, ошибки в лог не идут, источник не считается упавшим. Ответы 5xx и таймауты не запоминаются. Клиент `cg/client.ts` списывает кредит за любую HTTP-попытку, в том числе 4xx (консервативно), поэтому запоминание экономит кредит.
- `INSIDER_SET_MS` 60 минут (было 30): 50 Guard x 4 вызова x 24 = 4 800 кредитов в сутки (было 9 600). TTL кэша (до 5 мин) короче интервала и не помогает; поднимать его до интервала не нужно.
- `CG_DAILY_CREDIT_BUDGET` по умолчанию 16 000 (500 000 за 31 день). `POLL_MS` остаётся 30 с.

Метка холдера «LP» (так живой top_holders помечает пул) исключается из insider set наравне с pool/amm/биржами (`INSIDER.nonInsiderLabel`, `\blp\b`): пул не занимает слот топ-холдеров S6 и не завышает число инсайдеров S3. В образцах других меток нет (только null и LP).

## Текст statusText после ответа на Red Phone (scry-9t0.141)

- `autoExitStatusText(r, symbol)` (`detector.ts`, его же зовёт `sweepSent`): при известных символе, `amountIn`, `amountOut`, десятичных токена и котируемой wSOL — `Sold 1,234 DRILL → 0.11 SOL in 1.4 s · saved $16`; иначе прежний `Auto-exit executed in 1.4 s · saved $16`. Цифры не выдумываются: нет любого значения или сумма 0 — старый текст. Десятичные и «котировка = wSOL» keeper берёт из `pre/postTokenBalances` транзакции, которую `finalize` уже читает (новых запросов нет); wSOL считается котировкой, только если это единственный второй mint. Чтение балансов только для показа: `exitUnits` в `try`, не массив или мусорные записи дают «неизвестно» и никогда не меняют исход выхода (тесты с `[null]` и не-массивом). Ответ из `answerConfirmed` (строка уже `confirmed`) десятичных не знает и даёт старый текст.
- Точность: сумма ≥ 1000 — без дробной части (`1,234`), от 1 — до 2 знаков (`3.82`), меньше 1 — 2 значащие цифры (`0.11`, `0.0004`, не `0.00`); `toLocaleString('en-US')`.
- `didNotRunText(reason)`: коды `reason` keeper/detector/retry переводятся в короткую фразу (`watch_not_armed` -> «Escape Hatch was not armed for this token»), неизвестный код — «it could not complete», сырой код не показывается, но пишется в лог (`log.warn({ incidentId, reason }, 'auto-exit did not run')` в detector и sweep; в данные события не сохраняется); любая смесь `program_error_N` и `simulation_failed` через `;` — «the sale was rejected by the network»; поиск по `Object.hasOwn`; в тексте «Escape Hatch» (имя функции в приложении), не «Guard». Префикс `Auto-exit did not run` сохранён: по нему `updateAlarm` узнаёт старые строки без маркера `exit`; подавление повторов `auto_executed` идёт по `status`, смена текста его не ломает. tts не менялся.
- `manual_needed` «Your $X: $16.38 → $9.40» не сделан: стоимость позиции на входе сервер не хранит, цену сейчас и десятичные токена детектор в пути тревоги не знает (нужен запрос CoinGecko/RPC).
