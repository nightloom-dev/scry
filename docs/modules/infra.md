# Module infra

- Owner: artem (see OWNERS)
- Paths: `infra/`
- Contract: `infra/.env.example` (variable names only)
- Related: [ADR-0003](../architecture/adr/0003-monorepo-and-stack.md)

## Purpose

`infra/` runs the SCRY server (two api replicas, one worker) with Postgres, Redis and Caddy on a single host with Docker Compose, and holds the static landing page.
Step-by-step instructions (first run, override file, hand operations) are in [infra/README.md](../../infra/README.md).

## Compose services

Run from the repo root: `docker compose -f infra/docker-compose.yml up -d --build`. The project is named `scry`. All services restart `unless-stopped`, except `backup`.

| Service | Runs | Stores or exposes | Health check |
| --- | --- | --- | --- |
| `postgres` | `postgres:16` | volume `pgdata`; no published port | `pg_isready` every 5 s |
| `redis` | `redis:7` with `--appendonly yes` | volume `redisdata`; no published port | `redis-cli ping` every 5 s |
| `api` | server image from `infra/Dockerfile`, `pnpm run api`, 2 replicas | port 8787 inside the compose network only; mounts `drill-packs/` read-only | `GET /health` on 127.0.0.1:8787 every 10 s, 30 s start period |
| `worker` | same image, `pnpm run worker`, 1 replica, starts after the api is healthy (the api migrates) | mounts `drill-packs/` and `infra/secrets/` read-only; stop grace period 30 s | none |
| `caddy` | `caddy:2` | ports 80 and 443; volumes `caddy_data`, `caddy_config` | none |
| `backup` | `postgres:16`, profile `backup` (not started by `up`) | writes `scry-<date>.dump` (`pg_dump -Fc`) into `${BACKUP_DIR:-./backups}` | none |

- The api builds the image; the worker reuses it (`pull_policy: never`).
- `backup` is a one-shot job, and nothing in the repository schedules it (`infra/deploy.sh --install` sets up only the deploy timer). Run `docker compose -f infra/docker-compose.yml run --rm backup` from the repo root, or from a host cron line with the absolute path (the compose file shows a daily example). Each run writes one file named by date, so a second run on the same day overwrites it, and a failed run leaves an empty or partial file under that name. Nothing deletes old files and nothing copies them off the host.
- No restore procedure exists in the repository. The files are custom-format dumps, so `pg_restore` reads them.

## Caddy

| Request | Answer |
| --- | --- |
| `/v1/*`, `/r/*` | reverse proxy to `api:8787`, re-resolved so both replicas get traffic |
| anything else, including `/health` and `/metrics` | `404` |

- TLS: for a real `DOMAIN` Caddy obtains and renews a certificate automatically (ports 80 and 443 must be reachable). For `localhost` it uses its own internal CA, so clients need `curl -k`.
- Caddy serves no Terms or Privacy pages.
- The api trusts forwarded headers from private addresses only (`TRUST_PROXY=uniquelocal`); its port is not published, so only containers on its Docker networks (Caddy) reach it.

## Deployment

`infra/deploy.sh` is pull-based: a systemd timer runs it every minute, and `infra/deploy.sh --install` writes `scry-deploy.service` and `scry-deploy.timer` and enables the timer. No CI job and no CI secret is involved.

Each run, in order:

1. Takes a lock; a second run exits at once.
2. Fetches `origin/main` with a 60 s limit. An unreachable remote is not a failure; the next run retries.
3. If HEAD already equals `origin/main`: exits when the stack is healthy and HEAD is the recorded good commit; builds and checks HEAD like a new commit when it is not the recorded good commit (pulled by hand, or left by a killed run); otherwise starts the stack again on HEAD if it is down.
4. Checks `infra/.env` against the `${VAR:?...}` markers of the compose file. It names missing variables, never values. When `POSTGRES_PASSWORD` and `DATABASE_URL` are both empty it generates both, and when `JWT_PRIVATE_KEY` is empty it generates one, into `infra/.env` with mode 600.
5. Fast-forwards to `origin/main`, runs `docker compose up -d --build --remove-orphans`, and waits up to 3 minutes for every api replica to be healthy.
6. On success prints `scry up on <short sha>` and records the commit as good (`.git/scry-deploy-good`).
7. On failure records the commit as rejected (`.git/scry-deploy-rejected`), resets the checkout to the last good commit with `git reset --keep`, brings that commit up and exits non-zero. A rejected commit is not built again; a newer `origin/main` is tried.

A checkout that is ahead of or diverged from `origin/main` is not updated: nothing is built while the stack is healthy, and a stack that is down is started on the current commit with no rollback. The exception is a commit that a killed run was bringing up (`.git/scry-deploy-trying`): it is built and checked like a new commit.

## Landing page

- Source: `infra/landing/` (one static `index.html` and `vercel.json` with security headers). No build step. Caddy does not serve it.
- The Content Security Policy is a `<meta http-equiv>` tag in `index.html` (`vercel.json` sets none): `default-src 'none'`, scripts inline only, styles inline plus the Google Fonts stylesheet, fonts from `fonts.gstatic.com`, images from the page's origin and `data:`.
- Published to Vercel by `.github/workflows/deploy-landing.yml` on a push to `main` that touches `infra/landing/**`, `docs/screenshots/**` or the workflow, or by manual dispatch. The job is skipped until the repository variable `VERCEL_PROJECT_ID` is set; it also needs the secret `VERCEL_TOKEN` and the variable `VERCEL_ORG_ID`.
- The workflow copies `docs/screenshots/*.png` into `infra/landing/img/` (git-ignored) before `vercel deploy --prod`.
- Test: `apps/server/src/landing.test.ts`.

## Secrets and files outside git

| Path | Holds | Read by |
| --- | --- | --- |
| `infra/.env` | all server variables and keys | compose substitution; `infra/deploy.sh` |
| `infra/secrets/` | keypair files for `KEEPER_KEYPAIR` and `DRILL_AUTHORITY_KEYPAIR` | `worker` only, mounted at `/run/scry-secrets` |
| `infra/docker-compose.override.yml` | optional site-specific compose settings | `infra/deploy.sh` (added as a second `-f`) |
| `${BACKUP_DIR}` (default `infra/backups/`) | database dumps | the host operator |

Never commit these. The `.gitignore` files cover `infra/.env`, `infra/secrets/`, `infra/backups/` and `infra/docker-compose.override.yml`, and `.env.example` holds names without values. CI runs gitleaks on the commits of every pull request and on the history of `main`. `JWT_PRIVATE_KEY`, `RECEIPT_SIGNING_KEY` and `SIWS_*` reach the api only; `FCM_SERVICE_ACCOUNT` and the keypair paths reach the worker only.

## Known limitations

- One host, one Postgres, one Redis, one Caddy: no high availability. A deploy recreates the containers in place with no rolling update, so requests can fail briefly; a commit that builds but never turns healthy runs for up to 3 minutes before the rollback.
- A failed deploy rolls back to the last good commit. If that is unhealthy too, the run reports it and exits non-zero; later runs start the last good commit again until it is healthy or a newer `origin/main` arrives.
- The deploy checks only the api replicas: the worker has no health check, so a commit whose worker crashes on start is still recorded as good.
- When `.git/scry-deploy-good` is missing (the first run), a healthy stack is trusted once: its HEAD is recorded as good although the script did not build it.
- A local override that parses but breaks `up` makes the script reject a good commit until the override is fixed and `.git/scry-deploy-rejected` is removed.
- The script never prunes images; old ones accumulate.
- Backups stay on the host until the operator copies them elsewhere.
