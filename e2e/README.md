# e2e

Сценарии `docs/spec/ACCEPTANCE.md`. Пишет лид, воркерам только чтение (ADR-0003).

- `e2e/api/ac-<n>.test.ts` — vitest (корневой проект `e2e/api`): против кода пакетов или поднятого
  сервера (`SCRY_API_BASE`). Не реализовано — `it.skip`/`it.todo`, снимает лид при закрытии вехи.
- `e2e/maestro/ac-<n>.yaml` — Maestro на эмуляторе API 35 + Fake Wallet. Не входят в `scripts/verify`:
  лид запускает workflow `e2e` (`gh workflow run e2e.yml`, эмулятор раннера GitHub; на PR — при правке
  `e2e/maestro/`) перед закрытием вехи, итог — в `docs/state/MILESTONES.md`. Локально: `maestro test e2e/maestro/`.
