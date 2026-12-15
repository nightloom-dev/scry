# guard: devnet deployment runbook

Everything is on devnet. Private keys never leave your machine and the server: share only public addresses. The wallets are files in `~/scry-keys/` (outside the repository). The script `apps/server/scripts/guard-admin.ts` reads the admin file itself, never prints the key, and cannot work on mainnet (it first checks the devnet genesis hash).

The size of `scry_guard.so` is 391360 bytes (`anchor build`). Rent per `solana rent --url devnet`: ProgramData 1.0082 SOL (stays), the program account 0.0004 SOL, the deploy buffer 1.0082 SOL (temporary, returned). Keep **2.5 SOL** on admin: this leaves headroom for the peak (buffer and ProgramData, up to 2.02 SOL + fees); the net cost of the deploy is about 1.01 SOL, the rest is returned. The formula: `solana rent (45 + .so size)` plus `solana rent 36` plus `solana rent (37 + .so size)` at the peak. If a new version of the .so is larger, recompute.

## 1. Keys (public addresses are safe to share)
```
mkdir -p ~/scry-keys && chmod 700 ~/scry-keys && export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
for k in program admin keeper drill; do solana-keygen new --no-bip39-passphrase -s -o ~/scry-keys/$k.json >/dev/null; echo $k $(solana-keygen pubkey ~/scry-keys/$k.json); done
```
Four public addresses are printed. `program` is the key of the program itself (it gives the Program ID), `admin` is the fee payer and upgrade authority (later the admin in Config), `keeper` signs `execute` on the server, `drill` is the Rug Drill authority. The `program` address must match the id in the repository (step 3).

