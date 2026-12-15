# Run the SCRY server

Judges do not need this to try SCRY: the released APK uses the hosted API. This is the full guide for running your own
server, and the last section shows how to verify a receipt.

**Requirements.** Docker with the compose plugin; nothing else for the compose path.

**Configuration.** `cp infra/.env.example infra/.env`, then fill it in (the file is git-ignored; the repository holds names only).
Required, or compose refuses to start: `DOMAIN`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`
(host `postgres`, same credentials), `REDIS_URL` (host `redis`), `JWT_PRIVATE_KEY` (Ed25519 PKCS8 PEM, `\n` escapes allowed; the api exits without it).
Generate a key value with `openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}'`; `RECEIPT_SIGNING_KEY` takes the same format (generate a separate key). For a local run set `DOMAIN=localhost` (Caddy uses its internal CA): `curl -k -X POST https://localhost/v1/auth/install -H 'content-type: application/json' -d '{"platform":"android","appVersion":"0.1.0"}'` answers an `installToken`.
An empty optional value counts as unset. Optional keys (full list with defaults: `apps/server/src/config.ts`):

| Variable | Enables | Without it |
|---|---|---|
| `COINGECKO_API_KEY`, `CG_DAILY_CREDIT_BUDGET` | CoinGecko data and its daily credit budget (default 16000) | X-Ray (token, deep, ticker, wallet, RWA) and Discover answer 503 `upstream_not_configured` (the Discover `radar` filter answers an empty list while no token has checks or votes); resolve answers without market data |
| `HELIUS_API_KEY`, `HELIUS_*_URL` | Helius RPC | public endpoints / URL defaults |
| `SOLANA_RPC_URL` | mainnet RPC for every mainnet call, HTTP and WebSocket (api and worker) | Helius if keyed, else the public endpoint |
| `JUPITER_API_KEY` | mainnet buy quotes | mainnet buy answers 501 `mainnet_unsupported` |
| `FCM_SERVICE_ACCOUNT` | push notifications (worker) | pushes are skipped |
| `KEEPER_KEYPAIR` (file path) | keeper auto-exit (worker) | alarms stay manual |
| `SCRY_GUARD_PROGRAM_ID` | program id override | the id in `programs/scry-guard/idl` |
| `DRILL_AUTHORITY_KEYPAIR` (file path) | chain part of Rug Drill (worker, devnet) | the drill is off; `POST /v1/drill/setup` answers 503 |
| `RECEIPT_SIGNING_KEY`, `RECEIPT_CLUSTER` | signed receipts | `POST /v1/receipts` answers 503 |
| `SKR_MINT`, `SKR_CLUSTER`, `SKR_PREMIUM_MIN` | SKR premium by balance | defaults in config; no balance-based premium |

Compose forwards each name to the process that reads it. `TRUST_PROXY` and `RECEIPT_BASE_URL` are set by compose, `DRILL_PACKS_DIR` is the mounted default, and `PORT`/`HOST` are not forwarded: the server uses its defaults 8787 and 0.0.0.0, which the healthcheck and the Caddyfile assume.
Key files: put the keeper and drill authority keypair JSON files into `infra/secrets/` on the server (git-ignored, excluded from images), then set
`KEEPER_KEYPAIR=/run/scry-secrets/<file>` and `DRILL_AUTHORITY_KEYPAIR=/run/scry-secrets/<file>`. The directory is mounted read-only into `worker` only.
The container user is uid 1000 and the mount is read-only, so the files must belong to it (`solana-keygen` writes them 0600 as the creating user, root on a VPS):
`sudo chown 1000:1000 infra/secrets/*.json` and `sudo chmod 400 infra/secrets/*.json`.
`FCM_SERVICE_ACCOUNT` is the service-account JSON itself, not a path.

**Start.** From the repo root: `docker compose -f infra/docker-compose.yml up -d --build`.
Migrations run by themselves when `api` starts (replicas serialize on a Postgres advisory lock); `worker` does not migrate, so it waits until `api` is healthy.
Health: `curl -fsS http://localhost:8787/health` inside the api container network (the port is not published; e.g.
`docker compose -f infra/docker-compose.yml exec api node -e "fetch('http://127.0.0.1:8787/health').then(r=>console.log(r.status))"`;
200 = Postgres and Redis reachable, 503 = not). Through Caddy only `/v1/*` and `/r/*` are public: `https://api.example.com/health` is 404 by design.
Logs: `docker compose -f infra/docker-compose.yml logs -f api worker`. Stop: `docker compose -f infra/docker-compose.yml down` (add `-v` to delete data).

**Keys per process.** `api` holds `JWT_PRIVATE_KEY`, `RECEIPT_SIGNING_KEY`, `JUPITER_API_KEY`. `worker` holds `FCM_SERVICE_ACCOUNT`, `KEEPER_KEYPAIR`,
`DRILL_AUTHORITY_KEYPAIR` and the key files; the api never gets them. Both read the database, Redis, CoinGecko and Helius settings.

**Local development without Docker.** `pnpm install`, run your own Postgres 16 and Redis 7, export `DATABASE_URL`, `REDIS_URL`,
`JWT_PRIVATE_KEY`, then `pnpm --filter @scry/server api` and `pnpm --filter @scry/server worker`
(`db:generate` creates a migration after a schema change). Tests need `SCRY_TEST_DATABASE_URL` and `SCRY_TEST_REDIS_URL` pointing at throwaway instances.

**Deploy on a VPS.** (1) Create a DNS A/AAAA record for `DOMAIN` (e.g. `api.example.com`) pointing at the VPS; ports 80 and 443 must be open.
(2) Clone the repo, fill `infra/.env` on the server. (3) Run the compose command above; Caddy obtains and renews the TLS certificate itself.
(4) Optional daily backup: the `backup` profile dumps Postgres into `BACKUP_DIR`
(`docker compose -f infra/docker-compose.yml run --rm backup`, e.g. from cron); copy the directory off the host.
Mainnet keys never go into the repository or an image: they live only in `infra/.env` and `infra/secrets/` on the VPS.

## Verify a receipt

Verdict receipts are signed by the server with Ed25519. The public signing key (base58) is
`H1MPgrkct32K2UFsfHTYBVmhhYACMUgEamKSWpAMYdfW`; it is the "Public key" row of every `/r/<hash>` page, and the
"Signature" row is a signature by it over the canonical JSON of the receipt payload.

To check a receipt, take the `payload` and `signature` that `POST /v1/receipts` returns (the page does not show `v`
and `headlineKey`, and shows times without milliseconds), serialise the payload as canonical JSON (keys sorted at
every level, no whitespace, UTF-8; `apps/server/src/receipts/canonical.ts`) and verify the base58 signature (64 bytes)
against this key with any Ed25519 library.
