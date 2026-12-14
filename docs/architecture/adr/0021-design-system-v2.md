# ADR-0021: Дизайн-система v2 — токены, шрифты Geist, только тёмная тема, анимации

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo
- Задача: эпик «Дизайн v2» (bd)

## Контекст

Человек (naezo) сделал дизайн-систему и макеты всех экранов: артефакт «SCRY key screens v2»
(55 макетов, токены, анимации). Копия лежит в `docs/design/v2/` — это источник правды по виду экранов
(`README.md` там же — карта «макет → экран/код → задача»). Сейчас приложение свёрстано на uniwind-классах
и `heroui-native` со светлой и тёмной темой, системным шрифтом и без анимаций; нативные поверхности
(`IncomingAlarmActivity`, уведомления, пузырь, чипы ассистента, скелет шторки) — на своих цветах.

Макеты задают одну тёмную тему, два шрифта (Geist, Geist Mono), шкалы отступов и радиусов и CSS-анимации:
`k-blink` (точка «живого» статуса), `k-scan` (линия сканирования), `c-reveal`/`c-scan` (логотип онбординга),
`s-sheet`/`s-scrim`/`s-scan` (вход шторки и проявление результата за линией скана), `r-ring`/`r-v`/`r-t`
(звонок Red Phone: линия, полосы голоса, счётчик), удержание кнопки «Hold to confirm».
Всё это выключается при `prefers-reduced-motion`.

## Варианты

1. Оставить `heroui-native` и подогнать его тему под токены — компоненты библиотеки не совпадают с макетами
   (фактовые строки, бейджи вердикта, удержание), всё равно писать свои.
2. Свои примитивы в `apps/mobile/src/lib/ui/` на токенах, анимации на `react-native-reanimated` 4
   (уже в `deps.allow`, ADR-0003), шрифты — файлами в репо через config plugin `expo-font` (уже подключён).
3. Шрифты пакетом `@expo-google-fonts/geist` — новая зависимость ради пяти файлов.

## Решение

Вариант 2.

- **Токены** — `docs/design/v2/tokens.json` без изменений значений: цвета `bg-000…danger-dim`, типографика
  (sans: hero/title/heading/body/body-sm; mono: score/data/label), отступы `space-1…space-12`, радиусы
  `radius-sm/md/lg`. В коде — одно место: `@theme` в `apps/mobile/src/global.css` (классы uniwind) и
  `apps/mobile/src/lib/ui/tokens.ts` (для SVG, reanimated, нативного кода), значения совпадают; в Kotlin —
  `scry-native/android/src/main/res/values/colors.xml` с теми же именами (`scry_bg_000` …).
  _Дополнение 2026-12-13 (scry-8b8): uniwind/tailwindcss и `global.css` удалены — className в коде нет;
  токены в JS живут только в `lib/ui/tokens.ts`, тёмную тему процесса держит `Appearance.setColorScheme('dark')`._
- **Только тёмная тема.** `userInterfaceStyle: "dark"`, фон сплэша `#07090b`, переключатель темы убран
  (в макете Settings его нет), `values-night` в `scry-native` не нужен. Светлой темы нет — это решение человека.
- **Шрифты** Geist (Regular, Medium, SemiBold) и Geist Mono (Regular, Medium), OFL 1.1, файлы в
  `apps/mobile/assets/fonts/` (лицензия `OFL.txt` рядом), встраиваются при сборке через `expo-font`
  (`plugins: [["expo-font", { "fonts": [...] }]]`) — без загрузки в рантайме, поэтому работают и во второй
  RN-точке (`OverlayActivity`). На Android каждое начертание — своё имя семейства (`Geist-SemiBold` и т. п.),
  `fontWeight` с ними не смешивать. Нативный код берёт те же файлы из assets (`Typeface.createFromAsset`).
- **Примитивы** — `apps/mobile/src/lib/ui/`: текстовые стили, кнопки (primary, secondary, disabled, small,
  text, hold-to-confirm), сегменты, слайдер, переключатель, чипы, таб-бар, шапка страницы, баннер разрешения,
  пустое и ошибочное состояние, строка факта с источником, бейджи (вердикт со счётом, Guard, проверка цены,
  звонок, статус токена), атрибуция CoinGecko (inline/badge/footer), плашка «Computed by SCRY», бейдж DEVNET —
  по `docs/design/v2/Components.dc.html`. Экраны собираются только из них; `heroui-native` уходит из экранов
  по мере переноса и удаляется из зависимостей последней задачей эпика.
- **Анимации RN** — reanimated 4 (CSS-анимации `animationName`/keyframes или `withRepeat`/`withTiming`),
  длительности, задержки и кривые — как в макете (`cubic-bezier(0.2,0.8,0.2,1)` у входа шторки). Зацикленный
  показ из макета (9 с, 7 с) в приложении — один проход по событию (вход шторки, загрузка → результат), кроме
  явно бесконечных (`k-blink`, `k-scan`, `r-ring`, `r-v` пока идёт речь). Общие анимации — в `lib/ui`
  (`Blink`, `ScanLine`), без копий по экранам.
- **Анимации Kotlin** — `ValueAnimator`/`ObjectAnimator` платформы, без библиотек.
- **Reduced motion** — RN: `useReducedMotion()` reanimated; Kotlin: `ScryUi.motionOk()` — анимации выключены, если `ANIMATOR_DURATION_SCALE` или `TRANSITION_ANIMATION_SCALE` равна 0 (Reanimated смотрит вторую, системный тумблер «убрать анимации» ставит обе). Статичный признак состояния (обводка, цвет, текст) есть всегда, анимация — только поверх него; таймеры и счётчики тикают и без анимаций.
  При выключенных анимациях сразу показывается конечное состояние.
- **Тексты** макета — ключи i18n en + ru (`SheetRu` — образец русского), не строки в коде. Данные макета —
  примеры: экран берёт поля контракта; поле, которого нет в `@scry/shared`, не выдумывается — задача `decision`.
- Публичная страница квитанции (`PublicReceipt.dc.html`) — сервер, машина artem.

## Последствия

- Инварианты: нет новых (проверки границ фич ADR-0014 и `deps.allow` уже есть).
- Зависимости: новых нет (`react-native-reanimated`, `react-native-svg`, `expo-font` — ADR-0003).
  `heroui-native` удалить из `deps.allow` после переноса последнего экрана.
- Затронутые модули: `mobile` (все экраны, `lib/ui`, `global.css`, `app.json`), `native` (Red Phone,
  уведомления, пузырь, чипы, скелет шторки, `colors.xml`). Контракты не меняются. Тихие уведомления L1/L2
  (макет Notifications) — смена контракта пуша, отдельный ADR. Виджет и плитка — отдельный ADR.
