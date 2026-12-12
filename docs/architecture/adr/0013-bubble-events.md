# ADR-0013: События пузыря в JS, `Pin.symbol`, источник `bubble`

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: scry-9t0.10 (ревью)

## Контекст

SPEC §4.2 задаёт `bubble: { show, update, hide }` без обратного канала, а меню пузыря §4.3.4 меняет
состояние на нативной стороне: «Открепить» убирает пин, «Скрыть» останавливает сервис. Без событий JS
(закрепления, переключатель scry-9t0.11) расходится с реальным состоянием. Подписи кружка нужен символ,
а `Pin` по A-33 повторяет `PinMessage` (символа нет). Тап по кружку — `LaunchSource 'bubble'` (§4.2:202).

## Варианты

1. Одно событие `onBubble` с дискриминатором (`unpin` | `hidden`) и один слушатель.
2. Отдельное событие и слушатель на каждое действие меню.
3. Без событий: JS опрашивает состояние. Лишний метод и опрос.

## Решение

Вариант 1. JS API `scry-native` расширяется:

```ts
type BubbleEvent = { type: 'unpin'; mint: string } | { type: 'hidden' };
bubble.addListener(cb: (e: BubbleEvent) => void): Subscription; // Expo-событие onBubble
type Pin = { mint: string; level: Level | null; incidentLevel: number; symbol?: string }; // symbol — подпись кружка из кэша клиента
```

Тап по кружку открывает шторку с `source: 'bubble'`. `bubble.show` ниже API 26 отклоняется ошибкой
(`TYPE_APPLICATION_OVERLAY`, каналы уведомлений).

## Последствия

- Инварианты: INV-11 дополняется `BubbleLogic` (ключи `Pin` в `fromMap`, строки `Level` в `ringColor`) —
  кейс в `contract.test.ts`.
- Зависимости: нет.
- Затронутые модули и контракты: `native` (scry-9t0.10), `mobile` (scry-9t0.11 слушает `onBubble`). A-33
  уточнён, A-59.
