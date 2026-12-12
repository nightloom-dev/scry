# ADR-0010: Kotlin-копии контракта сверяются арх-тестом (INV-11)

- Статус: accepted (внутри naezo: native и packages/shared — одна машина)
- Дата: 2026-12-12
- Машина/автор: naezo (лид)
- Задача: scry-0ow.27 (арх-аудит M0)

## Контекст

Натив не может импортировать `@scry/shared`, поэтому Kotlin держит копии контракта: `IncidentAck.kt`
(заголовки `INSTALL_HEADER`, `AUTH_HEADER`, действия ← `IncidentAckRequest.action`), `AlarmPayload.fromMap`
(ключи FCM data ← `AlarmPush`), `Permissions.kt` `KINDS` (← `PERMISSION_KINDS` в `modules/scry-native/src/types.ts`).
Если копии разойдутся, тревога сломается молча: Red Phone покажет значения по умолчанию, ack отклонят.

## Варианты

1. Генерировать Kotlin из zod-схем — генератор и шаг сборки ради трёх списков.
2. vitest читает `.kt` как текст и сверяет литералы с экспортами `@scry/shared` и `types.ts`; пустое
   совпадение regex — падение (ложно-зелёного нет). Реализован в scry-0ow.27 (#43).

## Решение

Вариант 2. Новый инвариант:

- **INV-11** Kotlin-копии контракта (IncidentAck, AlarmPayload.fromMap, Permissions.KINDS) совпадают с
  `@scry/shared` и `types.ts`. check: test:apps/mobile/modules/scry-native/contract.test.ts

## Последствия

- Изменение `AlarmPush`, `IncidentAckRequest.action` или `PERMISSION_KINDS` требует правки Kotlin в той же
  ветке; поля `AlarmPush` `type`, `signature`, `cluster` экран тревоги не читает (§4.10 п.3) — исключены в тесте.
- Зависимости: нет. Затронутые модули: native (только тест).
