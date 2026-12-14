# infra

## Deploy

The VPS pulls by itself: a systemd timer runs `infra/deploy.sh` every minute (no GitHub Actions, no secrets in CI). The script fetches `origin/main`,
fast-forwards, runs `docker compose up -d --build --remove-orphans`, waits for the api to be healthy and prints `scry up on <short sha>`.
If the build or the health check fails it puts the checkout back on the last good commit (`.git/scry-deploy-good`), brings that up, exits non-zero, and remembers the rejected
commit (`.git/scry-deploy-rejected`) so it is not rebuilt every minute; a newer `origin/main` is tried again.

First run on the server (as root, needs Docker with the compose plugin, git, flock, openssl):

```
git clone https://github.com/nightloom-dev/scry.git /opt/scry && cd /opt/scry
install -m 600 infra/.env.example infra/.env   # then fill in DOMAIN, POSTGRES_USER, POSTGRES_DB, REDIS_URL as KEY=value; leave POSTGRES_PASSWORD, DATABASE_URL, JWT_PRIVATE_KEY empty to have them generated
infra/deploy.sh --install                                  # writes scry-deploy.service and .timer into /etc/systemd/system and enables the timer
```

Before every `up` the script checks `infra/.env` against the `${VAR:?...}` markers of the compose file and names missing variables (never values).
Empty `POSTGRES_PASSWORD` (with empty `DATABASE_URL`) and empty `JWT_PRIVATE_KEY` are generated into `infra/.env` (mode 600). Only `infra/deploy.sh` does this: a plain `docker compose up` refuses to start while they are empty. Keeper keys stay in `infra/secrets/`, untouched.

The generated database password works on a first start only: if the Postgres volume already exists with another password, put that password into `POSTGRES_PASSWORD` and `DATABASE_URL` by hand.
The compose project is named `scry` (`name:` in the compose file), so `--remove-orphans` only touches this stack. The script never prunes: old images pile up with every deploy,
remove them by hand when disk runs low (`docker image prune -f` for dangling ones; `docker image prune -a` also drops unused tagged images, mind other stacks on the host).
A checkout that is ahead of or diverged from `origin/main` is left alone: while the stack is up nothing is built, and if the stack is down the current commit is started as it is, with no rollback. The one exception is a commit that a killed run of the script was bringing up (marker `.git/scry-deploy-trying`): it is built, checked and kept or rejected like a new commit, even after a force-push. The script merges fast-forward only and its rollback is `git reset --keep`, so hand edits of tracked files survive.

Journal of the timer: `journalctl -u scry-deploy.service -f` (`systemctl list-timers scry-deploy.timer` for the schedule).

Backups are not scheduled by `--install`: add a host cron line such as `0 3 * * * docker compose -f /opt/scry/infra/docker-compose.yml run --rm backup`. It runs the `backup` service (compose profile `backup`, never started by `up`), which writes `pg_dump -Fc` into `BACKUP_DIR` (default `infra/backups/`) as `scry-YYYY-MM-DD.dump`; a second run on the same day overwrites that file, and nothing prunes old dumps or copies them off the host.

Roll forward by hand (after fixing a rejected commit, or to deploy now): push the fix to `main` and wait a minute, or run `infra/deploy.sh` directly.
To retry the same rejected commit: `rm .git/scry-deploy-rejected`. Pause auto-deploy: `systemctl disable --now scry-deploy.timer`.

A server that once ran this stack under the old project name `infra`: stop it first with `docker compose -p infra down` (no `-v`). The project `scry` starts with empty volumes.

## Behind an existing reverse proxy

When ports 80 and 443 belong to another reverse proxy that reaches its neighbours over a shared docker network, keep a local, git-ignored `infra/docker-compose.override.yml`.
`infra/deploy.sh` passes it as a second `-f` to every compose call when it exists (required variables still come from the main file).

```yaml
# infra/docker-compose.override.yml (on the server only)
services:
  caddy:
    profiles: ["off"]        # our own Caddy does not start
  api:
    networks:
      default: {}
      edge:
        aliases: [scry-api]  # the outer proxy reaches both replicas by this name
networks:
  edge:
    external: true           # the network the outer proxy is attached to (an example name: use the network your proxy is attached to)
```

Site block for the outer Caddy, same rules as `infra/Caddyfile`:

```
scry.example.com {
	encode zstd gzip
	@api path /v1/* /r/*
	handle @api {
		reverse_proxy scry-api:8787 {
			dynamic a scry-api 8787
		}
	}
	handle {
		respond 404
	}
}
```

Only `/v1/*` and `/r/*` reach the api; `/health`, `/metrics` and everything else answer 404. `DOMAIN` in `infra/.env` stays required by compose; set it to the same name.

Two limits of the auto-deploy: when `.git/scry-deploy-good` is missing (the first run), a healthy stack is trusted once and its HEAD is recorded as the last good commit although the script never built it; and a local override that parses but breaks `up` makes the script reject a good commit until the override is fixed and `.git/scry-deploy-rejected` is removed.
