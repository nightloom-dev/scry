# STATE naezo

> Перезаписывается лидом после каждой принятой задачи. ≤60 строк. Это «где мы сейчас», не история.

- Обновлено: 2026-12-12T12:36Z
- Веха: M0–M3 — апрув naezo получен (гейты scry-wfb/6oa/9g5/9mh закрыты человеком 10:02Z). Гейты artem
  и «общая демо» — за людьми/artem. M1 e2e в CI зелёные (кроме сервера artem); M2 — AC-26 ждёт scry-9t0.39.
- Репо публичный: GitHub Actions работает — гейт мержа снова CI (verify + android) + ревью; Kotlin мержим по CI.
- e2e: workflow `e2e` (#131, #134) — release x86_64 мок + Fake Wallet + Maestro на эмуляторе раннера (4 ядра,
  4 ГБ), артефакт `maestro` (скриншоты, report.xml, logcat). Запуск: `gh workflow run e2e.yml --ref <ветка>`.
  Последний прогон 48973049021: 6/7 (AC-26 — баг приложения 9t0.39).
- Локальный Gradle разрешён людьми, но ноут (15 ГБ ОЗУ) не тянет RN-сборку рядом с остальным — сборки и e2e
  только в CI. Kotlin in-process в Gradle → OOM Metaspace (не использовать).
- pnpm 12: `allowBuilds: esbuild: false` в pnpm-workspace.yaml (#130), иначе CI install падает.

## Следующий шаг

1. scry-9t0.39 (воркер): «Could not share the card» в release → e2e AC-26 на ветке → мерж.
2. Закрыть scry-0ow.32 (прогон e2e M1) после зелёного полного прогона на main.
3. Скриншоты README (AC-30) — снять Maestro takeScreenshot в CI e2e (задача после 9t0.39).
4. artem: scry-g9b (ago числом, повтор tx/confirm), refId exit/disarm (0ow.35/.36), floorPct auto (0ow.35).

## Ждёт людей / соседа

- Гейты artem: scry-8tk, scry-880, scry-5xj, scry-0gt; «общая демо»: scry-1gn, scry-86s, scry-1he, scry-arb.
- Люди: ключ подписи APK + GOOGLE_SERVICES_JSON_BASE64 (scry-wisp-ivx), Firebase google-services.json (0ow.6),
  VPS+домен (scry-wisp-oq3), логотип CoinGecko (0ow.18 / scry-2zy: SVG/PNG light+dark в
  apps/mobile/assets/coingecko/ — brand.coingecko.com за Cloudflare).
- Seeker: S3 «звонок виден» ≤5 с, TTID шторки, OCR ≤800 мс, гарнитура/громкость TTS (A-52, S3.md).

## Окружение

- e2e локально (если понадобится): AVD scry35, emulator-5554; Fake Wallet ~/Android/apks/fakewallet-v1-debug.apk
  (= релиз solana-mobile wallet-standard-mobile@0.7.2, sha256 в e2e.yml); Maestro ~/.maestro/maestro/bin 2.13.0.
- Локальная сборка — только в systemd-scope с потолком памяти и сторожем свопа:
  /tmp/claude-1000/s/845612124446/scratchpad/gradle-capped.sh (MemoryHigh 5,5 ГБ, своп ≤1–2 ГБ, 8 ядер).
- Release не debuggable: `run-as` не работает — `adb root` (образ google_apis userdebug).
- Время в журнал — только `date -u` (UTC = local − 2 ч).
- Диск /data ~71 ГБ свободно; worktree со сборками по 10–20 ГБ — смерженные удалять.
- Остались worktree: agent-aaa07e28 (0ow.32, locked), agent-aa1879f8 (0ow.18, locked), lead-gradle (сборка
  main+#85, можно удалить).

## Риски

- ОЗУ 15 ГБ: RN-сборка упирается в память, не в ядра (давление 97% при 4,5 ГБ на сборку) — сборки в CI.
- Цепочки PR конфликтуют по en.ts/overlay-root.tsx/overlay-flow.ts/fixtures.ts.
- Release-only баги (ассеты, view-shot) не видны в dev — e2e в CI на release перед мержем UI-правок.
- Безопасность нативного кода: воркеры дважды несли дыры (file:// / tmp_img, декод-бомба) — ревью строго.
- Maestro сравнивает текст целиком: подстроки — `.*текст.*`; цели ниже экрана — scrollUntilVisible.
