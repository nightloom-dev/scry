# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T23:51Z
- Веха: M0–M3 — апрув naezo получен. Гейты artem и «общая демо» — за людьми/artem.
- Текущая работа: перенос дизайна v2 (решение человека) — эпик scry-edi, макеты docs/design/v2, ADR-0021.
  Параллельно 2–4 агента (решение человека), сборки/e2e — только в CI (минуты ограничены — e2e на пачку).
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android; UI — e2e перед мержем пачки.
- e2e: `gh workflow run e2e.yml --ref <ветка>`; артефакт `maestro`; design-shots.yaml — экраны с именами макетов.

## В main (scry-edi)

- Перенесены все экраны макетов v2: примитивы lib/ui, онбординг/Judge, Shields, Discover/History, Settings,
  шторка (#188), share card, Incident/Exit/Receipt, полный X-Ray токена (#180) и кошелька/тикера/RWA (#194,
  e2e run 49040395132), ArmGuard и подпись (#183), сделка (#191), песочница и Drill (#184), уведомления/
  пузырь/чипы (#178), плитка QS (#181, #185). e2e: #182 — ждать xray-buy и прокрутка к атрибуции в футере.

## В работе

- PR #198 edi.21 (approve): heroui-native, tailwind-merge/variants удалены — e2e run 49042438900 → мерж.

## Следующий шаг

1. После #198 — PR лида: deps.allow без heroui-native, tailwind-merge, tailwind-variants; A-27 (UI — lib/ui
   по токенам v2, uniwind только ради @theme); mobile.md без `SettingsWallet`. Закрыть эпик scry-edi
   (кроме edi.18).
2. edi.18 (NoticePush) — после ack ADR-0022 (#168, scry-wisp-wqj).
3. decision scry-qtf (поля макетов вне контракта, A-97) — решают люди/artem; не блокирует перенос.
4. Кандидат на чистку: uniwind/tailwindcss (className в src нет) — отдельной задачей, правка metro.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: DELETE /v1/me (scry-wisp-qh5), heartbeatAt в GET /v1/guards (scry-wisp-5vt), тесты radar для
  #165 (scry-wisp-qff), ack ADR-0022 #168 (scry-wisp-wqj), PublicReceipt и суффикс push (scry-wisp-9h6),
  WidgetPush §4.11 (scry-wisp-p2p).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase (0ow.6), VPS+домен
  (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52);
  плитка QS на API 33+ (статус после системного диалога), RU-подписи кнопок на крупном шрифте.

## Окружение

- Ноут 15 ГБ: Gradle/эмулятор локально не запускать; перед новым агентом — `free -g`.
- Время в журнал — только `date -u`. bd (Dolt через tailscale) иногда недоступен ~1 мин — повторить.
- Worktree: agent-aa1879f8 (0ow.18, locked); lead-a19 (#165), lead-a22 (#168), lead-docs (этот PR).

## Риски

- Kotlin без локальной сборки — ошибки компиляции видны только в CI android; ревью строго.
- Экран e2e 320×640 + клавиатура: новые раскладки могут уводить цели e2e за экран.
- Ветки от сведённой ветки после сквоша: `git rebase --onto origin/main <старая база>`; после ребейза
  verify идёт в CI на новой базе (зависимые изменения main могут сломать сборку — edi.19 TS2741).
- Maestro сравнивает текст узла целиком: атрибуция — отдельный узел «Powered by CoinGecko API».
