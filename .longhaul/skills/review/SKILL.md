---
name: review
description: Ревью задачи сабагентом-ревьюером в свежем контексте — approve или reject по чек-листу (ТЗ, ADR, инварианты, дубли, честность тестов); вердикт в метаданных задачи.
---

# review

1. `scripts/verify` на ветке задачи должен быть зелёным, иначе ревью не запускаем.
2. Claude Code: сабагент `reviewer`, `model` = `models.reviewer` из `scripts/hydrate profile`:
   > «Ревью задачи <id>, ветка <модуль>/<id>. Протокол — твой системный промпт.»
   Другая модель при частых пропусках: `codex exec "$(cat .longhaul/prompts/reviewer.md) Задача <id>, ветка <ветка>."`
3. Ответ начинается с `VERDICT: approve` или `VERDICT: reject`. Всё остальное — замечания.
4. Записать вердикт:
   ```bash
   bd update <id> --set-metadata review=approved                        # или
   bd update <id> --set-metadata review=rejected --set-metadata review_rejects=<n>
   bd comment <id> "review: <кратко замечания>"
   ```
5. `reject` 1 → новый воркер на ту же ветку с замечаниями. `reject` 2 → задача к лиду.
6. `batch`-режим: ревьюер получает список `<id>:<ветка>` и отвечает вердиктом на каждую.
