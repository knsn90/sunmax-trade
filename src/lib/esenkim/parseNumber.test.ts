import { describe, expect, it } from 'vitest';
import { parseNumber, parseAmount } from './parseNumber';

describe('parseNumber', () => {
  it.each([
    ['25175', 25175], ['25.175', 25175], ['25,175', 25175],
    ['25.175,50', 25175.5], ['25,175.50', 25175.5],
    ['20220.20', 20220.2], ['20.220,20', 20220.2], ['8580', 8580],
    ['25,5', 25.5], ['25.5', 25.5], ['1.250.000', 1250000], ['1,250,000', 1250000],
    [' 50 350 ', 50350], ['', null], ['abc', null],
  ])('%s → %s', (input, out) => expect(parseNumber(input)).toBe(out));

  it('ton girişi (decimals3)', () => {
    expect(parseNumber('50.350', { decimals3: true })).toBe(50.35);
    expect(parseNumber('50,350', { decimals3: true })).toBe(50.35);
  });

  it('parseAmount negatif/boş → 0', () => {
    expect(parseAmount('-5')).toBe(0);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('20.220,20')).toBe(20220.2);
  });
});
