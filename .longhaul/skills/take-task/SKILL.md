---
name: take-task
description: Взять ready-задачу своей машины через атомарный --claim, отдать воркеру в отдельной worktree, прогнать ревью и довести до мержа PR и закрытия в bd. Основной рабочий цикл лида.
---

# take-task

## 0. Профиль и ёмкость

```bash
scripts/hydrate profile          # machine, max_workers, review, review_batch, models.*
bd list --status in_progress --label machine:<м> --json   # сколько воркеров уже работает
```
Не больше `max_workers` воркеров одновременно.

## 1. Взять

```bash
bd ready --label machine:<м> --exclude-type epic,gate,message,decision
bd update <id> --claim          # падает, если задачу уже взяли — бери следующую
```
Задачи `decision` своей машины — не воркеру, а тебе: скилл `write-adr`.

## 2. Воркер

Claude Code: сабагент `worker` (своя worktree), `model` = `models.worker`, в фоне:
> «Задача <id>. Первым делом `scripts/hydrate worker <id>`, ветка `<модуль>/<id>`.»

Внешний CLI (по желанию, другая модель):
```bash
git worktree add .longhaul/tmp/wt-<id> -b <модуль>/<id>
codex exec -C .longhaul/tmp/wt-<id> -s workspace-write -c sandbox_workspace_write.network_access=true \
  "$(scripts/hydrate worker <id>)" < /dev/null
git -C .longhaul/tmp/wt-<id> add -A && git -C .longhaul/tmp/wt-<id> commit -m "<id>: ..."   # коммит за Codex
# или OpenCode:
(cd .longhaul/tmp/wt-<id> && opencode run --agent worker --auto "$(scripts/hydrate worker <id>)")
```

## 3. Отчёт воркера

- Создал `decision` → задача ждёт ADR (`write-adr`), потом новый воркер с той же веткой.
- `verify` красный → новый воркер на ту же ветку с выводом verify.
- Зелёный → ревью.

## 4. Ревью (скилл `review`)

`review = each` — сразу; `batch` — копи `review_batch` задач. `reject` → новый воркер на ту же
ветку с замечаниями; второй `reject` — задача к тебе: переформулируй, разрежь или ADR.

## 5. PR и мерж

```bash
git push -u origin <модуль>/<id>
gh pr create --head <модуль>/<id> --title "<id>: <заголовок>" --body "bd: <id>. <итог>. verify: green, review: approved"
bd update <id> --set-metadata pr=<url> --set-metadata review=approved
gh pr checks <url> --watch      # CI гоняет тот же scripts/verify
gh pr merge <url> --squash --delete-branch
bd close <id> --reason "<итог>, PR <url>" --suggest-next
git worktree remove <путь worktree> 2>/dev/null; git pull --rebase --autostash
```

## 6. Сразу записать (до следующей задачи)

- `docs/state/STATE.<м>.md` — перезаписать: веха, последняя принятая задача, активные воркеры,
  следующий шаг, блокеры (≤60 строк).
- `docs/state/JOURNAL.md` — одна строка: `- <UTC> [<м>] <id> — что сделано; узнали: ...`.
- Если `--suggest-next` показал разблокированное у соседа — ничего не делай: его разбудит wake-channel.
- Доки коммитятся пачкой через PR ветки `lead/<м>-state-<время>` (`gh pr checks --watch`, затем
  `gh pr merge --squash`; `--auto` работает только при защите `main`);
  до коммита источник восстановления — локальные файлы.
