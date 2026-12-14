# Сценарии приёмки

Воркерам только на чтение. Источник: SPEC §12.2 (1051–1069), §14.1 (1115–1121), PRODUCT §6 (252–260).
Проверка: **vitest** — `e2e/api/ac-<n>.test.ts` (корневой vitest-проект `e2e`, против кода пакетов или
поднятого сервера); **anchor** — `anchor test` в `programs/scry-guard`; **maestro** —
`e2e/maestro/ac-<n>.yaml` на эмуляторе API 35 + Fake Wallet; **ручн.** — человек на устройстве/эмуляторе
по шагам из `MILESTONES.md`. Пока сценарий не реализован, тест лежит со `skip`/`todo` (снимает лид в PR
закрытия вехи). Формат: дано → действие → ожидаемое.

## M0 — фундамент

| ID | Сценарий | Проверка | Веха |
| --- | --- | --- | --- |
| AC-0.1 | main → `scripts/verify` → зелёный локально и в CI | CI | M0 |
| AC-0.2 | чистый checkout → CI собирает debug APK (шаблон + `scry-native`) → APK ставится на эмулятор, connect в Fake Wallet работает | CI + maestro `ac-0.2` | M0 |
| AC-0.3 | фикстуры DTO из `packages/shared` → парсинг zod-схемами → все валидны | vitest | M0 |
| AC-0.4 | сервер в docker compose → `GET /health` 200, `GET /v1/xray/token/{SOL}` отдаёт `Verdict` по схеме | vitest | M0 |

## M1 — демо-ядро (§12.2)

| ID | Сценарий | Проверка | Веха |
| --- | --- | --- | --- |
| AC-1 | адрес выделен в Chrome → «Scan with SCRY» (PROCESS_TEXT) → шторка X-Ray поверх Chrome | maestro | M1 |
| AC-2 | «Поделиться» текстом с адресом → SCRY → X-Ray | maestro | M1 |
| AC-3 | «Поделиться» картинкой с адресом → OCR → X-Ray; файл из `cacheDir` удалён | maestro | M1 |
| AC-4 | шторка открыта над Chrome → свайп вниз/«назад» → Chrome в том же состоянии | maestro | M1 |
| AC-5 | тест-векторы `packages/shared/test-vectors/entities.json` → извлечение TS → 100% совпадение | vitest | M1 |
| AC-6 | обрезанный адрес популярного токена из песочницы → `POST /v1/resolve` → кандидат с `confidence: high` | vitest | M1 |
| AC-7 | ассет-скриншот песочницы → `recognizeText` → адрес найден | maestro | M1 |
| AC-8 | 20 эталонных токенов → `GET /v1/xray/token` → P50 ≤ 2 с, у каждого `Fact.sources` не пуст | vitest | M1 |
| AC-9 | любая поверхность с данными (X-Ray, Shields, incident, звонок, share-карточка) → бейдж «Powered by CoinGecko API» и «Computed by SCRY» видны | maestro | M1 |
| AC-10 | RWA-токен из allowlist (`$NVDA`) → X-Ray → нет штрафа за права эмитента | vitest | M1 |
| AC-11 | 5 эталонных тикеров → граф клонов → канонический токен совпадает с ручной разметкой | vitest | M1 |
| AC-12 | эталонный кошелёк → Shiller X-Ray → PnL = ответ CoinGecko; кошелёк с входящим переводом → флаг «получил бесплатно» | vitest | M1 |
| AC-13 | котировка с отклонением > 500 bps → `POST /v1/trade/quote` → `BLOCK`, кнопка неактивна | vitest | M1 |
| AC-14 | Rug Drill: учебный токен → `Buy + Arm` → одна подпись в Fake Wallet (devnet) → покупка и Guard подтверждены | maestro | M1 |
| AC-15 | инварианты I1–I10 `scry_guard` → тесты LiteSVM | anchor | M1 |
| AC-16 | devnet: взвод → вывод LP → `execute` → SOL на кошельке владельца; `cancel` возвращает ренту | vitest (devnet) | M1 |
| AC-17 | все drill packs с выводом LP → `drill-capture replay` → срабатывание; контрольный набор → нет ложных L3 | vitest | M1 |
| AC-18 | эмулятор API 35, экран заблокирован → тревога (FCM или `alarm.test`) → полноэкранный звонок ≤ 5 с, «Ответить» → TTS | maestro + ручн. | M1 |
| AC-19 | чистый APK, пустой кошелёк → режим судьи (§8.2) → ссылка на Explorer ≤ 3 мин | maestro + ручн. | M1 |
| AC-20 | release APK → поиск ключей (apktool + шаблоны) → не найдено; `gitleaks` чист; RPC-прокси → метод вне allowlist отклонён | CI + vitest | M1 |
| AC-21 | первый запуск → онбординг шаг 1 без разрешений → `Connect` (MWA, Fake Wallet) → SIWS → JWT | maestro | M1 |

## M2 — Should / урезанное

| ID | Сценарий | Проверка | Веха |
| --- | --- | --- | --- |
| AC-22 | SCRY назначен ассистентом → жест над Chrome/Telegram → чипы сущностей → тап → X-Ray; `FLAG_SECURE` → подсказка | ручн. | M2 |
| AC-23 | тест-векторы → Kotlin-грамматика → 100% совпадение | JUnit (CI) | M2 |
| AC-24 | голос с SGT → учтён один раз на минт; без SGT → `unweighted` | vitest + ручн. (Seeker) | M2 |
| AC-25 | пропущенный звонок 45 с → запись в «Голосовой почте» (History) | maestro | M2 |
| AC-26 | X-Ray → `Share card` → PNG 1080×1350 с вердиктом, фактами, атрибуцией | maestro | M2 |

## M3 — сабмит (§14.1)

| ID | Сценарий | Проверка | Веха |
| --- | --- | --- | --- |
| AC-30 | README: запуск сервера и приложения, `.env.example`, «How CoinGecko API is used» (эндпоинты → функции), «How Solana Mobile is used», 2–4 скриншота/GIF, ссылка на APK | vitest (заголовки и ссылки) + ручн. | M3 |
| AC-31 | тег релиза → CI → GitHub Release: подписанный universal APK (`arm64-v8a` + `x86_64`) и `arm64-v8a` | CI | M3 |
| AC-32 | видео ≤ 3 мин по PRODUCT §6 с wallet flow; форма; пост в X | ручн. (люди) | M3 |

## Демо-сценарий (PRODUCT §6, видео)

| ID | Эпизод | Покрывают | Веха |
| --- | --- | --- | --- |
| AC-D1 | 0:00–0:55: пост в Telegram → выделение → карточка «1 из 37 клонов · создатель снял LP · топ-трейдеры вышли» → Shiller X-Ray → шаринг | AC-1, AC-8, AC-11, AC-12, AC-26 | M1 (шаринг M2) |
| AC-D2 | 0:55–1:30: чистый токен → зелёный вердикт; Rug Drill → `Buy + Arm` → кошелёк → подпись | AC-13, AC-14 | M1 |
| AC-D3 | 1:30–2:15: экран погашен → вывод LP → входящий звонок → голос → транзакция в Explorer → «спасено» | AC-16, AC-17, AC-18, AC-19 | M1 |
| AC-D4 | 2:15–2:50: голос SGT, чаевые SKR, `$NVDA` без штрафа, атрибуция | AC-10, AC-24, AC-9 | M2 |
