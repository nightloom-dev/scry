#!/usr/bin/env bash
# Pull-based deploy for the VPS. A systemd timer runs this every minute (`infra/deploy.sh --install` sets it up).
# Fetches origin/main, fast-forwards, rebuilds the compose stack, waits for the api to be healthy and rolls back on failure.
# Never prints, logs or copies a secret value from infra/.env: only variable names appear in messages.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
COMPOSE="$ROOT/infra/docker-compose.yml"
ENVF="$ROOT/infra/.env"
LOCK="$ROOT/.git/scry-deploy.lock"
REJECTED="$ROOT/.git/scry-deploy-rejected"
TRYING="$ROOT/.git/scry-deploy-trying" # the commit a run is bringing up; left behind when that run is killed
GOOD="$ROOT/.git/scry-deploy-good" # last commit that passed the health check: the rollback target
# a local, untracked file (git-ignored) with site-specific compose settings, e.g. an external network for an outer reverse proxy
OVERRIDE="$ROOT/infra/docker-compose.override.yml"
UNIT_DIR=${SCRY_UNIT_DIR:-/etc/systemd/system}
TRIES=${DEPLOY_HEALTH_TRIES:-36} # x 5 s = 3 min

if [ "$#" -gt 1 ] || { [ "$#" = 1 ] && [ "$1" != "--install" ]; }; then
  echo "usage: infra/deploy.sh [--install]" >&2
  exit 2
fi

if [ "${1:-}" = "--install" ]; then
  # a path that could break out of the unit file (space, quote, %, $, backslash, newline) is refused
  if ! [[ $ROOT =~ ^[A-Za-z0-9/_.@+-]+$ ]]; then
    echo "refusing to install: checkout path has characters that are unsafe in a unit file" >&2
    exit 1
  fi
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  cat >"$tmp/scry-deploy.service" <<UNIT
[Unit]
Description=SCRY server deploy (pull origin/main, rebuild, health check)
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$ROOT
ExecStart=$ROOT/infra/deploy.sh
TimeoutStartSec=30min
UNIT
  cat >"$tmp/scry-deploy.timer" <<UNIT
[Unit]
Description=Run the SCRY deploy every minute

[Timer]
OnBootSec=30s
OnUnitInactiveSec=1min

[Install]
WantedBy=timers.target
UNIT
  changed=0
  for f in scry-deploy.service scry-deploy.timer; do
    if ! cmp -s "$tmp/$f" "$UNIT_DIR/$f"; then
      install -m 644 "$tmp/$f" "$UNIT_DIR/$f"
      changed=1
    fi
  done
  [ "$changed" = 0 ] || systemctl daemon-reload
  systemctl enable --now scry-deploy.timer
  exit 0
fi

# one run at a time; a run that finds the lock held leaves at once
exec 9>"$LOCK"
flock -n 9 || exit 0

cd "$ROOT"
dc() {
  local f=(-f "$COMPOSE")
  [ ! -f "$OVERRIDE" ] || f+=(-f "$OVERRIDE")
  docker compose "${f[@]}" "$@"
}

# A state that is not an error but needs a look (marker "$LOCK.KIND": runs in a row, epoch of the first): one stderr line the first
# time and every 10th run after, never one per minute. rm -f "$LOCK.KIND" when the state is gone.
remind() { # KIND MESSAGE
  local n=0 first=0 now
  { read -r n first <"$LOCK.$1"; } 2>/dev/null || true
  [[ $n =~ ^[0-9]+$ && $first =~ ^[0-9]+$ ]] || { n=0 first=0; }
  printf -v now '%(%s)T' -1
  n=$((n + 1))
  [ "$first" != 0 ] || first=$now
  echo "$n $first" >"$LOCK.$1"
  if [ "$n" = 1 ]; then echo "$2" >&2; elif [ $((n % 10)) = 0 ]; then echo "$2 [$n runs in a row, since $(TZ=UTC printf '%(%FT%TZ)T' "$first")]" >&2; fi
}

# back to the remembered commit without touching local edits; if git refuses, the checkout needs a person and the bad commit is not rebuilt
rollback() { # PREV BAD
  if ! git reset --keep "$1"; then
    echo "$2" >"$REJECTED"
    echo "rollback to $(git rev-parse --short "$1") failed: the checkout is still on the rejected commit $(git rev-parse --short "$2") and needs a person (local changes in the way?)" >&2
    exit 1
  fi
}

