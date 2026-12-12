# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T13:55Z
- Веха: M0–M3 — апрув naezo получен (гейты закрыты человеком 10:02Z). Гейты artem и «общая демо» — за
  людьми/artem. M1 e2e в CI зелёные; M2 — AC-26 ждёт scry-9t0.39.
- Гейт мержа: CI (verify + android) + ревью; Kotlin мержим по CI android. Сборки и e2e — только в CI
  (ноут 15 ГБ ОЗУ не тянет RN-сборку; локальный эмулятор scry35 остановлен по просьбе человека).
- e2e: workflow `e2e` — release x86_64 мок + Fake Wallet + Maestro; `gh workflow run e2e.yml --ref <ветка>`;
  артефакт `maestro` (скриншоты, report.xml, logcat). Последний прогон на main: 6/7 (AC-26).
- Сообщения artem: смотреть `bd list -t message --all --sort updated` регулярно (пропустил 3 штуки утром).

## В работе

- scry-9t0.39 (#146): причина AC-26 найдена по logcat — expo-sharing держит pendingPromise после шаринга
  из песочницы (OverlayActivity в другом task). Песочница теперь шарит нативно (ScryNative.shareImage, свой
  FileProvider cache-path). Ждём: ревью (безопасность путей), CI android (перезапуск после 429 Maven
  Central), e2e run 48981919965.
- scry-0ow.50 (ключи ленты инцидента): ре-ревью после reject 1 (фикстура по notifier.ts из PR #139 artem;
  n повтора = номер повтора 1–2).
- ADR-0019 (#144, proposed): radarVote.auth → jwt, без SGT — weighted:false. Ждём ack artem
  (scry-wisp-5ld) → правка routes.ts (лид) + mobile-задача «голосование без hasSgt, пометка unweighted»,
  закрыть scry-40v.

## Следующий шаг

1. Мерж #146 после approve + CI + e2e AC-26 зелёный; затем полный e2e на main → закрыть scry-0ow.32.
2. Мерж 0ow.50 после approve.
3. Скриншоты README (AC-30) — Maestro takeScreenshot в CI e2e.
4. artem bx5.1: счётчик тестов не видит describe.skipIf (.longhaul/verify.toml) — не срочно.

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- artem: ack ADR-0019; params сигналов S2, S4–S8 (detector 0ow.38); вторичная сортировка ленты (одинаковый ts).
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase google-services.json (0ow.6),
  VPS+домен (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy, apps/mobile/assets/coingecko/).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52, S3.md).

## Окружение

- Release не debuggable: `run-as` не работает — `adb root` (образ google_apis userdebug).
- Время в журнал — только `date -u` (UTC = local − 2 ч).
- Worktree: agent-aaa07e28 (0ow.32, locked), agent-aa1879f8 (0ow.18, locked), lead-gradle (можно удалить).

## Риски

- Release-only баги (ассеты, шаринг) не видны в dev — e2e в CI на release перед мержем UI-правок.
- expo-sharing: любой шаринг, уводящий в другой task, блокирует следующий shareAsync до рестарта процесса.
- Безопасность нативного кода: воркеры уже приносили дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Maven Central отвечает 429 на CI — перезапуск джоба.
- Maestro: подстроки — `.*текст.*`; цели ниже экрана — scrollUntilVisible.
