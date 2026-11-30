import { describe, it, expect } from 'vitest';
import { pageWindow } from './pagination';

describe('pageWindow', () => {
  it('az sayfada hepsini gösterir', () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(pageWindow(1, 0)).toEqual([]);
  });

  it('ortada iki boşluk', () => {
    expect(pageWindow(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20]);
  });

  it('başta ve sonda tek boşluk', () => {
    expect(pageWindow(1, 20)).toEqual([1, 2, 'gap', 20]);
    expect(pageWindow(20, 20)).toEqual([1, 'gap', 19, 20]);
  });

  it('tek sayfalık boşluk yerine numara', () => {
    expect(pageWindow(4, 20)).toEqual([1, 2, 3, 4, 5, 'gap', 20]);
    expect(pageWindow(17, 20)).toEqual([1, 'gap', 16, 17, 18, 19, 20]);
  });

  it('aralık dışı sayfayı sınırlar', () => {
    expect(pageWindow(99, 20)).toEqual([1, 'gap', 19, 20]);
  });

  it('uzunluk sabit kalır (en fazla 7 öğe)', () => {
    for (let c = 1; c <= 50; c++) expect(pageWindow(c, 50).length).toBeLessThanOrEqual(7);
  });
});
