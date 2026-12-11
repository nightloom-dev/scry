# Контракты между модулями

Источник правды — код в `packages/shared` (ADR-0003, ARCHITECTURE.md «Контракт между половинами»):
- `packages/shared/src/api/` — zod-схемы DTO API v1 (SPEC §5.2, §5.5.5), FCM payload, WS-сообщения;
- `packages/shared/test-vectors/entities.json` — грамматика сущностей (TS ↔ Kotlin);
- `packages/shared/fixtures/` — эталонные ответы для моков.
IDL `scry_guard` — внутренний контракт `server` ↔ `guard` (`programs/scry-guard/target/idl/`).

Изменение контракта = ADR + задачи владельцам всех затронутых модулей; ADR принимают оба лида.
До готовности чужого модуля работаем против мока контракта.
