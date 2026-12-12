import { describe, expect, it } from 'vitest';
import { buildPath, routes } from './routes';

describe('routes', () => {
  it('buildPath подставляет и кодирует параметры', () => {
    expect(buildPath(routes.xrayToken.path, { mint: 'abc' })).toBe('/v1/xray/token/abc');
    expect(buildPath(routes.xrayRwa.path, { query: 'A B' })).toBe('/v1/xray/rwa/A%20B');
  });
  it('buildPath падает без параметра', () => {
    expect(() => buildPath(routes.incident.path)).toThrow(/:id/);
  });
  it('пути уникальны в паре с методом', () => {
    const keys = Object.values(routes).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
