import { describe, expect, it } from 'vitest';
import { MINT, TOKEN, addr, appWith, getJson, infoDoc, marketDoc, searchDoc, splMint, withOver, type Table } from './testkit.js';

// One info line per X-Ray request names the sources that did not arrive (names and codes only).
const re = (s: string) => new RegExp(s);
const full = Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: i ? 'FILL' : 'GIGA' }));
async function ask(path: 'deep' | 'fast', over: Table = [], xray: { deepBudgetMs?: number } = {}) {
  const logs: string[] = [];
  const { app } = appWith(path === 'deep' ? withOver(over) : [...over, ...withOver([])], { mintAccount: splMint, ...xray }, true, undefined, undefined, 0, logs);
  const r = await getJson(app, path === 'deep' ? `/v1/xray/token/${MINT}/deep` : `/v1/xray/token/${MINT}`, TOKEN);
  const line = logs.map((l) => JSON.parse(l) as Record<string, any>).find((l) => l.msg === 'xray sources') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { r, line, raw: logs.join('') };
}

describe('xray sources log line', () => {
  it('deep, a symbol whose search fills all five pages: complete, no extra line', async () => {
    const { r, line } = await ask('deep', [[re('search/pools'), searchDoc(full)]]);
    expect(r.body.verdict.partial).toBe(false);
    expect(line).toBeUndefined(); // everything arrived: no extra line
  });
  it('a failed search page is named and makes the clone rule incomplete', async () => {
    const { r, line } = await ask('deep', [[re('page=4'), 500], [re('search/pools'), searchDoc(full)]]);
    expect(r.body.verdict.partial).toBe(true);
    expect(line.skipped).toContain('clones_incomplete');
  });
  it('an HTTP error is named with its code and marks the verdict partial', async () => {
    const { r, line } = await ask('deep', [[re('top_holders'), 500]]);
    expect(r.body.verdict.partial).toBe(true);
    expect(line.failed).toContainEqual({ source: 'top_holders', code: 'http' });
    expect(line.skipped).toContain('source_failed');
  });
  it('a document the parser rejects is named with code parse', async () => {
    const { r, line } = await ask('deep', [[re('top_traders'), { data: 'nonsense' }]]);
    expect(r.body.verdict.partial).toBe(true);
    expect(line.failed).toContainEqual({ source: 'top_traders', code: 'parse' });
  });
  it('a late source is named with code timeout', async () => {
    const { line } = await ask('deep', [[re('holders_chart'), 'hang']], { deepBudgetMs: 300 });
    expect(line.failed).toContainEqual({ source: 'holders_chart', code: 'timeout' });
  });
  it('the line carries names and codes only: no body, no address', async () => {
    const { line } = await ask('deep', [[re('top_holders'), 500], [re('top_traders'), { data: 'x' }]]);
    expect(Object.keys(line).filter((k) => !['level', 'time', 'pid', 'hostname', 'reqId'].includes(k)).sort()).toEqual(['by', 'failed', 'msg', 'partial', 'route', 'skipped']);
    expect(JSON.stringify(line.failed) + JSON.stringify(line.skipped) + JSON.stringify(line.by)).not.toContain(MINT);
  });
  it('a price document without the 24 h change: an established token stays complete, any other token is partial and the line names R13', async () => {
    const noChange = { data: { attributes: { token_prices: { [MINT]: null }, h24_price_change_percentage: { [MINT]: '' }, total_reserve_in_usd: { [MINT]: '200000' } } } };
    const listed: Table = [[re(`tokens/${MINT}/info`), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true })], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({ market_cap_usd: '60000000' })]];
    const est = await ask('deep', [[re('token_price'), noChange], ...listed, [re('search/pools'), searchDoc(full)]]);
    expect(est.r.body.verdict.partial).toBe(false);
    const other = await ask('deep', [[re('token_price'), noChange], [re('search/pools'), searchDoc(full)]]);
    expect(other.r.body.verdict.partial).toBe(true);
    expect(other.line.by).toEqual(['R13']);
  });
  it('fast path: a failed market document is named (no address), a healthy request writes no line', async () => {
    const bad = await ask('fast', [[new RegExp(`/tokens/${MINT}\\?`), 500]]);
    expect(bad.line).toMatchObject({ route: 'fast', partial: true });
    expect(bad.line.failed).toContainEqual({ source: 'market', code: 'http' });
    const ok = await ask('fast');
    expect(ok.line).toBeUndefined();
    expect(Object.keys(bad.line).filter((k) => !['level', 'time', 'pid', 'hostname', 'reqId'].includes(k)).sort()).toEqual(['by', 'failed', 'msg', 'partial', 'route', 'skipped']);
    expect(JSON.stringify(bad.line.failed) + JSON.stringify(bad.line.skipped) + JSON.stringify(bad.line.by)).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,}/); // no address in the fast line either
  });
});
