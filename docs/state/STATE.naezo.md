# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-13T11:02Z
- Веха: M0–M3 — апрув naezo получен. Гейты artem и «общая демо» — за людьми/artem. Идёт M2 (эпик scry-9t0).
- Дизайн v2 (scry-edi, ADR-0021) в main целиком. Поля макетов — в контракте (ADR-0024, необязательные).
  Параллельно 2–4 агента (решение человека), сборки/e2e — только в CI (минуты ограничены — e2e на пачку).
- Гейт мержа: CI (verify + android) + ревью; Kotlin — по CI android; UI — e2e на пачку, скриншоты смотрю сам.
- e2e: `gh workflow run e2e.yml --ref <ветка>`; артефакт `maestro`; design-shots.yaml — экраны с именами макетов.

## В main за 13.12

- #211 ADR-0024 (scry-qtf): `price1h`, `liveFlow`, `CloneCandidate.level/note`, кошелёк (verdict+kind, pnl30d,
  fundedBy, rugDeployerTransfers, pastCalls, viewer, recentTrades), RWA (verdict, 24h, backing, redeemable,
  personal), `feeUsd`, `fill`. Shared-фикстуры без новых полей (тесты сервера сверяют ключи) — примеры в моке mobile.
- #213 scry-0ow.18: логотип CoinGecko (CG-Lockup из Brand Kit человека) в атрибуции и share card.
- #218 e2e: шторка — ждать вердикт, потом прокрутка до Buy (график «Price · 1h» уводит Buy ниже 320×640).
- #165 ADR-0019 (radarVote.auth jwt, тесты radar artem) и #206 scry-9t0.45 (голос без SGT с пометкой unweighted).
- #215 scry-9t0.58 (Price · 1h, Live flow, уровень/описание кандидата), #219 scry-9t0.64 (прогресс drill setup).
- #216 scry-9t0.57 (X-Ray кошелька), #223 scry-9t0.59 (RWA verdict/Backing/You, Fee ≈, fill, Recent trades).
  Mobile-сторона ADR-0024 закрыта; без серверных полей блоки скрыты (данные только в моке).

## В работе

- Нет. Готовых задач naezo, кроме scry-0ow.69 (ждёт решения человека), нет.

## Следующий шаг

1. Сервер ADR-0024 — artem (scry-9t0.60, .61): после его мержа проверить X-Ray на реальном сервере.
2. Ответить на открытые сообщения artem (bd list -t message --label to:naezo --status open), закрыть устаревшие.

## Ждёт людей / соседа

- Человек: allowlist `drill-packs/.*.json` в .gitleaks.toml (scry-wisp-0cs, scry-0ow.69; человек artem согласен).
- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem (машина на паузе с 09:32Z): NoticePush (scry-9t0.49), heartbeatAt (scry-wisp-5vt), WidgetPush (scry-wisp-p2p).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase (0ow.6), VPS+домен
  (scry-wisp-oq3). Сайта/лендинга нет; для dApp Store нужны сайт и Privacy/Terms (SPEC §11, §15) — не заведено.
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52).

## Окружение

- Ноут 15 ГБ: Gradle/эмулятор локально не запускать; перед новым агентом — `free -g`.
- pnpm пропал из PATH (бинарник в ~/.local/share/pnpm исчез ~09:03Z): агентам — `corepack enable
  --install-directory <scratchpad>/bin` + PATH; в домашний каталог ничего не ставить. Docker агентам недоступен.
- Время в журнал — только `date -u`. bd (Dolt через tailscale) иногда недоступен ~1 мин — повторить.

## Риски

- gitleaks в CI читает историю ВСЕХ веток: ключ i18n с цифрой (`key: 'a.v2.b'`) = generic-api-key и красный
  gitleaks у всех PR обеих машин; лечится только переписыванием ветки. В ключах — только [a-zA-Z_.-].
- Kotlin без локальной сборки — ошибки компиляции видны только в CI android; ревью строго.
- Экран e2e 320×640: новые блоки уводят цели за край — смотреть скриншоты артефакта, а не только pass.
- Ветки от сведённой ветки после сквоша: `git rebase --onto origin/main <старая база>`.
- Maestro сравнивает текст узла целиком: атрибуция — отдельный узел «Powered by CoinGecko API».
