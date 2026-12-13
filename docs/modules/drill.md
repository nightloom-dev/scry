# Модуль drill

- Владелец: artem (см. OWNERS)
- Пути: `tools/drill-capture/`, `drill-packs/`
- Контракты: формат drill pack (manifest.json + сырые ответы CoinGecko) — с модулем `server`
- Связанные ADR: ADR-0003

## Назначение

CLI `drill-capture find | capture | replay`: поиск и запись реальных инцидентов с CoinGecko в drill packs,
прогон детектора на записях. SPEC: §8.3 (899–907), §8.4 (909–914), §12.1 (1037–1049).

## Публичный API

`pnpm --filter @scry/drill-capture <find|capture|replay>`; `drill-packs/<id>/manifest.json` (sha256 файлов).

## Зависит от

CoinGecko Pro; детектор `apps/server` (replay — тот же код, что на mainnet).

## Заметки для воркера

Только сырые ответы CoinGecko, без правок (правило честности §8.3, хакатон: без фейковых данных).

## Требования к пакету для сервера (scry-0ow.39)

`apps/server/src/drill/packs.ts` берёт пакет в работу, только если:
- `loadPack` читает его без ошибок (sha256 каждого файла из manifest сходится); `"synthetic": true` принимается лишь при `DRILL_ALLOW_SYNTHETIC=1` (тесты, локальная разработка; на проде только записи реальных инцидентов, §8.3);
- есть `liquidity_events` с `kind=remove` и известной долей резерва (нужен `pools` со снимком `reserve_in_usd`), главное снятие (наибольшая доля) не меньше `THRESHOLDS.s1.insiderL3Drop` (15%) в целых процентах вниз: так S1 доходит до уровня 3, потому что drill authority регистрируется как инсайдер; доля из пакета — доля, которую сервер снимает с пула;
- `tokens/info` содержит `name` и `symbol`, `pools` — `data.relationships.dex.data.id`;
- для суммы «saved per $100» нужны свечи `ohlcv/second` вокруг главного снятия (минимум за 5 минут после него); без них сумма `null`.
Название (`<name> $<symbol> LP drain`), `sourceSymbol`, `dex` и `incidentDate` (время главного снятия) берутся только из этих файлов, руками ничего не пишется.