# every api replica is healthy (and there is at least one)
api_healthy() {
  local out
  out=$(dc ps --format '{{.Service}} {{.Health}}' 2>/dev/null) || return 1
  grep -q '^api ' <<<"$out" && ! grep '^api ' <<<"$out" | grep -qv '^api healthy$'
}

wait_healthy() {
  local i
  for ((i = 0; i < TRIES; i++)); do
    api_healthy && return 0
    sleep 5
  done
  return 1
}

# the stack is up and healthy on HEAD: remember it as the rollback target
up_ok() {
  rm -f "$TRYING"
  git rev-parse HEAD >"$GOOD"
  echo "scry up on $(git rev-parse --short HEAD)"
}

bring_up() { dc up -d --build --remove-orphans && wait_healthy; }

envget() { # value of NAME in infra/.env, empty when absent
  local l
  l=$(grep -E "^$1=" "$ENVF" | tail -n1) || true
  l=${l#*=}
  l=${l%$'\r'}
  case $l in
    \"*\" | \'*\') l=${l:1:${#l}-2} ;;
  esac
  printf %s "$l"
}

envset() { # NAME VALUE: replace the line (or append) keeping the file private; value never printed
  local tmp
  tmp=$(mktemp "$ENVF.XXXXXX")
  K="$1" V="$2" awk 'BEGIN{k=ENVIRON["K"];v=ENVIRON["V"]} index($0,k"=")==1{print k"="v;d=1;next} {print} END{if(!d)print k"="v}' "$ENVF" >"$tmp" || { rm -f "$tmp"; return 1; }
  chmod 600 "$tmp"
  mv "$tmp" "$ENVF"
}

# Required variables = the ${VAR:?...} markers of the compose file. POSTGRES_PASSWORD and JWT_PRIVATE_KEY are generated when empty.
check_env() {
  if [ ! -f "$ENVF" ]; then
    echo "infra/.env is missing: copy infra/.env.example and fill it in" >&2
    return 1
  fi
  chmod 600 "$ENVF"
  local v missing=() odd=() pw_empty=0 url_empty=0
  [ -n "$(envget POSTGRES_PASSWORD)" ] || pw_empty=1
  [ -n "$(envget DATABASE_URL)" ] || url_empty=1
  local required
  required=$(grep -oE '\$\{[A-Z0-9_]+:\?' "$COMPOSE" | tr -d '${:?' | sort -u)
  for v in $required; do
    # compose reads `export KEY=v`, `KEY = v`, `KEY: v`; this script does not: refuse rather than append a second line
    if [ -z "$(envget "$v")" ] && grep -E "^[[:space:]]*(export[[:space:]]+)?$v[[:space:]]*[:=]" "$ENVF" | grep -qv "^$v="; then odd+=("$v"); fi
  done
  if [ "${#odd[@]}" -gt 0 ]; then
    echo "infra/.env: write these as KEY=value (no export, spaces, colon or indentation): ${odd[*]}" >&2
    return 1
  fi
  for v in $required; do
    case $v in POSTGRES_PASSWORD | JWT_PRIVATE_KEY) continue ;; esac
    if [ "$v" = DATABASE_URL ] && [ "$url_empty" = 1 ] && [ "$pw_empty" = 1 ]; then continue; fi
    [ -n "$(envget "$v")" ] || missing+=("$v")
  done
  # DATABASE_URL carries the password: a fresh password is only generated together with a fresh DATABASE_URL
  if [ "$pw_empty" = 1 ] && [ "$url_empty" = 0 ]; then missing+=("POSTGRES_PASSWORD (empty while DATABASE_URL is set: put the same password in both)"); fi
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "missing in infra/.env: ${missing[*]}" >&2
    return 1
  fi
  local pw key
  if [ "$pw_empty" = 1 ]; then
    pw=$(openssl rand -hex 24) && [[ $pw =~ ^[0-9a-f]+$ ]] || { echo "could not generate POSTGRES_PASSWORD" >&2; return 1; }
    envset POSTGRES_PASSWORD "$pw"
    envset DATABASE_URL "postgres://$(envget POSTGRES_USER):$pw@postgres:5432/$(envget POSTGRES_DB)"
    echo "generated POSTGRES_PASSWORD and DATABASE_URL in infra/.env" >&2
  fi
  if [ -z "$(envget JWT_PRIVATE_KEY)" ]; then
    key=$(openssl genpkey -algorithm ed25519 | awk '{printf "%s\\n", $0}') && [ -n "$key" ] || { echo "could not generate JWT_PRIVATE_KEY" >&2; return 1; }
    envset JWT_PRIVATE_KEY "$key"
    echo "generated JWT_PRIVATE_KEY in infra/.env" >&2
  fi
}

