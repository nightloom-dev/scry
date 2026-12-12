# ADR-0005: Тестовые Gradle-зависимости модуля scry-native

- Статус: accepted
- Дата: 2026-12-11
- Машина/автор: naezo (лид)
- Задача: scry-0ow.5 (Red Phone, AlarmPayloadTest), scry-0ow.7 (JUnit на ack/статусы)

## Контекст

ADR-0004 перечисляет разрешённые Gradle-зависимости `scry-native` и требует ADR на любую другую.
Чистую Kotlin-логику модуля (разбор payload тревоги, сборка запроса ack) нужно покрывать
юнит-тестами (`./gradlew :scry-native:testDebugUnitTest`), а для этого нужен JUnit.

## Варианты

1. `testImplementation 'junit:junit:4.13.2'`: стандарт для Android-модулей, в APK не попадает.
2. Не тестировать Kotlin, проверять только на эмуляторе: медленно, нет регрессий в CI.

## Решение

Вариант 1. В `testImplementation` разрешён только `junit:junit` (4.13.x). Robolectric, Mockito и
прочие тестовые библиотеки требуют нового ADR.

## Последствия

- Инварианты: без машинной проверки, ревьюер сверяет `build.gradle` модуля с ADR-0004 и ADR-0005.
- Зависимости (deps.allow): никаких изменений, npm не затронут.
- Затронутые модули: native. Release-APK не меняется.