## 2. Devnet SOL
Faucet: `solana airdrop 2 <ADDR> --url devnet` (it is rate-limited; if refused, use https://faucet.solana.com).
| address | how much |
|---|---|
| admin | 2.5 SOL (deploy about 2.02 + init_config about 0.003 + fees) |
| drill | at least 5.3 SOL per setup, 6 recommended; below 50 SOL a warning is logged, which is normal |
| keeper | at least 0.01, 0.1 recommended |

Keeper from admin: `solana transfer <KEEPER_ADDR> 0.1 --from ~/scry-keys/admin.json --fee-payer ~/scry-keys/admin.json --url devnet --allow-unfunded-recipient`. Balance: `solana balance <ADDR> --url devnet`.

## 3. Program ID
Program ID `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac` is set in `declare_id!`, `Anchor.toml` and the IDL (`programs/scry-guard/idl/`). The server takes the address from the IDL; the variable `SCRY_GUARD_PROGRAM_ID` is not needed. Before building, check that the repository is up to date: `grep -n declare_id programs/scry-guard/programs/scry-guard/src/lib.rs` and `grep -n -m1 '"address"' programs/scry-guard/idl/scry_guard.json` show the address of your `program`. With an old address the deploy succeeds, but `init_config` fails with 4100 (DeclaredProgramIdMismatch). This runbook redeploys with the existing key of `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`; a new `program` key needs a new id in `declare_id!`, both `[programs.*]` entries of `Anchor.toml` and the IDL.

## 4. Build and deploy
```
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.local/bin:$PATH"
cd programs/scry-guard && anchor build --ignore-keys
solana program deploy target/deploy/scry_guard.so --program-id ~/scry-keys/program.json --keypair ~/scry-keys/admin.json --upgrade-authority ~/scry-keys/admin.json --url devnet
```
The build is slow (minutes). The file `target/deploy/scry_guard-keypair.json` is not your program key, do not use it; never run `anchor keys sync` (it would rewrite `declare_id!` to that random key). If the deploy was interrupted, get the SOL back from the buffer: `solana program close --buffers --authority ~/scry-keys/admin.json --keypair ~/scry-keys/admin.json --url devnet`, then repeat. The deploy prints `Program Id: <address of program>`. Check:
```
solana program show <PROGRAM_ADDR> --url devnet
```
Expected: `Authority:` equals the admin address, `Data Length: 391360` (or your size). If `Program Id` does not match the address from step 1, stop: the repository holds a different id (step 3).

## 5. init_config
Run the commands in `apps/server` (the `cd` below starts from the repository root). The key path is absolute. There is one keeper (the script puts it in both slots); the fee is 0 by default (maximum 100 bps); the second quote mint is wSOL by default (the server arms only with wSOL, USDC is not needed for the devnet flow; another one: `--quote-mint2 <addr>`). The treasury is any address of yours, it can be admin.
```
cd "$(git rev-parse --show-toplevel)/apps/server"
pnpm exec tsx scripts/guard-admin.ts init-config ~/scry-keys/admin.json --keeper <KEEPER_ADDR> --treasury <ADMIN_ADDR> --dry-run
```
Expected: the first line `program: ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`, then `simulation ok (admin <ADMIN_ADDR>)`, `dry run: nothing was sent`. The error `this RPC is not devnet` means you are not on devnet; `simulation failed` with a log: do not send; read the log first. Then the same without `--dry-run`: it prints `signature: ...` and the Config JSON (admin, keepers, paused false, allowed_quote_mints, exec_fee_bps 0, treasury). `init-config` cannot be repeated (Config is created once); to change it use `set-config` with the same arguments. A check at any moment:
```
pnpm exec tsx scripts/guard-admin.ts show-config
```
Without a deploy it prints `program account does not exist`, without init `Config account does not exist`. Your own RPC (Helius): `--rpc <url>`, the key in the URL is never printed.

## 6. Server
1. On the server, in the repository root: `sudo mkdir -p infra/secrets`. From your machine: `scp ~/scry-keys/keeper.json ~/scry-keys/drill.json <server>:<repository>/infra/secrets/`. Then set permissions on the server: `sudo chown 1000:1000 infra/secrets/*.json && sudo chmod 400 infra/secrets/*.json`. Copy keys only over scp or ssh, never through chat.
2. In `infra/.env` (the format is checked against `apps/server/src/config.ts`):
```
KEEPER_KEYPAIR=/run/scry-secrets/keeper.json
DRILL_AUTHORITY_KEYPAIR=/run/scry-secrets/drill.json
RECEIPT_CLUSTER=devnet
HELIUS_API_KEY=<Helius key>
```
The receipt signing key (Ed25519 PKCS8 PEM on one line with `\n`) goes into the file, not onto the screen:
`echo "RECEIPT_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}')" >> infra/.env` (if a line with a non-empty value already exists, do not duplicate it: old receipts would stop verifying; an empty `RECEIPT_SIGNING_KEY=` from the template does no harm, the last one wins).
3. Rug Drill reads a pack from `drill-packs/` in the repository on the server (mounted read-only). Without a pack `POST /v1/drill/setup` answers 503. The pack `ice-20261205` is in the repository and arrives with the automatic rollout; new ones are made by `tools/drill-capture` (README, `drill.md`).
4. Restart from the repository root on the server, with the override, as deploy.sh does: `docker compose -f infra/docker-compose.yml $([ -f infra/docker-compose.override.yml ] && echo -f infra/docker-compose.override.yml) up -d`. Without the override a separate Caddy would start and the api would drop out of the external proxy's network, and the site would stop answering. The deploy timer does not pick up the env by itself: it restarts the stack only on a new commit in main.

## 7. Verification
`docker compose -f infra/docker-compose.yml logs worker | grep -E 'worker up|no keeper key|unreadable|no DRILL|drill packs'`
- expected: `worker up`, `drill packs` with the slug of your pack;
- not expected: `no keeper key`, `KEEPER_KEYPAIR file is unreadable`, `no DRILL_AUTHORITY_KEYPAIR`. A startup error `DRILL_AUTHORITY_KEYPAIR: ... unreadable` means the file permissions or path are wrong.
- `show-config`: the keeper address is in `keepers`, `paused: false`, wSOL is in `allowed_quote_mints`.
- In the app: Rug Drill, start a drill, then a protected buy on devnet and the Escape Hatch firing.
