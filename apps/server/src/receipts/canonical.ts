// Canonical JSON: shared by receipts and the X-Ray verdict store (the same bytes must hash to the same value in both).
/** JSON with every object's keys sorted and no whitespace: the same value always gives the same bytes. */
export const canonicalJson = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonicalJson).join(',')}]`
    : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v);