# Network commands of git get a time limit. An unreachable remote is not a failed deploy: remind, exit 0, the next run retries.
if ! ferr=$(timeout 60 git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=20 fetch -q origin main 2>&1); then
  remind fetchfail "git fetch failed or timed out (${ferr##*$'\n'}); the next run retries"
  exit 0
fi
rm -f "$LOCK.fetchfail"
head=$(git rev-parse HEAD)
remote=$(git rev-parse origin/main)
rejected=$(cat "$REJECTED" 2>/dev/null || true)
# the rollback target: the last commit that passed the health check, if the file still names a real commit
good=
if [ -s "$GOOD" ]; then
  read -r good <"$GOOD" || true
  if ! [[ $good =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "$good^{commit}" 2>/dev/null; then
    echo "ignoring $GOOD: it does not name a commit of this checkout" >&2
    rm -f "$GOOD"
    good=
  fi
fi

stuck() { # a down stack fails the unit (visible in systemctl --failed); an up stack only reminds
  local state=down
  ! api_healthy || state=up
  remind stuck "the checkout is on the rejected commit $(git rev-parse --short HEAD) (stack $state): needs a person"
  [ "$state" = up ] || exit 1
  exit 0
}

# HEAD on a rejected commit (a refused rollback): first try to get off it; if git refuses, deploy nothing and say so
if [ "$head" = "$rejected" ] && [ -n "$good" ] && [ "$good" != "$head" ]; then
  git reset --keep "$good" 2>/dev/null || stuck
  head=$good
fi
[ "$head" = "$rejected" ] || rm -f "$LOCK.stuck"

# a commit that already failed is not tried again; a newer origin/main is
# nor is a checkout that origin/main cannot fast-forward (ahead or diverged): it is left alone
ff=1
git merge-base --is-ancestor "$head" "$remote" || ff=0
target=$remote
if [ "$remote" = "$rejected" ] || [ "$ff" = 0 ]; then target=$head; fi
[ "$ff" = 0 ] || rm -f "$LOCK.diverged"

merge=1
if [ "$head" = "$target" ]; then
  [ "$head" != "$rejected" ] || stuck
  healthy=0
  ! api_healthy || healthy=1
  [ "$healthy" = 0 ] || [ -n "$good" ] || { git rev-parse HEAD >"$GOOD"; good=$head; } # first run with the old script: trust the healthy stack once
  trying=
  { read -r trying <"$TRYING"; } 2>/dev/null || true
  if [ -n "$good" ] && [ "$head" != "$good" ] && { [ "$ff" = 1 ] || [ "$head" = "$trying" ]; }; then
    # HEAD was never verified: a run was killed while bringing it up (the marker), or it is on origin's history. Deploy it like a new
    # commit, whatever state the stack is in. A commit made by hand and ahead of origin has neither and is left alone.
    remote=$head merge=0
  elif [ "$healthy" = 1 ]; then
    [ "$ff" = 1 ] || remind diverged "origin/main is not a fast-forward of this checkout: deploys are paused until it is"
    exit 0
  else
    [ "$remote" = "$head" ] || echo "origin/main is not a fast-forward of this checkout (or was rejected): starting the current commit" >&2
    check_env
    bring_up || { echo "stack on $(git rev-parse --short HEAD) is not healthy" >&2; exit 1; }
    up_ok
    exit 0
  fi
fi

prev=${good:-$head}
check_env
[ "$merge" = 0 ] || git merge --ff-only origin/main
if ! check_env; then # the new commit may need a variable the old one did not
  rollback "$prev" "$remote"
  exit 1
fi
# The tracked compose file parses but it does not together with the local override: that says nothing about the commit.
# Reject nothing, go back, retry next run. (A tracked file that does not parse falls through: the build fails and the commit is rejected.)
if docker compose -f "$COMPOSE" config -q >/dev/null 2>&1 && ! dc config -q >/dev/null 2>&1; then
  rollback "$prev" "$remote"
  remind compose "the local compose override does not parse; not building, nothing rejected"
  exit 0
fi
rm -f "$LOCK.compose"
git rev-parse HEAD >"$TRYING"
if bring_up; then
  up_ok
  exit 0
fi
rm -f "$TRYING"
echo "$remote" >"$REJECTED"
echo "deploy of $(git rev-parse --short "$remote") failed: rolling back to $(git rev-parse --short "$prev")" >&2
rollback "$prev" "$remote"
bring_up || echo "rollback to $(git rev-parse --short "$prev") is not healthy either" >&2
exit 1
