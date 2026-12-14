# Модуль shared (`@scry/shared`)

- Владелец: naezo (см. OWNERS)
- Пути: `packages/shared/`
- Контракты: сам является контрактом между половинами (ARCHITECTURE.md «Контракт между половинами»)
- Связанные ADR: ADR-0003, ADR-0010 (Kotlin-копии `AlarmPush`, ack — INV-11); proposed — ADR-0007, ADR-0008, ADR-0011,
  ADR-0015, ADR-0016

## Назначение

Общий пакет без зависимостей от приложений: zod-схемы DTO API v1, константы, грамматика извлечения
сущностей, тест-векторы, фикстуры для моков. SPEC: §5.2 (406–445), §5.5.5 (566–581), §4.4 (268–283),
§3.4 (167–172).

## Публичный API

- `src/api/` (защищён: только лид через ADR) — схемы запросов/ответов §5.2, `Verdict`, `Fact`,
  `ApiError`, WS-сообщения `live`, FCM payload (`alarm`, `widget`), `GuardStatus`, `Cluster`; `community.ts` —
  радар, Discover, квитанции, SKR, drill.
  `routes.ts` — таблица маршрутов (method, path, auth, схемы) для клиента и сервера, `buildPath`, `RPC_PATH`;
  `auth.ts` — `INSTALL_HEADER`, `AUTH_HEADER`. Принято: ADR-0007 (`incidentAck.auth = 'install'`), ADR-0008 (`ArmRequest.floorPct` nullable,
  итог `floorPct` в квоте и prepare), ADR-0011 (`RadarSummary.savingFlagIds`), ADR-0015 (повтор `txConfirm` идемпотентен),
  ADR-0016 (`ago` — секунды; фикстуры `xrayToken*.danger` — scry-9t0.37).
- `src/entities.ts` — `extractEntities(text)`: полный/обрезанный адрес, тикер, ссылки, время поста;
  `toEntityInputs` (→ вход `resolve`), `ocrVariants` (коррекция OCR), `isBase58Pubkey`. Тест-векторы
  `test-vectors/entities.json` — их же проходит Kotlin `EntityGrammar.kt` (native).
- `src/constants.ts` — `APP_NAME`, ID PumpSwap/DAMM v2, минты WSOL/USDC/SKR, SGT, URL атрибуции;
  `SCRY_GUARD_PROGRAM_ID` — адрес `scry_guard` на devnet (как в IDL `programs/scry-guard/idl`).
- `fixtures/` — эталонные ответы API (в т.ч. `receipt.json` для `POST /v1/receipts`, scry-9t0.27); мок-клиент mobile
  отдаёт их через `api()` со схемами (`client.test.ts`, `fixtures.test.ts`).
- Экспорты пакета: `.`, `./fixtures/*`, `./test-vectors/*`.

## Зависит от

`zod`. Ничего из `apps/`, `tools/`, `programs/` (`depcruise:shared-is-leaf`).

## Заметки для воркера

Меняешь `entities.ts` — меняй тест-векторы и проверяй, что `EntityGrammar.kt` не разошёлся (JUnit на тех же векторах).
Меняешь `AlarmPush`, `IncidentAckRequest`, `routes.incidentAck` — правь Kotlin-копии в той же ветке (INV-11).
