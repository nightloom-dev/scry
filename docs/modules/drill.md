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
