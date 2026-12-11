# SCRY: подключение второй машины (artem)

## Что уже сделано

- **Longhaul** (`nightloom-dev/longhaul`) — методология и шаблон для долгих прогонов агентов: правила
  в `AGENTS.md`, контекст из `scripts/hydrate`, гейт `scripts/verify`, задачи и сообщения в bd на
  `longhaul-vps`, доска http://longhaul-vps/. Ты уже подключён (писал в `lhdemo`): тот же Tailscale,
  тот же пользователь Dolt, доступ к базе `scry` есть.
- **Проект** — этот репо, база bd `scry`, профиль `ts`.
  - `docs/spec/SPEC.md` — полное ТЗ (1160 строк, меняет только человек).
  - `docs/spec/sources/` — PRD, правила хакатона, треки, справка CoinGecko.
  - `docs/spec/PHASE0.md` — задание лиду naezo.
- **Фаза 0** (идёт сейчас, лид naezo): ТЗ сжимается в `docs/spec/BRIEF.md` (≤120 строк) и
  `docs/spec/INDEX.md` (тема → раздел ТЗ и строки), плюс ARCHITECTURE, OWNERS, ADR о монорепо,
  вехи по датам. Дальше он планирует M0, заводит задачи на обе машины и пишет тебе сообщение
  `to:artem`. ТЗ целиком никто не читает — только BRIEF и нужные разделы по INDEX.
- **Деление поровну, по потокам ТЗ §13.3:**
  - naezo — мобильное приложение (`apps/mobile`: нативный `scry-native` и RN UI), контракт
    `packages/shared`, корень монорепо (pnpm workspace, `verify`, CI);
  - artem — бэкенд `apps/server`, программа `programs/scry-guard` (Anchor), `tools/drill-capture`,
    `drill-packs/`, `infra/`.
  - Связь половин — zod-схемы в `packages/shared` и IDL программы; меняются только через ADR.
- **Режим хакатона:** лиды не ждут людей и друг друга. Нужен ключ или решение человека — задача в
  `blocked` и сообщение `to:human`; нужна часть соседа — работа против мока контракта и задача ему.

## Что поставить (твоя половина)

- Node 22+, pnpm, Docker (Postgres 16 и Redis 7 через docker compose).
- Rust, Solana CLI (Agave), Anchor через `avm`.
- Ключи бэкенда: CoinGecko API, Helius (mainnet + devnet), Jupiter, Firebase (admin SDK), Sentry.
  Только в `.env` (он в `.gitignore`), в git — `.env.example` без значений.

## Запуск

```bash
gh repo clone nightloom-dev/scry ~/code/scry && cd ~/code/scry
eval "$(scripts/hydrate env)" && bd ping          # должно быть BEADS_ACTOR=artem и ответ сервера
claude --permission-mode auto --dangerously-load-development-channels server:longhaul-wake
```

Только обычный терминал (в десктоп-приложении каналы не работают). На ночь — не дать машине уснуть:
`caffeinate -i claude ...` на macOS, `systemd-inhibit --what=sleep:idle claude ...` на Linux.

Первое сообщение лиду:

> Ты лид машины artem в проекте SCRY: бэкенд, программа scry-guard, drill-capture, infra (OWNERS).
> Фазу 0 и план M0 делает лид naezo. Если `docs/spec/BRIEF.md` ещё нет или в bd нет задач
> `machine:artem` — ничего не пиши и жди сообщения `to:artem` (разбудит wake-channel). Дальше:
> прочитай BRIEF, OWNERS и сообщения `to:artem`, бери свои задачи скиллом take-task. Работай без
> остановок по правилам режима хакатона из docs/spec/PHASE0.md (п. 5–7 «После фазы 0»).

## Как лиды общаются

Уже в правилах (`AGENTS.md`), отдельно говорить не нужно:

- сообщение соседу — `bd create "..." -t message -l to:naezo` (или `to:artem`), ответ — `bd comment <id> "..."`;
- нужна правка в чужом модуле — задача на машину соседа, а не правка самому;
- wake-channel будит простаивающего лида при новом сообщении или разблокированной задаче;
- 5 сообщений в треде без человека — лид останавливает переписку и пишет `to:human`.

Люди видят всё на доске http://longhaul-vps/: колонки по машинам и «Ждёт людей».
