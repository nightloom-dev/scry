# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T14:47Z
- Веха: M0–M3 — апрув naezo получен (гейты закрыты человеком 10:02Z). Гейты artem и «общая демо» — за
  людьми/artem. e2e на main в CI: 7/7 зелёные (run 48985092985) — scry-0ow.32 закрыт.
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android. Сборки и e2e — только в CI
  (ноут 15 ГБ ОЗУ не тянет RN-сборку; локальный эмулятор остановлен по просьбе человека).
- e2e: workflow `e2e` — release x86_64 мок + Fake Wallet + Maestro; `gh workflow run e2e.yml --ref <ветка>`;
  артефакт `maestro` (скриншоты, report.xml, logcat). PR с e2e/maestro/** запускают e2e сами.
- Шаринг картинок — `scry-native.shareImage` (ADR-0020), expo-sharing удалён; A-58 закрыт.
- Сообщения artem: `bd list -t message --all --sort updated` регулярно.

## В работе

- scry-0ow.58 (#152, draft, approve): подсказки resolve тикера/tx на экране. Ждёт scry-0ow.59 artem
  (rwas/list в resolve ticker — иначе $NVDA станет «Тикер не найден», AC-10). Мержить после неё.
- #153: сценарий e2e readme-shots (AC-30) — PNG xray/discover/red-phone в артефакт; затем коммит в
  docs/screenshots.
- ADR-0019 (proposed): ждём ack artem (scry-wisp-5ld) → routes.ts radarVote auth jwt (лид) + mobile-задача
  «голосование без hasSgt, пометка unweighted», закрыть scry-40v.

## Следующий шаг

1. Скриншоты README из артефакта #153 → docs/screenshots (лид).
2. После ack ADR-0019 — контракт и mobile-задача.
3. После 0ow.59 — мерж #152 (снять draft, CI).
4. artem bx5.1: счётчик тестов не видит describe.skipIf (.longhaul/verify.toml) — не срочно.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: ack ADR-0019; 0ow.59 (RWA в resolve); params сигналов S2, S4–S8 (0ow.38); сверка check.* с
  priceCheck (0ow.35); вторичная сортировка ленты инцидента (одинаковый ts).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase google-services.json (0ow.6),
  VPS+домен (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy, apps/mobile/assets/coingecko/).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52, S3.md).

## Окружение

- Release не debuggable: `run-as` не работает — `adb root` (образ google_apis userdebug).
- Время в журнал — только `date -u` (UTC = local − 2 ч).
- bd (Dolt на longhaul-vps через tailscale DERP) иногда недоступен ~1 мин — повторить.
- Worktree: agent-aa1879f8 (0ow.18, locked).

## Риски

- Release-only баги (ассеты, шаринг) не видны в dev — e2e в CI на release перед мержем UI-правок.
- Android 10+ не показывает заголовок chooser для ACTION_SEND («Sharing image»).
- Безопасность нативного кода: воркеры уже приносили дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Maven Central отвечает 429 на CI android — перезапуск джоба.
- Maestro: подстроки — `.*текст.*`; цели ниже экрана — scrollUntilVisible.
