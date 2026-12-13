import { describe, expect, it } from 'vitest';
import { cleanText, cleanUrl, NEWS_SOURCE_MAX, NEWS_TITLE_MAX, parseHeadline } from './extras.js';

describe('news and insight text is cleaned where it enters (third-party content, hashed into the verdict, shown on a public page)', () => {
  const doc = (o: Record<string, unknown>) => ({ data: [{ title: 'T', url: 'https://x.y/a', source_name: 'S', posted_at: '2026-12-12T10:00:00Z', ...o }] });
  it('a title with HTML, U+202E, NUL and BEL loses the control and bidi characters and the angle brackets', () => {
    const h = parseHeadline(doc({ title: '<b>Pump‮</b>\u0000 now\u0007!⁦x‏' }))!;
    expect(h.title).toBe('bPump/b now!x');
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001F‪-‮⁦-⁩‎‏<>]/.test(h.title)).toBe(false);
  });
  it('title and source are capped by code points (not UTF-16 units)', () => {
    const h = parseHeadline(doc({ title: '😀'.repeat(NEWS_TITLE_MAX + 50), source_name: 's'.repeat(5000) }))!;
    expect(Array.from(h.title)).toHaveLength(NEWS_TITLE_MAX);
    expect(h.source).toHaveLength(NEWS_SOURCE_MAX);
    expect(cleanText('\u0000‮', 10)).toBeNull();
  });
  it('zero-width characters, U+061C and lone surrogates are removed from text', () => {
    expect(cleanText('a\u200Bb\u200Cc\u200Dd\u2060e\uFEFFf\u061Cg', 50)).toBe('abcdefg');
    expect(cleanText('x\uD800y\uDC00z😀', 50)).toBe('xyz😀'); // lone high and lone low surrogate go, the real pair stays
    expect(cleanText('\u200B\uFEFF', 10)).toBeNull();
  });
  it('a URL with userinfo, with bidi or zero-width characters, or with a non-ASCII host is dropped; punycode passes', () => {
    for (const bad of ['https://coingecko.com@evil.example/', 'https://user:pw@x.y/a', 'https://x.y/a\u200Bb', 'https://x.y/a\u202Eb', 'https://x.y/\uFEFF', 'https://x.y/a\u061Cb', 'https://\u0441oingecko.com/', 'https://exämple.com/', 'https:\u0430b.com/', 'https:x.y/', 'https:/x.y/']) expect(cleanUrl(bad)).toBeNull();
    expect(cleanUrl('https://xn--exmple-cua.com/a')).toBe('https://xn--exmple-cua.com/a');
  });
  it('only a plain https URL stays; otherwise the link goes and the fact stays', () => {
    expect(parseHeadline(doc({ url: 'https://x.y/\u0000"><script>' }))).toMatchObject({ title: 'T', url: null });
    for (const bad of ['http://x.y/', 'javascript:alert(1)', 'https://x.y/a b', 'https://x.y/"q"', 'https://x.y/<', 'https://', 'not a url', 'https://x.y/\\u202E']) expect(cleanUrl(bad)).toBeNull();
    expect(cleanUrl('https://x.y/a?b=1#c')).toBe('https://x.y/a?b=1#c');
  });
});
