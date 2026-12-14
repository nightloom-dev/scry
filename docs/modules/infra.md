# Module infra

- Owner: artem (see OWNERS)
- Paths: `infra/`
- Contracts: `.env.example` (variable names)
- Related ADRs: ADR-0003

## Purpose

`docker-compose.yml` (caddy, api ×2, worker, postgres:16, redis:7, and a `backup` service under the compose profile `backup`: `pg_dump -Fc` into `${BACKUP_DIR:-./backups}`, optional: run it from cron on the host, e.g. daily `docker compose -f infra/docker-compose.yml run --rm backup`), `Caddyfile` (automatic TLS for `$DOMAIN`; only `/v1/*` and `/r/*` reach the api, everything else answers 404, so `/health` and `/metrics` stay internal; Caddy serves no Terms or Privacy pages),
`.env.example` without values, deployment to a VPS. SPEC: §5.11 (642–647), §5.9.2 (621–628), §14.2 (1123–1132).

## Public API

`docker compose -f infra/docker-compose.yml up`; environment variables from `.env.example`.

## Depends on

The VPS and the domain (provided by people), the secrets of §5.9.2.

## Notes for contributors

`gitleaks` is clean; no key value is in the repository (AC-20).

## Landing page (`infra/landing/`)

- The public SCRY page: one static `index.html` (CSS and JS inline, fonts from Google Fonts) and `vercel.json` (headers `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, and `cleanUrls`). No build step, no `package.json`.
- Caddy is not involved: Vercel hosts the page. `.github/workflows/deploy-landing.yml` deploys it on every push to main that touches `infra/landing/**`, `docs/screenshots/**` or the workflow (`vercel deploy --prod` inside `infra/landing/`); the job is skipped until the `VERCEL_PROJECT_ID` variable is set.
- Screenshots are not stored in git: the workflow copies `docs/screenshots/*.png` into `infra/landing/img/` (the path is in `.gitignore`). The page links to `img/xray.png`, `img/discover.png`, `img/red-phone.png`.
- The CSP is set by a `<meta http-equiv>` tag in the page itself: scripts and styles only inline, external hosts only Google fonts and links to GitHub.
- Local preview: `mkdir -p /tmp/lp/img && cp infra/landing/index.html /tmp/lp/ && cp docs/screenshots/*.png /tmp/lp/img/`, then open `/tmp/lp/index.html` in a browser (or headless Chrome with `--screenshot`).
- Design source: the prototype of the second machine (naezo). Changes made here: title and meta, CSP, removal of the words about the prototype; the texts were checked against the code (the table of CoinGecko endpoints against `apps/server/src`, the WebSocket lines replaced by a line about REST polling, protected buy: the 1% threshold and 5% only toward the worse quote, the Escape Hatch delegate table, the caveat about devnet and a fee of up to 1%, Red Phone: the call comes no later than 4 s, SKR without a domain and without purchases); three real screenshots instead of five slots. The full table of claims is in the comment on task scry-ub6.5.
- Check: `apps/server/src/landing.test.ts` (external hosts, anchors, leftover words, screenshots, headers, the contents of the directory in git).
