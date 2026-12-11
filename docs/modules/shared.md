# Модуль shared (`@scry/shared`)

- Владелец: naezo (см. OWNERS)
- Пути: `packages/shared/`
- Контракты: сам является контрактом между половинами (ARCHITECTURE.md «Контракт между половинами»)
- Связанные ADR: ADR-0003

## Назначение

Общий пакет без зависимостей от приложений: zod-схемы DTO API v1, константы, грамматика извлечения
сущностей, тест-векторы, фикстуры для моков. SPEC: §5.2 (406–445), §5.5.5 (566–581), §4.4 (268–283),
§3.4 (167–172).

## Публичный API

- `src/api/` (защищён: только лид через ADR) — схемы запросов/ответов §5.2, `Verdict`, `Fact`,
  `ApiError`, WS-сообщения `live`, FCM payload (`alarm`, `widget`), `GuardStatus`, `Cluster`.
- `src/entities.ts` — `extractEntities(text, ctx?)`: полный/обрезанный адрес, тикер, ссылки, время
  поста; коррекция OCR (`ocrVariants`). Тест-векторы `test-vectors/entities.json` (их же гоняет Kotlin).
- `src/constants.ts` — `APP_NAME`, Program ID `scry_guard`, ID PumpSwap/DAMM v2, URL атрибуции.
- `fixtures/` — эталонные ответы API (валидируются схемами в тестах).

## Зависит от

`zod`. Ничего из `apps/`, `tools/`, `programs/` (`depcruise:shared-is-leaf`).

## Заметки для воркера

Меняешь `entities.ts` — меняй тест-векторы и проверяй, что Kotlin-реализация (M2) не разошлась.
