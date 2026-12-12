# ADR-0009: «Назад» шторки маршрутизирует натив (событие onOverlayBack)

- Статус: accepted (граница A/B внутри naezo: mobile и native — одна машина)
- Дата: 2026-12-12
- Машина/автор: naezo (лид)
- Задача: scry-0ow.21

## Контекст

Обе Activity (MainActivity и OverlayActivity) работают на общем JS-рантайме (один `ReactHost`, SPEC §4.5).
`BackHandler` в RN один на рантайм: (1) шторка в фоне, открыта MainActivity — слушатель шторки глотает
«назад» в приложении; (2) MainActivity смонтирована после шторки — «назад» в шторке листает стек
приложения. `AppState` не различает Activity (общий на процесс). Источник: ревью scry-0ow.10.

## Варианты

1. JS-эвристика (`AppState` / фокус окна) — ненадёжна, Activity не различаются.
2. `OverlayActivity` перехватывает «назад» нативно (`OnBackPressedDispatcher` callback) и шлёт событие
   в JS; шторка не использует `BackHandler`. MainActivity и expo-router остаются на `BackHandler`.

## Решение

Вариант 2. JS API `scry-native` (SPEC §4.2) расширяется:

```ts
addOverlayBackListener(cb: () => void): Subscription; // «назад» в OverlayActivity (жест/кнопка)
```

Колбэк включён, пока шторка смонтирована и есть подписчик; без подписчика `OverlayActivity` закрывается
сама (`finish()`). JS: стек шторки не пуст → pop, иначе `finishOverlay()`.

## Последствия

- Инварианты: без новых; шторка не вызывает `BackHandler` (ревьюер, `rg BackHandler src/features/overlay`).
- Зависимости: нет.
- Затронутые модули и контракты: native (`OverlayActivity`, `ScryNativeModule`), mobile
  (`features/overlay`), `modules/scry-native/index.ts`. Допущение A-50 (расширение §4.2).
