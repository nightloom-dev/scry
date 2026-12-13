// Public receipt page (GET /r/{hash}), SPEC 9.3 / 4.13. Built from docs/design/v2/PublicReceipt.dc.html.
// Every value is HTML-escaped (token names come from chain metadata); no inline script or style attribute: one <style>
// block allowed by its hash in the Content-Security-Policy.
import { createHash } from 'node:crypto';
import { Signature, type Cluster } from '@scry/shared';

export type PageData = {
  hash: string; cluster: Cluster; publicKey: string; signature: string; memoSignature: string | null;
  payload: { mint: string; level: 'CLEAN' | 'CAUTION' | 'DANGER'; score: number; headlineKey: string; factsDigest: string; verdictHash: string; dataAsOf: string; issuedAt: string };
  headlineParams: Record<string, string | number>;
  facts: { severity: string; key: string; params: Record<string, string | number> }[];
};

export const esc = (v: unknown): string =>
  String(v).replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);

export const MAX_VALUE = 64; // characters of one shown value (symbol, name, a parameter value, a key)
export const MAX_PARAMS = 8;
export const MAX_FACTS = 6;
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu; // control and format characters: bidi marks and overrides (U+200E/F, U+202A-E, U+2066-9), zero-width, line breaks
/** Shown text: control and bidi characters removed, length capped. */
export const clean = (v: unknown, max = MAX_VALUE): string => {
  const s = String(v).replace(UNSAFE, '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
};
const txt = (v: unknown, max?: number) => esc(clean(v, max));

/** English text of the headline keys X-Ray and the detector emit (SPEC 5.5.4); any other key shows a neutral line. */
export const HEADLINES: Record<string, string> = {
  'headline.healthy': 'Healthy inflow: no liquidity removed, holders growing, smart money holding',
  'headline.insiders_exiting': 'Insiders exiting: liquidity removed and top traders already sold',
  'headline.lp_removed': 'Liquidity was removed from the pool',
  'headline.clone': 'Clone: one of several tokens with the same name',
};
export const headlineText = (key: string) => HEADLINES[key] ?? 'SCRY verdict';

const COINGECKO_URL = 'https://www.coingecko.com/en/api?utm_source=scry&utm_medium=referral';
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap';

const CSS = `body{margin:0;background:#07090b;color:#f2f5f7;font-family:Geist,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#f2f5f7;text-decoration:none;border-bottom:1px solid #f2f5f7}a:focus-visible{outline:2px solid #f2f5f7;outline-offset:2px}
.mono,.l{font-family:'Geist Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums}
.l{font-size:11px;line-height:16px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#7d8892}
header{display:flex;justify-content:space-between;align-items:center;height:64px;padding:0 48px;border-bottom:1px solid #232a30}
.brand{font-size:20px;font-weight:600;letter-spacing:-.04em}
main{padding:56px 48px;display:flex;flex-wrap:wrap;justify-content:center;gap:64px;align-items:flex-start}
.card{width:520px;max-width:100%;box-sizing:border-box;padding:32px;background:#0d1013;border:1px solid #232a30;border-radius:8px}
aside{width:360px;max-width:100%}
.row{display:flex;justify-content:space-between;align-items:center;gap:16px;min-height:44px;box-sizing:border-box;border-top:1px solid #232a30}
.rows{margin-top:16px;border-bottom:1px solid #232a30}
.v{font-size:14px;line-height:20px;font-weight:500;color:#f2f5f7;overflow-wrap:anywhere;text-align:right}
.mint{font-size:12px;color:#a3adb6;overflow-wrap:anywhere}
.badge{display:inline-flex;align-items:center;gap:8px;padding:4px 8px;border-radius:4px}
.score{font-size:56px;line-height:56px;font-weight:500;letter-spacing:-.02em}
h1{margin:20px 0 0;font-size:28px;line-height:32px;font-weight:600;letter-spacing:-.02em;overflow-wrap:anywhere}
p{margin:8px 0 0;font-size:14px;line-height:20px;color:#a3adb6}
.tag{display:inline-flex;padding:3px 7px;border-radius:4px;border:1px solid #232a30;color:#a3adb6}
.tag2{display:inline-flex;padding:4px 8px;border-radius:4px;background:#151a1e;color:#a3adb6}
.gauge{display:block;width:100%;height:20px;margin-top:8px}
.top{border:0}.mt16{margin-top:16px}.mt24{margin-top:24px}.split{display:flex;justify-content:space-between;align-items:center;margin-top:24px}
.big{display:flex;gap:16px;margin-top:12px;align-items:flex-end}.grow{flex:1}.col{margin-top:24px;display:flex;flex-direction:column;gap:8px;align-items:flex-start}.bare{border-bottom:0}.ink{color:#f2f5f7}
.CLEAN{background:#0b2622;color:#3fd9c4}.CAUTION{background:#2b2008;color:#f2b33d}.DANGER{background:#33120e;color:#ff5a47}
.cCLEAN{color:#3fd9c4}.cCAUTION{color:#f2b33d}.cDANGER{color:#ff5a47}
.btn{display:flex;align-items:center;justify-content:center;height:48px;border:1px solid #5f6b75;border-radius:8px;font-size:16px;font-weight:600}`;
export const CSS_HASH = `sha256-${createHash('sha256').update(CSS).digest('base64')}`;

/** Allows only what the page uses: its own style block, the Google Fonts stylesheet and font files. */
export const CSP = `default-src 'none'; style-src '${CSS_HASH}' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** Explorer link on a fixed host; the signature is checked to be base58 and escaped anyway. */
export const explorerTx = (sig: string, cluster: Cluster) =>
  Signature.safeParse(sig).success ? `https://explorer.solana.com/tx/${sig}${cluster === 'devnet' ? '?cluster=devnet' : ''}` : null;

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s);
const params = (p: Record<string, string | number>) => Object.entries(p).slice(0, MAX_PARAMS).map(([k, v]) => `${txt(k)}: ${txt(v)}`).join(' · ');
const row = (label: string, value: string) => `<div class="row"><span class="l">${label}</span><span class="v mono">${value}</span></div>`;
const when = (iso: string) => txt(iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC'));

export function renderReceipt(d: PageData): string {
  const { payload: p } = d;
  const memo = d.memoSignature ? explorerTx(d.memoSignature, d.cluster) : null;
  const facts = d.facts.slice(0, MAX_FACTS).map((f) => row(txt(f.severity), `${txt(f.key)}${Object.keys(f.params).length ? ` · ${params(f.params)}` : ''}`)).join('');
  const x = Math.max(0, Math.min(100, p.score));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>SCRY receipt ${esc(short(d.hash))}</title>
<link rel="stylesheet" href="${esc(FONTS_CSS)}"><style>${CSS}</style></head>
<body><header><span class="brand">SCRY</span><span class="l">Public receipt</span><span class="mono v">/r/${esc(d.hash)}</span></header>
<main><section class="card"><div class="row top"><span class="l">Verdict receipt</span><span class="l">${when(p.issuedAt)}</span></div>
<div class="mint mono mt16">${txt(p.mint, 64)}</div>
<div class="split"><span class="badge l ${p.level}">${esc(p.level)}</span><span class="l">Data as of ${when(p.dataAsOf)}</span></div>
<div class="big"><div class="score mono">${esc(p.score)}</div><div class="grow"><div class="l">/ 100 · Computed by SCRY, not a CoinGecko field</div>
<svg class="gauge c${p.level}" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="12" width="100" height="8" fill="#151a1e"/><rect x="${x}" y="0" width="1.2" height="20" fill="currentColor"/></svg></div></div>
<h1>${esc(headlineText(p.headlineKey))}</h1>${Object.keys(d.headlineParams).length ? `<p class="mono">${params(d.headlineParams)}</p>` : ''}
<div class="rows">${facts}</div>
<div class="mt16"><span class="l">Data: CoinGecko · Computed by SCRY</span></div></section>
<aside><div class="l ink">Verify this receipt</div><p>SCRY signs the verdict payload with ed25519 over its canonical JSON. The signature shown is computed from the stored payload each time this page is shown, with the key the server holds now. The optional memo transaction anchors the verdict hash on Solana.</p>
<div class="rows">${row('Hash', esc(d.hash))}${row('Verdict hash', txt(p.verdictHash, 128))}${row('Facts digest', txt(p.factsDigest))}${row('Public key', esc(d.publicKey))}${row('Signature', esc(d.signature))}${row('Network', `Solana ${esc(d.cluster)}`)}
${row('Memo tx', memo ? `<a href="${esc(memo)}" rel="noopener noreferrer">${esc(short(d.memoSignature!))}</a>` : 'not anchored')}</div>
${memo ? `<div class="mt24"><a class="btn" href="${esc(memo)}" rel="noopener noreferrer">Open in Explorer</a></div>` : ''}
<div class="col"><a class="tag l bare" href="${COINGECKO_URL}" rel="noopener noreferrer">Powered by CoinGecko API</a><span class="tag2 l">Computed by SCRY, not a CoinGecko field</span></div></aside></main></body></html>`;
}
