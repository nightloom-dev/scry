# infra

## Deploy

The VPS pulls by itself: a systemd timer runs `infra/deploy.sh` every minute (no GitHub Actions, no secrets in CI). The script fetches `origin/main`,
fast-forwards, runs `docker compose up -d --build --remove-orphans`, waits for the api to be healthy and prints `scry up on <short sha>`.
If the build or the health check fails it puts the checkout back on the previous commit, brings that up, exits non-zero, and remembers the rejected
commit (`.git/scry-deploy-rejected`) so it is not rebuilt every minute; a newer `origin/main` is tried again.

First run on the server (as root, needs Docker with the compose plugin, git, flock, openssl):

```
git clone https://github.com/<owner>/scry.git /opt/scry && cd /opt/scry
install -m 600 infra/.env.example infra/.env   # then fill in DOMAIN, POSTGRES_USER, POSTGRES_DB, REDIS_URL as KEY=value; leave POSTGRES_PASSWORD, DATABASE_URL, JWT_PRIVATE_KEY empty to have them generated
infra/deploy.sh --install                                  # writes scry-deploy.service and .timer into /etc/systemd/system and enables the timer
```

Before every `up` the script checks `infra/.env` against the `${VAR:?...}` markers of the compose file and names missing variables (never values).
Empty `POSTGRES_PASSWORD` (with empty `DATABASE_URL`) and empty `JWT_PRIVATE_KEY` are generated into `infra/.env` (mode 600). Keeper keys stay in `infra/secrets/`, untouched.

The generated database password works on a first start only: if the Postgres volume already exists with another password, put that password into `POSTGRES_PASSWORD` and `DATABASE_URL` by hand.
The compose project is named `scry` (`name:` in the compose file), so `--remove-orphans` only touches this stack. The script never prunes: old images pile up with every deploy,
remove them by hand when disk runs low (`docker image prune -f` for dangling ones; `docker image prune -a` also drops unused tagged images, mind other stacks on the host).
A checkout that is ahead of or diverged from `origin/main` is left alone (the current commit keeps running); the script merges fast-forward only and its rollback is `git reset --keep`, so hand edits of tracked files survive.

Journal of the timer: `journalctl -u scry-deploy.service -f` (`systemctl list-timers scry-deploy.timer` for the schedule).

Roll forward by hand (after fixing a rejected commit, or to deploy now): push the fix to `main` and wait a minute, or run `infra/deploy.sh` directly.
To retry the same rejected commit: `rm .git/scry-deploy-rejected`. Pause auto-deploy: `systemctl disable --now scry-deploy.timer`.
