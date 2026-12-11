// AC-0.4: сервер отвечает /health и отдаёт Verdict по схеме @scry/shared. Нужен поднятый сервер: SCRY_API_BASE.
import { describe, expect, it } from 'vitest';

const base = process.env.SCRY_API_BASE;

describe.skipIf(!base)('AC-0.4 сервер', () => {
  it('GET /health → 200', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
  });
  it.todo('GET /v1/xray/token/{SOL} → Verdict по схеме, у фактов sources не пуст');
});
