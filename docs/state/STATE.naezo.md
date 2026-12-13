# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-13T03:23Z
- Веха: M0–M3 — апрув naezo получен. Гейты artem и «общая демо» — за людьми/artem.
- Перенос дизайна v2 (эпик scry-edi, ADR-0021) завершён и закрыт; ADR-0022 (NoticePush) accepted, натив в main.
  Параллельно 2–4 агента (решение человека), сборки/e2e — только в CI (минуты ограничены — e2e на пачку).
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android; UI — e2e перед мержем пачки.
- e2e: `gh workflow run e2e.yml --ref <ветка>`; артефакт `maestro`; design-shots.yaml — экраны с именами макетов.

## В main (scry-edi — закрыт)

- Все макеты v2: примитивы lib/ui, онбординг/Judge, Shields, Discover/History, Settings, шторка, share card,
  Incident/Exit/Receipt, X-Ray (токен, кошелёк, тикер, RWA), ArmGuard/подпись, сделка, песочница/Drill,
  уведомления/пузырь/чипы, виджет, плитка QS. heroui-native и tailwind-* удалены (#198, #202).
- ADR-0022 accepted (#168); натив NoticePush и повторный alarm без второго звонка (#203, CI android + JUnit).
- После эпика: #205 scry-9t0.55 (ошибки сделок/чаевых по коду error.<code>, cluster_mismatch), #207 scry-5vh
  (тон Red Phone при 2→3, Open/Exit снимают notice, без notice при звонке), #208 scry-8b8 (uniwind/tailwindcss
  удалены; тёмная схема процесса — Appearance.setColorScheme в use-theme).

## В работе

- #206 scry-9t0.45 (draft, approve): голос Crowd Radar без SGT, пометки до/после голоса. Мержить после #165.
- #165 ADR-0019 accepted (routes.radarVote.auth jwt): перенесён на main, verify красный только на 2 тестах
  radar сервера (ждут 403) — правит artem (scry-9t0.47). Сервер берёт guard из контракта: без #165 голос
  без SGT получает отказ.

## Следующий шаг

1. После фикса тестов artem — мерж #165, затем #206 (снять draft, CI).
2. decision scry-qtf (поля макетов вне контракта, A-97) — решают люди/artem.
3. Скриншоты README (docs/screenshots) — пересобрать из e2e на дизайне v2, по желанию людей.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: notice с сервера (scry-9t0.49), heartbeatAt в GET /v1/guards (scry-wisp-5vt), тесты radar для
  #165 (scry-wisp-qff), PublicReceipt и суффикс push (scry-wisp-9h6),
  WidgetPush §4.11 (scry-wisp-p2p).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase (0ow.6), VPS+домен
  (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52);
  плитка QS на API 33+ (статус после системного диалога), RU-подписи кнопок на крупном шрифте.

## Окружение

- Ноут 15 ГБ: Gradle/эмулятор локально не запускать; перед новым агентом — `free -g`.
- Время в журнал — только `date -u`. bd (Dolt через tailscale) иногда недоступен ~1 мин — повторить.
- Worktree: agent-aa1879f8 (0ow.18, locked); lead-a19 (#165); agent-a3c944a8 (#206); lead-docs2 (этот PR).

## Риски

- Kotlin без локальной сборки — ошибки компиляции видны только в CI android; ревью строго.
- Экран e2e 320×640 + клавиатура: новые раскладки могут уводить цели e2e за экран.
- Ветки от сведённой ветки после сквоша: `git rebase --onto origin/main <старая база>`; после ребейза
  verify идёт в CI на новой базе (зависимые изменения main могут сломать сборку — edi.19 TS2741).
- Maestro сравнивает текст узла целиком: атрибуция — отдельный узел «Powered by CoinGecko API».
