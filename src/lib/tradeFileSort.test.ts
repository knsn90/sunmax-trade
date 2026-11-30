import { describe, it, expect } from 'vitest';
import { nextSort, sortOrderClauses, DEFAULT_TRADE_FILE_SORT } from './tradeFileSort';

describe('nextSort', () => {
  it('yeni sayısal/tarih kolonu önce azalan', () => {
    expect(nextSort(DEFAULT_TRADE_FILE_SORT, 'tonnage_mt')).toEqual({ key: 'tonnage_mt', dir: 'desc' });
    expect(nextSort(DEFAULT_TRADE_FILE_SORT, 'file_date')).toEqual({ key: 'file_date', dir: 'desc' });
  });
  it('metin/durum kolonu önce artan', () => {
    expect(nextSort(DEFAULT_TRADE_FILE_SORT, 'file_no')).toEqual({ key: 'file_no', dir: 'asc' });
    expect(nextSort(DEFAULT_TRADE_FILE_SORT, 'status')).toEqual({ key: 'status', dir: 'asc' });
  });
  it('aynı kolon: yön değişir, üçüncü tıkta varsayılana döner', () => {
    const a = nextSort(DEFAULT_TRADE_FILE_SORT, 'tonnage_mt');
    const b = nextSort(a, 'tonnage_mt');
    expect(b).toEqual({ key: 'tonnage_mt', dir: 'asc' });
    expect(nextSort(b, 'tonnage_mt')).toEqual(DEFAULT_TRADE_FILE_SORT);
  });
});

describe('sortOrderClauses', () => {
  it('varsayılan: created_at azalan + id', () => {
    expect(sortOrderClauses().map(c => c.column)).toEqual(['created_at', 'id']);
    expect(sortOrderClauses()[0].ascending).toBe(false);
  });
  it('kolon sıralamasına kararlı ikincil sıra eklenir, boşlar sonda', () => {
    const c = sortOrderClauses({ key: 'file_date', dir: 'asc' });
    expect(c.map(x => x.column)).toEqual(['file_date', 'created_at', 'id']);
    expect(c[0]).toMatchObject({ ascending: true, nullsFirst: false });
  });
  it('beyaz listede olmayan kolon varsayılana düşer', () => {
    // @ts-expect-error — dışarıdan gelen geçersiz anahtar
    expect(sortOrderClauses({ key: 'cancel_reason', dir: 'asc' })[0].column).toBe('created_at');
  });
});
