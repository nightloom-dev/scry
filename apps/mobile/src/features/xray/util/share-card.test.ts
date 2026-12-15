import type { Fact } from '@scry/shared';
import { describe, expect, it } from 'vitest';

import { en } from '../../../lib/i18n/en';
import { factTone, formatCheckedAt, receiptPath } from './share-card';

describe('formatCheckedAt', () => {
  it('formats as a UTC stamp', () => {
    expect(formatCheckedAt('2026-12-12T14:02:09Z')).toBe('12 Dec 2026 · 14:02 UTC');
    expect(formatCheckedAt('2026-01-05T04:07:00+03:00')).toBe('5 Jan 2026 · 01:07 UTC');
  });
  it('returns a non-date as is', () => {
    expect(formatCheckedAt('yesterday')).toBe('yesterday');
  });
});

describe('factTone', () => {
  it('maps severity to tone', () => {
    const s: Fact['severity'][] = ['critical', 'warn', 'info', 'positive'];
    expect(s.map(factTone)).toEqual(['danger', 'caution', 'ink', 'clean']);
  });
});

describe('share image keys', () => {
  it('exist in en', () => {
    expect(en['xray.share.receipt_label']).toBeTruthy();
    expect(en['xray.share.computed_by']).toBe('Verdict computed by SCRY');
  });
});

describe('receiptPath', () => {
  it('turns a full URL into /r/<id>', () => {
    expect(receiptPath('https://scry.example.com/r/9f3a1c7e')).toBe('/r/9f3a1c7e');
    expect(receiptPath('/r/9f3a1c7e')).toBe('/r/9f3a1c7e');
  });
});
