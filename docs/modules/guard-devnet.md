# guard: деплой на devnet (ранбук для человека)

Всё на devnet. Приватные ключи не покидают вашу машину и сервер: никому, кроме публичных адресов, ничего не отправляйте. Кошельки — файлы в `~/scry-keys/` (вне репозитория). Скрипт `apps/server/scripts/guard-admin.ts` читает файл admin сам, ключ не печатает, в mainnet работать не умеет (первым делом сверяет genesis hash devnet).

Размер `scry_guard.so` — 391360 байт (`anchor build`, 14.12). Аренда по `solana rent --url devnet`: ProgramData 1.0082 SOL (остаётся), аккаунт программы 0.0004 SOL, буфер деплоя 1.0082 SOL (временно, возвращается). На admin держите **2.5 SOL**: с запасом на пик (буфер и ProgramData, до 2.02 SOL + комиссии); чистый расход деплоя около 1.01 SOL, остальное возвращается. Формула: `solana rent (45 + размер .so)` плюс `solana rent 36` плюс `solana rent (37 + размер .so)` на пике. Новая версия .so больше — пересчитайте.

## 1. Ключи (публичные адреса отправлять можно)
```
mkdir -p ~/scry-keys && chmod 700 ~/scry-keys && export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
for k in program admin keeper drill; do solana-keygen new --no-bip39-passphrase -s -o ~/scry-keys/$k.json >/dev/null; echo $k $(solana-keygen pubkey ~/scry-keys/$k.json); done
```
Печатаются четыре публичных адреса. `program` — ключ самой программы (даёт Program ID), `admin` — fee payer и upgrade authority (потом admin в Config), `keeper` — подписывает `execute` на сервере, `drill` — authority Rug Drill. Адрес `program` пришлите лиду (часть 2), остальные нужны только вам.

