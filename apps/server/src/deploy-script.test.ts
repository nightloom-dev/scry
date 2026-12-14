import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// infra/deploy.sh against stand-in git, docker, systemctl, flock, sleep and openssl placed first in PATH. Nothing real is called.
// It lives here because apps/server is a vitest project and the root vitest config must not change.
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const HEX = 'deadbeef'.repeat(6);
const TOOLS = ['bash', 'cat', 'grep', 'sed', 'awk', 'cmp', 'install', 'mktemp', 'tr', 'sort', 'dirname', 'basename', 'cut', 'cp', 'rm', 'chmod', 'tail', 'head', 'rmdir'];

const FAKES: Record<string, string> = {
  git: `
echo "git $*" >> "$ST/calls"
while [ "$1" = -c ]; do shift 2; done
val() { case "$1" in HEAD) cat "$ST/HEAD";; origin/main) cat "$ST/ORIGIN";; *) echo "$1";; esac; }
case "$1" in
  fetch) [ -f "$ST/fetch_fail" ] && { echo "fatal: Recv failure: Connection reset by peer" >&2; exit 128; }
         case "$*" in *" -q "*) ;; *) echo "fetch noise" >&2;; esac ;;
  cat-file) [ ! -f "$ST/cat_file_fail" ] ;;
  merge-base) [ ! -f "$ST/diverged" ] && [ "$3" = "$(cat "$ST/HEAD")" ] && [ "$4" = "$(cat "$ST/ORIGIN")" ] ;;
  rev-parse) if [ "$2" = --short ]; then val "$3" | cut -c1-7; else val "$2"; fi ;;
  merge) cp "$ST/ORIGIN" "$ST/HEAD"; [ -f "$ST/merge_needs_var" ] && echo '  x: \${NEWVAR:?set}' >> "$ST/../checkout/infra/docker-compose.yml"; true ;;
  reset) [ -f "$ST/reset_fail" ] && { echo "error: would lose local changes" >&2; exit 128; }
         echo "$3" > "$ST/HEAD"; [ "$2" = --hard ] && rm -f "$ST/../checkout/local-edit"; true ;;
  *) echo "unexpected git $*" >&2; exit 99 ;;
esac`,
  docker: `
shift; fs=; while [ "$1" = -f ]; do fs="$fs,$(basename "$2")"; shift 2; done
echo "docker$fs $1" >> "$ST/calls"
if [ -f "$ST/HEAD" ]; then h=$(cat "$ST/HEAD"); else h=$(git -C "$ST/../checkout" rev-parse HEAD); fi
case "$1" in
  up) echo "up@$h $*" >> "$ST/calls"
      cat "$ST/../checkout/.git/scry-deploy-trying" >> "$ST/trying_seen" 2>/dev/null
      [ -f "$ST/config_fail" ] && exit 1
      if grep -qx "$h" "$ST/build_fail" 2>/dev/null; then [ -f "$ST/on_build_fail" ] && bash "$ST/on_build_fail"; exit 1; fi
      if grep -qx "$h" "$ST/health_fail" 2>/dev/null; then printf 'healthy\\nunhealthy\\n' > "$ST/health"; else printf 'healthy\\nhealthy\\n' > "$ST/health"; fi ;;
  config) [ -f "$ST/config_fail" ] || exit 0 # content "main": the tracked file is broken; anything else: only with the override
          [ "$(cat "$ST/config_fail")" = main ] && exit 1; case "$fs" in *override*) exit 1;; *) exit 0;; esac ;;
  ps) t=; [ "$2" = --format ] && t=$3
      [ -f "$ST/health" ] && while read -r l; do echo "$t" | sed "s/{{.Service}}/api/;s/{{.Health}}/$l/;s/{{.State}}/running/"; done < "$ST/health"
      true ;;
  *) echo "unexpected docker $*" >&2; exit 99 ;;
esac`,
  systemctl: 'echo "systemctl $*" >> "$ST/calls"',
  flock: 'echo "flock $*" >> "$ST/calls"; [ -e "/proc/$$/fd/$2" ] || exit 2; [ ! -f "$ST/lock_busy" ]',
  sleep: 'true',
  timeout: 'echo "timeout $*" >> "$ST/calls"; [ -f "$ST/timeout_fire" ] && exit 124; shift; exec "$@"',
  openssl: `m=$(cat "$ST/openssl_mode" 2>/dev/null || true)
[ "$m" = fail ] && exit 1
[ "$m" = empty ] && exit 0
case "$1" in rand) case "$2" in -hex) echo ${HEX};; *) echo 'ab+/cd==';; esac;; genpkey) printf 'BEGINPEM\\nKEYSECRETLINE\\nENDPEM\\n';; esac`,
};

