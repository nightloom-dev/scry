# ADR-0011: RadarSummary отдаёт подтверждённые флаги (id) для чаевых SKR

- Статус: accepted (ack artem 2026-12-12 06:23)
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: scry-i9x

## Контекст

SPEC §9.4–9.5: подтверждённый флаг `danger` (бейдж «Saving flag») доступен для чаевых 10/50/100 SKR;
клиент вызывает `POST /v1/skr/tip/prepare {flagId, amount}`. Но ни один ответ контракта `@scry/shared`
не отдаёт `flagId`: `RadarSummary` (в ответе X-Ray и `GET /v1/radar/token/{mint}`) несёт только счётчик
`savingFlags`. Клиентская задача scry-9t0.17 заблокирована.

## Варианты

1. Добавить в `RadarSummary` необязательный список `savingFlagIds` (до 5 последних подтверждённых флагов
   по токену: `id`, `confirmedAt`). Аддитивно: старый сервер его не шлёт — кнопок чаевых нет.
2. Новый эндпоинт `GET /v1/radar/token/{mint}/flags`. Лишний запрос и маршрут ради одного списка.
3. Чаевые по `mint` вместо `flagId` — сервер сам выбирает флаг. Меняет `SkrTipRequest` и смысл §9.5
   (чаевые автору конкретного флага).

## Решение

Вариант 1: `RadarSummary.savingFlags` остаётся счётчиком; добавляется
`savingFlagIds: z.array(z.object({ id: z.string(), confirmedAt: IsoTime })).max(5).optional()`.
Автор флага клиенту не раскрывается (приватность §11.3) — сервер знает его по `id`.

## Последствия

- Инварианты: нет.
- Зависимости: нет.
- Затронутые модули и контракты: `shared` (`packages/shared/src/api/xray.ts` RadarSummary, фикстуры
  `xrayToken*.json`/`radarToken.json` — пример списка), `server` (artem: заполнять список, scry-9t0.4),
  `mobile` (scry-9t0.17 — кнопки чаевых на подтверждённом флаге). До `accepted` (ack artem) задачи стоят.
