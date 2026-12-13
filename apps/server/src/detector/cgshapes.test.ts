import { describe, expect, it } from 'vitest';
import { buildInsiderSet, parseHolders } from './cgshapes.js';

const addr = (n: number) => `ScrySynth${String(n).padStart(2, '0')}`.padEnd(32, '1');

// Live-shaped top_holders: rank 1 is the liquidity pool, labelled "LP"; the rest carry no label.
const doc = {
  data: { attributes: { holders: Array.from({ length: 12 }, (_, i) => ({ rank: i + 1, address: addr(i), amount: String(1000 - i), ...(i === 0 ? { label: 'LP' } : {}) })) } },
};

describe('insider set from live-shaped top_holders', () => {
  const set = buildInsiderSet({ info: {}, holders: parseHolders(doc), traders: [], lpAdds: [] });

  it('does not treat the LP-labelled pool as an insider', () => {
    expect(set.insiders[addr(0)]).toBeUndefined();
    expect(set.topHolders[addr(0)]).toBeUndefined();
  });
  it('fills the 10 top-holder slots with real holders', () => {
    expect(Object.keys(set.topHolders)).toHaveLength(10);
    expect(Object.keys(set.topHolders)).toContain(addr(10));
  });
  it('counts only real holders as insiders (S3 count)', () => {
    expect(Object.keys(set.insiders)).toHaveLength(11);
  });
});
