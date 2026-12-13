# ADR-0024: Поля макетов v2 в контракте X-Ray и сделки

- Статус: accepted (решение человека 2026-12-13 по scry-qtf; artem уведомлён сообщением)
- Дата: 2026-12-13
- Машина/автор: naezo
- Задача: scry-qtf

## Контекст

Макеты v2 (ADR-0021, `docs/design/v2`) показывают данные, которых нет в контракте `@scry/shared`
(A-97): у кошелька — вердикт и счёт, тип TRADER/SHILLER, PnL 30D с графиком, «Funded by», переводы
с rug-создателями, «Past calls», «You share», «Recent trades»; у токена — «Price · 1h» и «Live flow»;
у кандидата тикера — уровень и строка-описание; у RWA — вердикт и счёт, «Backing», «Redeemable», 24h,
«Live flow», «You»; у сделки — «Fee ≈» и цена исполнения. Перенос дизайна (scry-edi) эти блоки не
показывает: полей нет, а выдумывать данные нельзя.

## Варианты

1. Оставить контракт, блоки не показывать (A-97 как есть). Экраны беднее макетов.
2. Добавить поля как обязательные. Ломает сервер и его тесты сразу, всё в одном большом PR artem.
3. Добавить поля как необязательные: сервер заполняет по мере готовности, mobile показывает блок,
   только если поле пришло. Ничего не ломается, обе половины работают параллельно.

## Решение

Вариант 3 (человек: «да, добавь в контракт»). Все новые поля — `.optional()`, без поля UI блок не
показывает (как сейчас).

- `xray.ts`: `TradeRow`, `LiveFlow` (доля покупок + последние сделки пула), `Assessment` (уровень,
  счёт, фраза, `computedBy: 'SCRY'`) для сущностей без минта.
- `TokenSummary.price1h` — ряд `PricePoint` топ-пула за час. `XrayTokenResponse.liveFlow`.
- `CloneCandidate.level`, `CloneCandidate.note`.
- `XrayWalletQuery.viewer`; `XrayWalletResponse`: `verdict` (`Assessment` + `kind`
  TRADER/SHILLER/UNKNOWN), `pnl30d` (USD: итог, накопительный ряд, число сделок, доля прибыльных),
  `fundedBy`, `rugDeployerTransfers`, `pastCalls`, `viewer` (общие токены, сколько его «звонков»
  держит пользователь), `recentTrades`.
- `XrayRwaQuery.wallet` (маршрут `xrayRwa` получает `query`); `XrayRwaResponse`: `verdict`,
  `change24hPct`, `backing`, `redeemable`, `liveFlow`, `personal`.
- `trade.ts`: `TradeQuoteResponse.feeUsd`, `TxConfirmResponse.fill` (получено и цена исполнения).

PnL кошелька — в USD, как `realizedPnlUsd` (макет рисует SOL; UI показывает USD). «Past calls» —
только данные SCRY: токены, по которым пользователи строили Post-Time Alignment этого кошелька;
соцсетей сервер не читает. Crowd Radar кошелька и действия RWA (Pin/Share/Receipt/Buy) в контракт не
входят: радар — по минту (§9.2), действия — чисто клиентские.

Фикстуры `packages/shared/fixtures` новых полей пока не получают: тесты сервера сверяют ключи ответа
с ключами фикстуры. Сервер добавляет поле в фикстуру вместе с его заполнением; до того mobile держит
примеры в моке `apps/mobile/src/lib/api/fixtures.ts`.

## Последствия

- Инварианты: нет.
- Зависимости: нет.
- Затронутые модули и контракты: `packages/shared/src/api/{xray,trade,routes}.ts`; server (artem) —
  заполнение полей и фикстуры; mobile — блоки шторки и X-Ray, RWA, сделки по макетам. A-97 закрыто.