const which = (name: string): string => {
  for (const d of (process.env.PATH ?? '').split(':')) if (existsSync(join(d, name))) return join(d, name);
  throw new Error('missing tool ' + name);
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ENV_OK = `DOMAIN=api.example.test
POSTGRES_USER=scry
POSTGRES_PASSWORD=pgpass1234
POSTGRES_DB=scrydb
DATABASE_URL=postgres://scry:pgpass1234@postgres:5432/scrydb
REDIS_URL=redis://redis:6379
JWT_PRIVATE_KEY=jwtsecretvalue
HELIUS_API_KEY=
`;

const setup = (envText: string | null = ENV_OK) => {
  const base = mkdtempSync(join(tmpdir(), 'deploy-test-'));
  dirs.push(base);
  const root = join(base, 'checkout');
  const bin = join(base, 'bin');
  const st = join(base, 'state');
  for (const d of [join(root, 'infra'), join(root, '.git'), bin, st, join(base, 'units')]) mkdirSync(d, { recursive: true });
  copyFileSync(repo + 'infra/deploy.sh', join(root, 'infra/deploy.sh'));
  copyFileSync(repo + 'infra/docker-compose.yml', join(root, 'infra/docker-compose.yml'));
  if (envText !== null) writeFileSync(join(root, 'infra/.env'), envText);
  // the script sees only this directory: stand-ins plus symlinks to harmless real tools, never a real docker or systemctl
  for (const tool of TOOLS) symlinkSync(which(tool), join(bin, tool));
  writeFileSync(join(bin, 'mv'), `#!/bin/bash\necho "mv $*" >> "${st}/calls"\nexec ${which('mv')} "$@"\n`);
  chmodSync(join(bin, 'mv'), 0o755);
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(bin, name), `#!/bin/bash\nST="${st}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(st, 'HEAD'), A + '\n');
  writeFileSync(join(st, 'ORIGIN'), A + '\n');
  const w = (f: string, v: string) => writeFileSync(join(st, f), v);
  const calls = () => (existsSync(join(st, 'calls')) ? readFileSync(join(st, 'calls'), 'utf8') : '');
  const env: Record<string, string> = {};
  const run = (...args: string[]) => {
    const r = spawnSync('/bin/bash', [join(root, 'infra/deploy.sh'), ...args], {
      encoding: 'utf8',
      timeout: 25_000, // a hung bash fails its test instead of hanging the run
      killSignal: 'SIGKILL',
      env: { PATH: bin, SCRY_UNIT_DIR: join(base, 'units'), DEPLOY_HEALTH_TRIES: '3', HOME: base, ...env },
    });
    return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
  };
  return { env, base, bin, root, st, units: join(base, 'units'), w, calls, run, head: () => readFileSync(join(st, 'HEAD'), 'utf8').trim(), envFile: join(root, 'infra/.env') };
};

// Replaces the stand-in git of a setup() with the real one and a real origin (bare repo) holding commit A; the server checkout becomes a clone.
const realGit = (t: ReturnType<typeof setup>) => {
  const git = which('git');
  rmSync(join(t.bin, 'git'));
  symlinkSync(git, join(t.bin, 'git'));
  rmSync(join(t.st, 'HEAD'));
  rmSync(join(t.st, 'ORIGIN'));
  const g = (cwd: string, ...a: string[]) => {
    const r = spawnSync(git, ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: t.base, GIT_CONFIG_NOSYSTEM: '1' } });
    if (r.status !== 0) throw new Error(a.join(' ') + ': ' + r.stderr);
    return r.stdout.trim();
  };
  const origin = join(t.base, 'origin.git');
  const work = join(t.base, 'work');
  mkdirSync(origin);
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  mkdirSync(join(work, 'infra'), { recursive: true });
  g(work, 'init', '-q', '-b', 'main');
  copyFileSync(join(t.root, 'infra/deploy.sh'), join(work, 'infra/deploy.sh'));
  copyFileSync(join(t.root, 'infra/docker-compose.yml'), join(work, 'infra/docker-compose.yml'));
  writeFileSync(join(work, '.gitignore'), 'infra/.env\ninfra/docker-compose.override.yml\n');
  writeFileSync(join(work, 'f'), 'tracked in A\n');
  g(work, 'add', '-A');
  g(work, 'commit', '-qm', 'A');
  g(work, 'remote', 'add', 'origin', origin);
  g(work, 'push', '-q', 'origin', 'main');
  const shaA = g(work, 'rev-parse', 'HEAD');
  // the server checkout: a clone of origin (it carries the same deploy.sh) with the test's .env
  rmSync(join(t.root, '.git'), { recursive: true });
  rmSync(t.root, { recursive: true });
  g(t.base, 'clone', '-q', origin, t.root);
  writeFileSync(join(t.root, 'infra/.env'), ENV_OK);
  const next = (name: string, change: () => void) => {
    change();
    g(work, 'add', '-A');
    g(work, 'commit', '-qm', name);
    g(work, 'push', '-q', 'origin', 'main');
    return g(work, 'rev-parse', 'HEAD');
  };
  return { g, work, origin, next, shaA };
};

const ups = (calls: string) => calls.split('\n').filter((l) => l.startsWith('up@'));

describe('infra/deploy.sh', { timeout: 30_000 }, () => { // spawns bash and real git: slow on a loaded machine
  it('does nothing when HEAD equals origin/main and the stack is healthy', () => {
    const t = setup();
    t.w('health', 'healthy\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.all).toBe('');
    expect(ups(t.calls())).toEqual([]);
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(A); // first run: a healthy stack records its HEAD once
  });

  it('builds a HEAD that was never verified (an interrupted deploy), then records it as good', () => {
    const t = setup();
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', C + '\n');
    t.w('health', 'healthy\nhealthy\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.out).toBe('scry up on ccccccc\n');
    expect(ups(t.calls())).toEqual([`up@${C} up -d --build --remove-orphans`]);
    expect(t.calls()).not.toContain('git merge --ff-only');
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(C);
  });

  it('rejects an unverified HEAD that fails its health check and goes back to the good commit', () => {
    const t = setup();
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', C + '\n');
    t.w('health', 'healthy\nhealthy\n');
    t.w('health_fail', C + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    expect(t.run().code).not.toBe(0);
    expect(t.head()).toBe(A);
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(C);
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(A);
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${C}`, `up@${A}`]);
  });

  it('rolls back a failed new commit to the good sha, not to an unverified HEAD', () => {
    const t = setup();
    const D = 'd'.repeat(40);
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', D + '\n');
    t.w('health', 'healthy\nhealthy\n');
    t.w('build_fail', D + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    expect(t.run().code).not.toBe(0);
    expect(t.calls()).toContain(`git reset --keep ${A}`);
    expect(t.head()).toBe(A);
  });

  it('marks the commit it is bringing up while `up` runs, and clears the mark on success and on failure', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    expect(t.run().code).toBe(0);
    expect(readFileSync(join(t.st, 'trying_seen'), 'utf8').trim()).toBe(B);
    expect(existsSync(join(t.root, '.git/scry-deploy-trying'))).toBe(false);
    t.w('ORIGIN', C + '\n');
    t.w('build_fail', C + '\n');
    expect(t.run().code).not.toBe(0);
    expect(readFileSync(join(t.st, 'trying_seen'), 'utf8')).toContain(C);
    expect(existsSync(join(t.root, '.git/scry-deploy-trying'))).toBe(false);
  });

  it('an unverified HEAD with the stack down: built, checked, rejected on failure, the good commit comes back', () => {
    const t = setup();
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', C + '\n');
    t.w('health_fail', C + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    expect(t.run().code).not.toBe(0);
    expect(t.head()).toBe(A);
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(C);
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${C}`, `up@${A}`]);
    expect(readFileSync(join(t.st, 'health'), 'utf8')).toBe('healthy\nhealthy\n');
  });

  it('an unverified HEAD is skipped when a newer commit is on origin: the newer one is deployed from the good sha', () => {
    const t = setup();
    const D = 'd'.repeat(40);
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', D + '\n');
    t.w('health', 'healthy\nhealthy\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    expect(t.run().out).toBe('scry up on ddddddd\n');
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${D}`]);
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(D);
  });

  it('a commit made by hand and ahead of origin is left alone while the stack is up', () => {
    const t = setup();
    const L = 'e'.repeat(40);
    t.w('HEAD', L + '\n');
    t.w('ORIGIN', B + '\n');
    t.w('diverged', '');
    t.w('health', 'healthy\nhealthy\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain('not a fast-forward');
    expect(ups(t.calls())).toEqual([]);
    expect(t.calls()).not.toMatch(/git merge --ff-only|git reset/);
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(A);
  });

  it('a commit made by hand and ahead of origin is started as it is when the stack is down, with no rollback', () => {
    const t = setup();
    const L = 'e'.repeat(40);
    t.w('HEAD', L + '\n');
    t.w('ORIGIN', B + '\n');
    t.w('diverged', '');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain('starting the current commit');
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${L}`]);
    expect(t.calls()).not.toMatch(/git merge --ff-only|git reset/);
  });

  it('a HEAD that an interrupted run was bringing up is verified even when origin was force-pushed past it', () => {
    const t = setup();
    const D = 'd'.repeat(40);
    t.w('HEAD', C + '\n');
    t.w('ORIGIN', D + '\n');
    t.w('diverged', '');
    t.w('health', 'healthy\nhealthy\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), A + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-trying'), C + '\n');
    t.run();
    expect(ups(t.calls())[0]).toContain(`up@${C}`);
  });

  it('with a real git repository: an interrupted bad commit is rejected after a force-push, then the new origin commit is deployed', () => {
    const t = setup();
    const { g, work, next, shaA } = realGit(t);
    t.w('health', 'healthy\nhealthy\n');
    expect(t.run().code).toBe(0);
    const shaC = next('C', () => writeFileSync(join(work, 'c'), 'bad\n'));
    g(t.root, 'pull', '-q', '--ff-only'); // a run that was killed while bringing C up leaves HEAD on C and the marker
    writeFileSync(join(t.root, '.git/scry-deploy-trying'), shaC + '\n');
    g(work, 'reset', '-q', '--hard', shaA);
    writeFileSync(join(work, 'd'), 'good\n');
    g(work, 'add', '-A');
    g(work, 'commit', '-qm', "D'");
    g(work, 'push', '-q', '-f', 'origin', 'main');
    const shaD = g(work, 'rev-parse', 'HEAD');
    t.w('health_fail', shaC + '\n');
    expect(t.run().code).not.toBe(0);
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(shaC);
    expect(g(t.root, 'rev-parse', 'HEAD')).toBe(shaA);
    expect(t.run().out).toContain('scry up on ' + shaD.slice(0, 7));
  });

  it('brings the stack up when HEAD equals origin/main but nothing runs', () => {
    const t = setup();
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.out).toBe('scry up on aaaaaaa\n');
    expect(ups(t.calls())).toEqual([`up@${A} up -d --build --remove-orphans`]);
    expect(t.calls()).not.toMatch(/git merge --ff-only|git reset/);
  });

  it('fast-forwards to a new commit and reports it once healthy', () => {
    const t = setup();
    t.w('health', 'healthy\n');
    t.w('ORIGIN', B + '\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.out).toBe('scry up on bbbbbbb\n');
    expect(t.calls()).toContain('git merge --ff-only origin/main');
    expect(ups(t.calls())).toEqual([`up@${B} up -d --build --remove-orphans`]);
  });

  it('rolls back to the previous commit when the build fails', () => {
    const t = setup();
    t.w('health', 'healthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('rolling back to aaaaaaa');
    expect(t.head()).toBe(A);
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${B}`, `up@${A}`]);
  });

  it('rolls back to the previous commit when the api never gets healthy', () => {
    const t = setup();
    t.w('health', 'healthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('health_fail', B + '\n');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(t.head()).toBe(A);
    expect(ups(t.calls()).map((l) => l.split(' ')[0])).toEqual([`up@${B}`, `up@${A}`]);
    expect(r.out).toBe('');
  });

  it('does not rebuild a rejected commit, but tries a newer one', () => {
    const t = setup();
    t.w('health', 'healthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    expect(t.run().code).not.toBe(0);
    const before = ups(t.calls()).length;
    const again = t.run();
    expect(again.code).toBe(0);
    expect(ups(t.calls()).length).toBe(before);
    expect(t.head()).toBe(A);
    t.w('ORIGIN', C + '\n');
    const newer = t.run();
    expect(newer.out).toBe('scry up on ccccccc\n');
    expect(ups(t.calls()).length).toBe(before + 1);
  });

  it('exits 0 at once when another run holds the lock', () => {
    const t = setup();
    t.w('lock_busy', '');
    t.w('ORIGIN', B + '\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(t.calls()).not.toMatch(/git|up@/);
    expect(t.calls()).toContain('flock -n');
  });

  it('rejects an unknown argument without deploying', () => {
    for (const arg of ['--check-env', '--instal']) {
      const t = setup();
      t.w('ORIGIN', B + '\n');
      const r = t.run(arg);
      expect(r.code).toBe(2);
      expect(r.err).toContain('usage');
      expect(t.calls()).toBe('');
    }
    const t = setup();
    expect(t.run('--install', 'x').code).toBe(2);
  });

  it('keeps a hand edit of a tracked file through a rollback', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    writeFileSync(join(t.root, 'local-edit'), 'edited by hand\n');
    expect(t.run().code).not.toBe(0);
    expect(t.calls()).toContain(`git reset --keep ${A}`);
    expect(readFileSync(join(t.root, 'local-edit'), 'utf8')).toBe('edited by hand\n');
  });

  it('leaves a checkout that is ahead of or diverged from origin/main alone', () => {
    const t = setup();
    t.w('diverged', '');
    t.w('ORIGIN', B + '\n');
    t.w('health', 'healthy\nhealthy\n');
    const quiet = t.run();
    expect(quiet.code).toBe(0);
    expect(quiet.out).toBe('');
    expect(quiet.err).toContain('not a fast-forward');
    for (let i = 2; i < 10; i++) expect(t.run().all).toBe(''); // not one line per minute
    expect(t.run().err).toContain('not a fast-forward'); // but a reminder on the 10th
    expect(t.calls()).not.toMatch(/git merge --ff-only|git reset|up@/);
    rmSync(join(t.st, 'health'));
    const down = t.run();
    expect(down.code).toBe(0);
    expect(down.out).toBe('scry up on aaaaaaa\n');
    expect(down.err).toContain('not a fast-forward');
    expect(t.calls()).not.toMatch(/git merge --ff-only|git reset/);
    expect(t.head()).toBe(A);
  });

  it('passes the local override file as a second -f in every compose call, and only when it exists', () => {
    const t = setup();
    writeFileSync(join(t.root, 'infra/docker-compose.override.yml'), 'services: {}\n');
    expect(t.run().code).toBe(0);
    const withIt = t.calls().split('\n').filter((l) => l.startsWith('docker'));
    expect(withIt.length).toBeGreaterThanOrEqual(2);
    for (const l of withIt) expect(l).toMatch(/^docker,docker-compose\.yml,docker-compose\.override\.yml /);
    const u = setup();
    expect(u.run().code).toBe(0);
    const without = u.calls().split('\n').filter((l) => l.startsWith('docker'));
    expect(without.length).toBeGreaterThanOrEqual(2);
    for (const l of without) expect(l).toMatch(/^docker,docker-compose\.yml /);
  });

  it('says so and does not rebuild the rejected commit every minute when git refuses the rollback', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    t.w('reset_fail', '');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('needs a person');
    expect(r.err).toContain('still on the rejected commit');
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(B);
    rmSync(join(t.st, 'health')); // the stack is down, the checkout is on the bad commit
    const built = ups(t.calls()).length;
    for (let i = 0; i < 2; i++) expect(t.run().code).toBe(1); // stack down: the unit shows as failed, reminders are rate-limited
    expect(ups(t.calls()).length).toBe(built);
  });

  it('rolls back with --keep when the new commit needs a variable that is not set', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('merge_needs_var', '');
    writeFileSync(join(t.root, 'local-edit'), 'by hand\n');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('NEWVAR');
    expect(t.calls()).toContain(`git reset --keep ${A}`);
    expect(t.calls()).not.toContain('--hard');
    expect(readFileSync(join(t.root, 'local-edit'), 'utf8')).toBe('by hand\n');
    expect(ups(t.calls())).toEqual([]);
  });

  it('limits the time of git network commands and treats a failed fetch as a quiet no-op', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('fetch_fail', '');
    const first = t.run();
    expect(first.code).toBe(0);
    expect(first.err.trim()).toMatch(/^git fetch failed or timed out \(.*Recv failure.*\); the next run retries$/);
    expect(t.calls()).toMatch(/timeout 60 git -c http\.lowSpeedLimit=\d+ -c http\.lowSpeedTime=\d+ fetch -q origin main/);
    for (let i = 2; i < 10; i++) expect(t.run().all).toBe('');
    const tenth = t.run();
    expect(tenth.code).toBe(0);
    expect(tenth.err).toMatch(/\[10 runs in a row, since \d{4}-\d\d-\d\dT[\d:]+Z\]/);
    expect(ups(t.calls())).toEqual([]);
    rmSync(join(t.st, 'fetch_fail'));
    expect(t.run().all).toBe('');
    t.w('fetch_fail', '');
    expect(t.run().err).toContain('git fetch failed'); // the count started over
  });

  it('exits 0 when the fetch times out', () => {
    const t = setup();
    t.w('timeout_fire', '');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain('timed out');
    expect(r.err.trim().split('\n')).toHaveLength(1);
  });

  it('rolls back to the last healthy commit, not to a HEAD left on a rejected one', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    expect(t.run().code).toBe(0); // records A as healthy
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    t.w('reset_fail', '');
    expect(t.run().code).not.toBe(0); // rollback refused: HEAD stays on B, the old stack still runs
    expect(t.head()).toBe(B);
    rmSync(join(t.st, 'reset_fail'));
    t.w('ORIGIN', C + '\n');
    t.w('health_fail', C + '\n');
    expect(t.run().code).not.toBe(0);
    expect(t.calls()).toContain(`git reset --keep ${A}`);
    expect(t.head()).toBe(A);
    expect(ups(t.calls()).map((l) => l.split(' ')[0]).slice(-2)).toEqual([`up@${C}`, `up@${A}`]);
  });

  it('removes the divergence marker when the condition is gone, so a second one is reported', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('diverged', '');
    t.w('ORIGIN', B + '\n');
    expect(t.run().err).toContain('not a fast-forward');
    expect(t.run().all).toBe('');
    rmSync(join(t.st, 'diverged'));
    t.w('ORIGIN', A + '\n');
    expect(t.run().all).toBe('');
    expect(existsSync(join(t.root, '.git/scry-deploy.lock.diverged'))).toBe(false);
    t.w('diverged', '');
    t.w('ORIGIN', B + '\n');
    expect(t.run().err).toContain('not a fast-forward');
  });

  it('the stuck state is reminded now and then, exits 1 while the stack is down, and loses its marker once HEAD has left the rejected commit', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('build_fail', B + '\n');
    t.w('reset_fail', '');
    t.run();
    rmSync(join(t.st, 'health'));
    const first = t.run();
    expect(first.code).toBe(1); // stuck with the stack down: the unit shows as failed
    expect(first.err).toContain('(stack down)');
    expect(first.err).toContain('needs a person');
    for (let i = 2; i < 10; i++) expect(t.run().all).toBe('');
    expect(t.run().err).toMatch(/needs a person \[10 runs in a row/);
    t.w('ORIGIN', C + '\n');
    expect(t.run().out).toBe('scry up on ccccccc\n');
    t.run();
    expect(existsSync(join(t.root, '.git/scry-deploy.lock.stuck'))).toBe(false);
  });

  it('never records a rejected HEAD as the good commit, and reminds while the old stack serves', () => {
    const t = setup();
    t.w('HEAD', B + '\n');
    t.w('ORIGIN', B + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-rejected'), B + '\n');
    t.w('health', 'healthy\nhealthy\n');
    const r = t.run();
    expect(r.code).toBe(0); // stuck with the stack up: only a reminder
    expect(r.err).toContain('(stack up)');
    expect(r.err).toContain('needs a person');
    expect(existsSync(join(t.root, '.git/scry-deploy-good'))).toBe(false);
  });

  it('records the commit that passed the health check as the good one', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    expect(t.run().code).toBe(0);
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(B);
  });

  it.each([['garbage', null], ['', null], [B, 'cat_file_fail']])('ignores a good-sha file that is %j and says so', (content, flag) => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', C + '\n');
    t.w('health_fail', C + '\n');
    writeFileSync(join(t.root, '.git/scry-deploy-good'), content + '\n');
    if (flag) t.w(flag, '');
    const r = t.run();
    expect(r.err).toContain('does not name a commit');
    expect(r.err).not.toMatch(/rolling back to \s*$/m);
    expect(t.head()).toBe(A); // rolled back to HEAD as it was
    expect(t.calls()).toContain(`git reset --keep ${A}`);
  });

  it('survives a fetch counter file with garbage in it', () => {
    const t = setup();
    t.w('fetch_fail', '');
    writeFileSync(join(t.root, '.git/scry-deploy.lock.fetchfail'), 'what is this 12x\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain('git fetch failed');
    expect(readFileSync(join(t.root, '.git/scry-deploy.lock.fetchfail'), 'utf8')).toMatch(/^1 \d+\n$/);
  });

  it('rejects nothing when the compose files do not parse, and deploys once they do', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('config_fail', 'override');
    writeFileSync(join(t.root, 'infra/docker-compose.override.yml'), 'services: {}\n');
    const r = t.run();
    expect(r.code).toBe(0);
    expect(r.err).toContain('override does not parse');
    expect(existsSync(join(t.root, '.git/scry-deploy-rejected'))).toBe(false);
    expect(t.head()).toBe(A);
    expect(t.calls()).toContain(`git reset --keep ${A}`);
    expect(ups(t.calls())).toEqual([]);
    expect(t.run().all).toBe(''); // a reminder, not a line per minute
    rmSync(join(t.st, 'config_fail'));
    expect(t.run().out).toBe('scry up on bbbbbbb\n');
    expect(existsSync(join(t.root, '.git/scry-deploy.lock.compose'))).toBe(false); // re-armed
    t.w('ORIGIN', C + '\n');
    t.w('config_fail', 'override');
    expect(t.run().err).toContain('override does not parse');
  });

  it('rejects a commit whose tracked compose file does not parse, like a failed build', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('config_fail', 'main');
    writeFileSync(join(t.root, 'infra/docker-compose.override.yml'), 'services: {}\n');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('rolling back to aaaaaaa');
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(B);
    expect(t.head()).toBe(A);
  });

  it('with a real git repository: an obstruction that blocks the rollback keeps newer commits from replacing the stack', () => {
    const t = setup();
    const { g, work, next, shaA } = realGit(t);
    t.w('health', 'healthy\nhealthy\n');
    expect(t.run().code).toBe(0); // A is healthy and recorded as good
    expect(readFileSync(join(t.root, '.git/scry-deploy-good'), 'utf8').trim()).toBe(shaA);
    // B deletes f; its build fails; meanwhile somebody puts an untracked file at that path, so going back to A is refused
    const shaB = next('B', () => rmSync(join(work, 'f')));
    t.w('build_fail', shaB + '\n');
    writeFileSync(join(t.st, 'on_build_fail'), `echo mine > "${join(t.root, 'f')}"\n`);
    const refused = t.run();
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('needs a person');
    const shaC = next('C', () => writeFileSync(join(work, 'g'), 'new\n'));
    t.w('health_fail', shaC + '\n');
    const built = ups(t.calls()).length;
    for (let i = 0; i < 3; i++) expect(t.run().code).toBe(0);
    expect(ups(t.calls()).length).toBe(built); // C never replaced the working stack
    expect(g(t.root, 'rev-parse', 'HEAD')).toBe(shaB);
    // the obstruction goes away: the checkout leaves B, then C is tried
    rmSync(join(t.root, 'f'));
    rmSync(join(t.st, 'health_fail'));
    expect(t.run().out).toContain('scry up on ' + shaC.slice(0, 7));
  });

  it('reports a refused rollback after the env check failed on the new commit', () => {
    const t = setup();
    t.w('health', 'healthy\nhealthy\n');
    t.w('ORIGIN', B + '\n');
    t.w('merge_needs_var', '');
    t.w('reset_fail', '');
    const r = t.run();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('needs a person');
    expect(readFileSync(join(t.root, '.git/scry-deploy-rejected'), 'utf8').trim()).toBe(B);
  });

  it('the compose file builds the server image in api only', () => {
    const text = readFileSync(repo + 'infra/docker-compose.yml', 'utf8');
    const lines = text.split('\n');
    const block = (start: RegExp) => {
      const i = lines.findIndex((l) => start.test(l));
      expect(i).toBeGreaterThanOrEqual(0);
      const out: string[] = [];
      for (let j = i + 1; j < lines.length && !/^\S|^ {2}\S/.test(lines[j]!); j++) out.push(lines[j]!);
      return out.join('\n');
    };
    expect(text.match(/^\s+build:/gm)).toHaveLength(1);
    expect(block(/^ {2}api:/)).toMatch(/^\s+build:/m);
    expect(block(/^ {2}worker:/)).toMatch(/^\s+pull_policy: never$/m);
    expect(block(/^ {2}worker:/)).not.toMatch(/build:/);
    expect(block(/^x-server:/)).not.toMatch(/build:/);
  });

  it('is not healthy while one api replica is unhealthy', () => {
    const t = setup();
    t.w('health', 'healthy\nunhealthy\n');
    t.w('health_fail', A + '\n');
    const r = t.run();
    expect(r.code).toBe(1);
    expect(ups(t.calls())).toHaveLength(1);
  });

  describe('--install', () => {
    it('writes the units with this checkout path, enables the timer, and is idempotent', () => {
      const t = setup();
      expect(t.run('--install').code).toBe(0);
      const svc = readFileSync(join(t.units, 'scry-deploy.service'), 'utf8');
      expect(svc).toContain(`ExecStart=${t.root}/infra/deploy.sh`);
      expect(svc).toContain(`WorkingDirectory=${t.root}`);
      expect(svc).toContain('Type=oneshot');
      expect(svc).toContain('TimeoutStartSec=30min');
      const timer = readFileSync(join(t.units, 'scry-deploy.timer'), 'utf8');
      expect(timer).toContain('OnBootSec=30s');
      expect(timer).toContain('OnUnitInactiveSec=1min');
      expect(t.calls()).toContain('systemctl daemon-reload');
      expect(t.calls()).toContain('systemctl enable --now scry-deploy.timer');
      const mtime = statSync(join(t.units, 'scry-deploy.service')).mtimeMs;
      writeFileSync(join(t.st, 'calls'), '');
      expect(t.run('--install').code).toBe(0);
      expect(statSync(join(t.units, 'scry-deploy.service')).mtimeMs).toBe(mtime);
      expect(t.calls()).not.toContain('daemon-reload');
    });

    it('refuses a checkout path that would break the unit file', () => {
      const t = setup();
      const odd = t.root + ' x%y';
      mkdirSync(join(odd, 'infra'), { recursive: true });
      copyFileSync(join(t.root, 'infra/deploy.sh'), join(odd, 'infra/deploy.sh'));
      const r = spawnSync('/bin/bash', [join(odd, 'infra/deploy.sh'), '--install'], { encoding: 'utf8', env: { PATH: t.bin, SCRY_UNIT_DIR: t.units } });
      expect(r.status).not.toBe(0);
      expect(existsSync(join(t.units, 'scry-deploy.service'))).toBe(false);
    });
  });

  describe('infra/.env', () => {
    it('names every missing required variable and builds nothing', () => {
      const t = setup('DOMAIN=\nPOSTGRES_USER=scry\nPOSTGRES_PASSWORD=pgpass1234\nPOSTGRES_DB=\nDATABASE_URL=postgres://scry:pgpass1234@postgres/x\nREDIS_URL=\nJWT_PRIVATE_KEY=k\n');
      const r = t.run();
      expect(r.code).not.toBe(0);
      expect(r.err).toContain('DOMAIN');
      expect(r.err).toContain('POSTGRES_DB');
      expect(r.err).toContain('REDIS_URL');
      expect(r.err).not.toContain('POSTGRES_USER');
      expect(r.all).not.toContain('pgpass1234');
      expect(ups(t.calls())).toEqual([]);
    });

    it('reads CRLF files and takes the last duplicate key, as compose does', () => {
      const t = setup(ENV_OK.replace(/\n/g, '\r\n').replace('REDIS_URL=redis://redis:6379', 'REDIS_URL=') );
      const r = t.run();
      expect(r.err).toContain('REDIS_URL');
      expect(r.err).not.toContain('DOMAIN');
      const ok = setup('DOMAIN=\n' + ENV_OK.replace(/\n/g, '\r\n').replace('DOMAIN=api.example.test', 'DOMAIN="api.example.test"'));
      expect(ok.run().code).toBe(0);
      const bad = setup(ENV_OK + 'DOMAIN=\n');
      const rb = bad.run();
      expect(rb.code).not.toBe(0);
      expect(rb.err).toContain('DOMAIN');
    });

    it('tightens a hand-made .env to mode 600 on every run', () => {
      const t = setup();
      chmodSync(t.envFile, 0o644);
      t.run();
      expect((statSync(t.envFile).mode & 0o777).toString(8)).toBe('600');
    });

    it('refuses forms it cannot read for a variable it would write or report, and writes nothing', () => {
      const text = 'export DOMAIN=api.example.test\nPOSTGRES_USER = scry\nPOSTGRES_DB: scrydb\n  REDIS_URL=redis://redis\nPOSTGRES_PASSWORD=\nDATABASE_URL=\nJWT_PRIVATE_KEY=\n';
      const t = setup(text);
      const r = t.run();
      expect(r.code).not.toBe(0);
      for (const n of ['DOMAIN', 'POSTGRES_USER', 'POSTGRES_DB', 'REDIS_URL']) expect(r.err).toContain(n);
      expect(r.err).toContain('KEY=value');
      expect(readFileSync(t.envFile, 'utf8')).toBe(text);
      expect(ups(t.calls())).toEqual([]);
    });

    it.each(['fail', 'empty'])('writes nothing and names the variable when openssl %s', (mode) => {
      const text = 'DOMAIN=d\nPOSTGRES_USER=u\nPOSTGRES_PASSWORD=\nPOSTGRES_DB=b\nDATABASE_URL=\nREDIS_URL=r\nJWT_PRIVATE_KEY=\n';
      const t = setup(text);
      t.w('openssl_mode', mode);
      const r = t.run();
      expect(r.code).not.toBe(0);
      expect(r.err).toContain('could not generate POSTGRES_PASSWORD');
      expect(r.err).not.toContain('generated');
      expect(readFileSync(t.envFile, 'utf8')).toBe(text);
      // a key that fails after the password was written
      const t2 = setup(text.replace('POSTGRES_PASSWORD=', 'POSTGRES_PASSWORD=p').replace('DATABASE_URL=', 'DATABASE_URL=x'));
      t2.w('openssl_mode', mode);
      const r2 = t2.run();
      expect(r2.err).toContain('could not generate JWT_PRIVATE_KEY');
      expect(readFileSync(t2.envFile, 'utf8')).not.toContain('JWT_PRIVATE_KEY=B');
    });

    it('writes .env atomically: a failing write leaves the old file and no temp file', () => {
      const text = 'DOMAIN=d\nPOSTGRES_USER=u\nPOSTGRES_PASSWORD=\nPOSTGRES_DB=b\nDATABASE_URL=\nREDIS_URL=r\nJWT_PRIVATE_KEY=\n';
      const t = setup(text);
      rmSync(join(t.bin, 'awk'));
      writeFileSync(join(t.bin, 'awk'), '#!/bin/bash\necho garbage\nexit 1\n');
      chmodSync(join(t.bin, 'awk'), 0o755);
      expect(t.run().code).not.toBe(0);
      expect(readFileSync(t.envFile, 'utf8')).toBe(text);
      expect(readdirSync(join(t.root, 'infra')).filter((f) => f.startsWith('.env.'))).toEqual([]);
    });

    it('replaces .env by renaming a temp file from the same directory', () => {
      const t = setup('DOMAIN=d\nPOSTGRES_USER=u\nPOSTGRES_PASSWORD=\nPOSTGRES_DB=b\nDATABASE_URL=\nREDIS_URL=r\nJWT_PRIVATE_KEY=k\n');
      expect(t.run().code).toBe(0);
      const mvs = t.calls().split('\n').filter((l) => l.startsWith('mv '));
      expect(mvs.length).toBeGreaterThan(0);
      for (const l of mvs) {
        const [, from, to] = l.split(' ');
        expect(to).toBe(t.envFile);
        expect(dirname(from!)).toBe(dirname(t.envFile));
      }
    });

    it('also checks before a new commit is merged', () => {
      const t = setup('DOMAIN=\n');
      t.w('ORIGIN', B + '\n');
      expect(t.run().code).not.toBe(0);
      expect(t.calls()).not.toMatch(/git merge --ff-only|up@/);
    });

    it('generates an empty password (with a matching DATABASE_URL) and JWT key, keeps mode 600, prints no value', () => {
      const t = setup('DOMAIN=api.example.test\nPOSTGRES_USER=scry\nPOSTGRES_PASSWORD=\nPOSTGRES_DB=scrydb\nDATABASE_URL=\nREDIS_URL=redis://redis:6379\nJWT_PRIVATE_KEY=\n');
      const r = t.run();
      expect(r.code).toBe(0);
      const env = readFileSync(t.envFile, 'utf8');
      expect(env).toContain(`POSTGRES_PASSWORD=${HEX}\n`);
      expect(HEX).toMatch(/^[0-9a-f]+$/);
      expect(env).toContain(`DATABASE_URL=postgres://scry:${HEX}@postgres:5432/scrydb\n`);
      expect(env).toContain('JWT_PRIVATE_KEY=BEGINPEM\\nKEYSECRETLINE\\nENDPEM\\n\n');
      expect((statSync(t.envFile).mode & 0o777).toString(8)).toBe('600');
      expect(r.all).not.toMatch(new RegExp(`${HEX}|KEYSECRETLINE|BEGINPEM`));
      expect(r.err).toContain('POSTGRES_PASSWORD');
      expect(r.err).toContain('JWT_PRIVATE_KEY');
    });

    it('does not invent a password when DATABASE_URL already carries another one', () => {
      const t = setup(ENV_OK.replace('POSTGRES_PASSWORD=pgpass1234', 'POSTGRES_PASSWORD='));
      const r = t.run();
      expect(r.code).not.toBe(0);
      expect(r.err).toContain('POSTGRES_PASSWORD');
      expect(readFileSync(t.envFile, 'utf8')).not.toContain(HEX);
    });
  });
});