## 2. Devnet SOL
Faucet: `solana airdrop 2 <ADDR> --url devnet` (лимиты бывают, тогда https://faucet.solana.com).
| адрес | сколько |
|---|---|
| admin | 2.5 SOL (деплой около 2.02 + init_config около 0.003 + комиссии) |
| drill | минимум 5.3 SOL на один setup, рекомендуем 6; меньше 50 SOL — предупреждение в логе, это нормально |
| keeper | минимум 0.01, рекомендуем 0.1 |

Keeper от admin: `solana transfer <KEEPER_ADDR> 0.1 --from ~/scry-keys/admin.json --fee-payer ~/scry-keys/admin.json --url devnet --allow-unfunded-recipient`. Баланс: `solana balance <ADDR> --url devnet`.

## 3. Смена Program ID (часть 2, делает лид)
Сделано 14.12: Program ID `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac` стоит в `declare_id!`, `Anchor.toml` и IDL (`programs/scry-guard/idl/`). Сервер адрес берёт из IDL, переменная `SCRY_GUARD_PROGRAM_ID` не нужна. Перед сборкой проверьте, что репозиторий обновлён: `grep -n declare_id programs/scry-guard/programs/scry-guard/src/lib.rs` и `grep -n -m1 '"address"' programs/scry-guard/idl/scry_guard.json` показывают адрес вашего `program`. Со старым адресом деплой пройдёт, а `init_config` упадёт с 4100 (DeclaredProgramIdMismatch).

## 4. Сборка и деплой
```
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.local/bin:$PATH"
cd programs/scry-guard && anchor build --ignore-keys
solana program deploy target/deploy/scry_guard.so --program-id ~/scry-keys/program.json --keypair ~/scry-keys/admin.json --upgrade-authority ~/scry-keys/admin.json --url devnet
```
Сборка медленная (минуты). Файл `target/deploy/scry_guard-keypair.json` — не ваш ключ программы, не используйте; `anchor keys sync` не запускайте никогда (перепишет `declare_id!` на этот случайный ключ). Деплой оборвался — верните SOL из буфера: `solana program close --buffers --authority ~/scry-keys/admin.json --keypair ~/scry-keys/admin.json --url devnet`, затем повторите. Деплой печатает `Program Id: <адрес program>`. Проверка:
```
solana program show <PROGRAM_ADDR> --url devnet
```
Должно быть: `Authority:` равен адресу admin, `Data Length: 391360` (или ваш размер). Если `Program Id` не совпал с адресом из п. 1, остановитесь и напишите лиду.

## 5. init_config
Команды из `apps/server` (от корня репозитория). Путь к ключу абсолютный. Keeper один (скрипт ставит его в оба слота); fee по умолчанию 0 (максимум 100 bps); второй quote mint по умолчанию wSOL (сервер взводит только с wSOL, USDC для devnet-потока не нужен; другой — `--quote-mint2 <addr>`). Treasury — любой ваш адрес, можно admin.
```
cd "$(git rev-parse --show-toplevel)/apps/server"
pnpm exec tsx scripts/guard-admin.ts init-config ~/scry-keys/admin.json --keeper <KEEPER_ADDR> --treasury <ADMIN_ADDR> --dry-run
```
Ожидаемо: первая строка `program: ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`, затем `simulation ok (admin <ADMIN_ADDR>)`, `dry run: nothing was sent`. Ошибка `this RPC is not devnet` — вы не на devnet; `simulation failed` с логом — не отправляйте, покажите лог лиду. Затем то же без `--dry-run`: печатает `signature: ...` и JSON Config (admin, keepers, paused false, allowed_quote_mints, exec_fee_bps 0, treasury). Повтор `init-config` невозможен (Config создаётся один раз); менять — `set-config` теми же аргументами. Проверка в любой момент:
```
pnpm exec tsx scripts/guard-admin.ts show-config
```
Без деплоя пишет `program account does not exist`, без init — `Config account does not exist`. Свой RPC (Helius) — `--rpc <url>`, ключ в URL нигде не печатается.

## 6. Сервер
1. На сервере в корне репозитория: `sudo mkdir -p infra/secrets`. С вашей машины: `scp ~/scry-keys/keeper.json ~/scry-keys/drill.json <сервер>:<репозиторий>/infra/secrets/`. Затем на сервере права: `sudo chown 1000:1000 infra/secrets/*.json && sudo chmod 400 infra/secrets/*.json`. Только scp/ssh, не через чат.
2. В `infra/.env` (формат проверен по `apps/server/src/config.ts`):
```
KEEPER_KEYPAIR=/run/scry-secrets/keeper.json
DRILL_AUTHORITY_KEYPAIR=/run/scry-secrets/drill.json
RECEIPT_CLUSTER=devnet
HELIUS_API_KEY=<ключ Helius>
```
Ключ подписи чеков (Ed25519 PKCS8 PEM в одну строку с `\n`) — в файл, не на экран:
`echo "RECEIPT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}')" >> infra/.env` (если строка с непустым значением уже есть, не дублируйте: старые чеки перестанут проверяться; пустая `RECEIPT_SIGNING_KEY=` из шаблона не мешает — действует последняя).
3. Rug Drill читает пакет из `drill-packs/` в репозитории на сервере (монтируется только для чтения). Без пакета `POST /v1/drill/setup` отвечает 503. Пакет `ice-20261205` лежит в репозитории (scry-0ow.79) и приезжает с автовыкаткой; новые делает `tools/drill-capture` (README, `drill.md`).
4. Перезапуск из корня репозитория на сервере, с override, как делает deploy.sh: `docker compose -f infra/docker-compose.yml $([ -f infra/docker-compose.override.yml ] && echo -f infra/docker-compose.override.yml) up -d`. Без override поднимется свой Caddy, а api выпадет из сети внешнего прокси — сайт перестанет отвечать. Таймер деплоя env сам не подхватит: он перезапускает стек только при новом коммите в main.

## 7. Проверка
`docker compose -f infra/docker-compose.yml logs worker | grep -E 'worker up|no keeper key|unreadable|no DRILL|drill packs'`
- должны быть: `worker up`, `drill packs` со slug вашего пакета;
- не должно быть: `no keeper key`, `KEEPER_KEYPAIR file is unreadable`, `no DRILL_AUTHORITY_KEYPAIR`. Ошибка запуска `DRILL_AUTHORITY_KEYPAIR: ... unreadable` — права или путь файла.
- `show-config`: адрес keeper в `keepers`, `paused: false`, wSOL в `allowed_quote_mints`.
- В приложении: Rug Drill, запуск drill, затем защищённая покупка на devnet и срабатывание Escape Hatch.
