// A running server answers /health and serves a Verdict that matches the @scry/shared schema. Skipped unless SCRY_API_BASE is set.
import { describe, expect, it } from 'vitest';

const base = process.env.SCRY_API_BASE;

describe.skipIf(!base)('server API', () => {
  it('GET /health → 200', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
  });
  it.todo('GET /v1/xray/token/{SOL} → schema-valid Verdict, every fact has sources');
});
