import { describe, expect, it } from 'vitest';
import { normaliseAid, placementFromSignals } from './marketing-attribution.js';

describe('normaliseAid', () => {
  it('trims and upper-cases a well-formed AID', () => {
    expect(normaliseAid(' ma-1 ')).toBe('MA-1');
  });

  it('accepts dots, underscores and dashes after the first character', () => {
    expect(normaliseAid('opt_a.1-b')).toBe('OPT_A.1-B');
  });

  it('rejects values containing whitespace or other separators', () => {
    expect(normaliseAid('MA 1')).toBeNull();
    expect(normaliseAid('MA/1')).toBeNull();
    expect(normaliseAid('MA#1')).toBeNull();
  });

  it('rejects empty, leading-punctuation and over-long values', () => {
    expect(normaliseAid('')).toBeNull();
    expect(normaliseAid('   ')).toBeNull();
    expect(normaliseAid(null)).toBeNull();
    expect(normaliseAid(undefined)).toBeNull();
    expect(normaliseAid('-MA1')).toBeNull();
    expect(normaliseAid('a'.repeat(65))).toBeNull();
  });

  it('accepts a value at the 64 character limit', () => {
    expect(normaliseAid('a'.repeat(64))).toBe('A'.repeat(64));
  });
});

describe('placementFromSignals', () => {
  it('maps Meta utm sources to their surface', () => {
    expect(placementFromSignals('fb', null)).toBe('FACEBOOK');
    expect(placementFromSignals('ig', 'https://l.facebook.com/')).toBe('INSTAGRAM');
    expect(placementFromSignals('messenger', null)).toBe('MESSENGER');
    expect(placementFromSignals('an', null)).toBe('AUDIENCE_NETWORK');
  });

  it('falls back to the referrer when the advertiser left utm_source blank', () => {
    expect(placementFromSignals(null, 'https://m.facebook.com/')).toBe('FACEBOOK');
    expect(placementFromSignals('', 'https://instagram.com/')).toBe('INSTAGRAM');
  });

  it('never guesses: unknown utm sources and non-Meta referrers stay null', () => {
    expect(placementFromSignals('google', 'https://luwag.shop/')).toBeNull();
    expect(placementFromSignals(null, 'https://www.google.com/')).toBeNull();
    expect(placementFromSignals(null, null)).toBeNull();
  });
});
