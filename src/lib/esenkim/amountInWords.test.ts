import { describe, it, expect } from 'vitest';
import { amountInWords, integerToWords } from './amountInWords';

describe('amountInWords', () => {
  it('Algharib faturası', () => {
    expect(amountInWords(28800.2, 'EUR')).toBe('Twenty-eight thousand eight hundred Euro and twenty Cents');
  });
  it('kuruşsuz / USD', () => {
    expect(amountInWords(1000, 'USD')).toBe('One thousand US Dollars');
  });
  it('büyük sayılar ve tireler', () => {
    expect(integerToWords(1_234_567)).toBe('one million two hundred thirty-four thousand five hundred sixty-seven');
    expect(integerToWords(0)).toBe('zero');
  });
  it('yuvarlama', () => {
    expect(amountInWords(20220.199999, 'EUR')).toBe('Twenty thousand two hundred twenty Euro and twenty Cents');
  });
});
