import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The public landing page (infra/landing, hosted on Vercel). Static checks: nothing external sneaks in, the page stays honest about
// its own files (screenshots exist, no prototype leftovers), and the serving config keeps its headers.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p: string) => readFileSync(root + p, 'utf8');

const HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'github.com', 'www.coingecko.com', 'www.w3.org'];

const problems = (html: string, shotExists: (f: string) => boolean = (f) => existsSync(root + 'docs/screenshots/' + f)): string[] => {
  const out: string[] = [];
  if (/<script[^>]*\ssrc/i.test(html)) out.push('script src');
  if (/<iframe/i.test(html)) out.push('iframe');
  for (const m of html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)) if (!m[0].includes('https://fonts.googleapis.com/')) out.push('stylesheet ' + m[0]);
  const hosts = [...new Set([...html.matchAll(/https?:\/\/([^/\s"'<>);]+)/g)].map((m) => m[1]!))].sort();
  if (hosts.join() !== [...HOSTS].sort().join()) out.push('hosts ' + hosts.join());
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/href="#([^"]+)"/g)) if (!ids.has(m[1])) out.push('dangling #' + m[1]);
  for (const w of ['prototype', 'claude', '__FRAME']) if (html.toLowerCase().includes(w.toLowerCase())) out.push('contains ' + w);
  for (const m of html.matchAll(/(?:src|href)="img\/([^"]+)"/g)) if (!shotExists(m[1]!)) out.push('missing screenshot ' + m[1]);
  return out;
};

describe('landing page', () => {
  const html = read('infra/landing/index.html');

  it('has no external scripts, frames or hosts, no dangling anchors, no prototype leftovers, and every screenshot exists', () => {
    expect(problems(html)).toEqual([]);
    expect(html.match(/src="img\//g)?.length).toBe(3);
  });

  it('each check fails on its own assertion when the thing it guards is broken', () => {
    const bad = (s: string) => problems(s).join('|');
    expect(bad(html.replace('<head>', '<head><script src="/a.js"></script>'))).toBe('script src');
    expect(bad(html.replace('<head>', '<head><iframe></iframe>'))).toBe('iframe');
    expect(bad(html.replace('<head>', '<head><link rel="stylesheet" href="/a.css">'))).toContain('stylesheet');
    expect(bad(html.replace('</body>', '<a href="https://evil.example/">x</a></body>'))).toContain('hosts');
    expect(bad(html.replace('href="#data"', 'href="#nope"'))).toBe('dangling #nope');
    expect(bad(html.replace('<title>SCRY', '<title>prototype SCRY'))).toBe('contains prototype');
    expect(bad(html.replace('<title>SCRY', '<title>Claude SCRY'))).toBe('contains claude');
    expect(bad(html.replace('<title>SCRY', '<title>__FRAME SCRY'))).toBe('contains __FRAME');
    expect(bad(html.replace('</body>', '<img src="img/nope.png"></body>'))).toBe('missing screenshot nope.png');
  });

  it('keeps the content security policy', () => {
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'none'">`);
  });

  it('serves with the three security headers on every path and clean urls', () => {
    const v = JSON.parse(read('infra/landing/vercel.json')) as { cleanUrls?: boolean; headers?: { source: string; headers: { key: string; value: string }[] }[] };
    expect(v.cleanUrls).toBe(true);
    const all = (v.headers ?? []).filter((h) => h.source === '/(.*)').flatMap((h) => h.headers);
    expect(Object.fromEntries(all.map((h) => [h.key, h.value]))).toEqual({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    });
  });

  it('tracks only index.html and vercel.json in git (no screenshot copies, no .vercel)', () => {
    const files = execFileSync('git', ['ls-files', 'infra/landing'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).sort();
    expect(files).toEqual(['infra/landing/index.html', 'infra/landing/vercel.json']);
  });
});
