# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T22:03Z
- Веха: M0–M3 — апрув naezo получен. Гейты artem и «общая демо» — за людьми/artem.
- Текущая работа: перенос дизайна v2 (решение человека) — эпик scry-edi, макеты docs/design/v2, ADR-0021.
  Параллельно 2–4 агента (решение человека), сборки/e2e — только в CI (минуты ограничены — e2e на пачку).
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android; UI — e2e перед мержем пачки.
- e2e: `gh workflow run e2e.yml --ref <ветка>`; артефакт `maestro`; design-shots.yaml — экраны с именами макетов.

## В main (scry-edi)

- edi.1 (#172), edi.16+20 (#176, Red Phone v2, виджет), edi.2–6, 11, 15, 22 (#175, примитивы, онбординг и
  Judge, Shields, Discover/History, Settings, шторка, share card; e2e 9/9 run 49029876578). #174 e2e
  (ac-19 judge-drill, ac-9 Enter), #167 CI (зеркало Maven, JUnit только :scry-native).

## В работе

- PR #177 edi.10 (approve): Incident/Exit/Receipt, Screen с back, PriceChart в lib/ui — CI → мерж.
- edi.8 (mobile/scry-edi.8 f96d5ed, на main): полный X-Ray — правки reject 1 внесены, повторное ревью.
- PR #178 edi.17 (approve): уведомления, пузырь, чипы, скелет — CI android → мерж.
- edi.19 (native/scry-edi.19 от edi.17 96b7838 → после #178 `rebase --onto origin/main 96b7838`): плитка QS + ClipboardProbeActivity — воркер.
- edi.7 (mobile/scry-edi.7): песочница и Drill — воркер перебазирует на edi.10 (Screen back) → ревью.

## Следующий шаг

1. Мерж #177, #178 по CI; edi.7 → ревью; edi.8 → PR.
2. Lead e2e PR после edi.7/8/10: design-shots — scry://design и scry://sandbox (хосты в main с #176),
   swipe по discover-filter перед Stocks; один прогон e2e на всё.
3. Следом: edi.12 (карточки шторки из компонентов edi.8), edi.13, edi.14 (ArmGuard, подпись; DEFAULT_ARM
   из getSensitivity), edi.9, edi.21 (убрать heroui), edi.18 (после ADR-0022).
4. docs/modules/mobile.md: примитивы lib/ui, маршрут judge, sensitivity — после пачки.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: DELETE /v1/me (scry-wisp-qh5), heartbeatAt в GET /v1/guards (scry-wisp-5vt), тесты radar для
  #165 (scry-wisp-qff), ack ADR-0022 #168 (scry-wisp-wqj), PublicReceipt и суффикс push (scry-wisp-9h6),
  WidgetPush §4.11 (scry-wisp-p2p).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase (0ow.6), VPS+домен
  (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52).

## Окружение

- Ноут 15 ГБ: Gradle/эмулятор локально не запускать; перед новым агентом — `free -g`.
- Время в журнал — только `date -u`. bd (Dolt через tailscale) иногда недоступен ~1 мин — повторить.
- Worktree: agent-aa1879f8 (0ow.18, locked); lead-a19 (#165), lead-a22 (#168), lead-state (этот PR).

## Риски

- Kotlin без локальной сборки — ошибки компиляции видны только в CI android; ревью строго.
- Экран e2e 320×640 + клавиатура: новые раскладки могут уводить цели e2e за экран.
- Ветки от сведённой ветки после сквоша: `git rebase --onto origin/main <старая база>`.
