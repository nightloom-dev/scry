# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T20:40Z
- Веха: M0–M3 — апрув naezo получен. Гейты artem и «общая демо» — за людьми/artem.
- Текущая работа: перенос дизайна v2 (решение человека) — эпик scry-edi, макеты в docs/design/v2 (#166 в main),
  ADR-0021. Параллельно 2–4 агента (решение человека), сборки/e2e — только в CI.
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android.
- e2e: `gh workflow run e2e.yml --ref <ветка>`; артефакт `maestro`. `e2e/maestro/design-shots.yaml` (#167)
  снимает экраны с именами макетов — сравнивать с docs/design/v2/png.

## В работе (эпик scry-edi)

- edi.1 (mobile/scry-edi.1, approve после 1 reject): токены, Geist, тёмная тема, Text, бейджи, атрибуция,
  Blink/ScanLine. Перебазировать на main (#166 сквошнут) после ревью edi.2/15/16 → PR → CI → мерж.
- edi.2 (mobile/scry-edi.2, от edi.1): кнопки, HoldButton 1,5 с, контролы, таб-бар, шапка, баннер, FactRow — ревью.
- edi.15 (mobile/scry-edi.15, от edi.1): картинка для шаринга — ревью.
- edi.16 (native/scry-edi.16, от edi.1): Red Phone 4 варианта + анимации, colors.xml scry_* — ревью.
- edi.20 (native/scry-edi.20, от edi.16): виджет щитов (ADR-0023) — воркер.
- Стек веток: после мержа edi.1 остальные перебазировать (`git rebase --onto origin/main 531158b`).

## Открытые PR

- #165 ADR-0019 accept + routes radarVote jwt: verify красный — 2 теста artem в radar.test.ts ждут 403
  (scry-wisp-qff). После — мерж, закрыть scry-40v, scry-9t0.45 (blocked edi.8).
- #167 CI: зеркало Maven (Google), JUnit только :scry-native, design-shots.yaml — ждёт maestro.
- #168 ADR-0022 NoticePush (draft) — ждёт ack artem (scry-wisp-wqj); после — edi.18.

## Следующий шаг

1. Вердикты ревью edi.2/15/16 → правки/approve; затем перебазировка стека и PR по очереди.
2. Следом воркеры: edi.3 (онбординг), edi.4 (Shields), edi.5 (Discover/History), edi.6 (Settings),
   edi.11 (шторка) — все от edi.2; edi.17 от edi.16; edi.19 (плитка).
3. docs/modules/mobile.md: `LevelBadge` → примитивы lib/ui — после мержа edi.1.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: тесты radar (scry-wisp-qff), ack ADR-0022 (scry-wisp-wqj), PublicReceipt и суффикс push
  (scry-wisp-9h6), отправка WidgetPush §4.11 (scry-wisp-p2p); bx5.1 describe.skipIf — не срочно.
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase (0ow.6), VPS+домен
  (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy, apps/mobile/assets/coingecko/).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52).

## Окружение

- Ноут 15 ГБ: Gradle/эмулятор локально не запускать; перед новым агентом — `free -g`.
- Время в журнал — только `date -u`. bd (Dolt через tailscale) иногда недоступен ~1 мин — повторить.
- Worktree: agent-aa1879f8 (0ow.18, locked); lead-a19 (#165), lead-a22 (#168), lead-ci (#167).

## Риски

- Атрибуция: макеты пишут «Data: CoinGecko», по SPEC §4.13 — «Powered by CoinGecko API» (A-81).
- Kotlin без локальной сборки — ошибки компиляции видны только в CI android; ревью строго.
- Maestro сравнивает текст без учёта регистра (uppercase label безопасен); подстроки — `.*текст.*`.
- CI android: сторонние JUnit (expo, view-shot) флакали — в #167 гоняем только :scry-native.
