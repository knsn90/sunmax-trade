import { describe, it, expect } from 'vitest';
import { calcDemurrage, daysBetween, addDays, deadlineLevel, toleranceCheck } from './logistics';

describe('daysBetween / addDays', () => {
  it('gün farkını saat dilimi kayması olmadan hesaplar', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // yaz saati geçişi
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween(null, '2026-01-01')).toBeNull();
  });
  it('gün ekler', () => {
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
  });
});

describe('calcDemurrage', () => {
  it('başlangıç yoksa hesap yapmaz', () => {
    const r = calcDemurrage({ start: null, freeDays: 14, dailyRate: 50 });
    expect(r.started).toBe(false);
    expect(r.cost).toBe(0);
  });

  it('serbest süre içinde ücret çıkmaz, kalan gün doğru', () => {
    const r = calcDemurrage({ start: '2026-11-01', freeDays: 14, dailyRate: 50, today: '2026-11-10' });
    expect(r.usedDays).toBe(10);
    expect(r.remainingDays).toBe(4);
    expect(r.overDays).toBe(0);
    expect(r.freeUntil).toBe('2026-11-14');
    expect(r.open).toBe(true);
  });

  it('serbest süre aşılınca gün × ücret', () => {
    const r = calcDemurrage({ start: '2026-11-01', freeDays: 14, dailyRate: 75, today: '2026-11-20' });
    expect(r.usedDays).toBe(20);
    expect(r.overDays).toBe(6);
    expect(r.cost).toBe(450);
  });

  it('boş iade girilince sayaç durur', () => {
    const r = calcDemurrage({ start: '2026-11-01', end: '2026-11-16', freeDays: 14, dailyRate: 100, today: '2027-01-01' });
    expect(r.open).toBe(false);
    expect(r.usedDays).toBe(16);
    expect(r.overDays).toBe(2);
    expect(r.cost).toBe(200);
  });

  it('serbest gün 0 ise ilk günden ücretlenir', () => {
    const r = calcDemurrage({ start: '2026-11-01', end: '2026-11-03', freeDays: 0, dailyRate: 10 });
    expect(r.overDays).toBe(3);
    expect(r.cost).toBe(30);
  });

  it('iade, başlangıçtan önce girilirse negatif gün üretmez', () => {
    const r = calcDemurrage({ start: '2026-11-10', end: '2026-11-01', freeDays: 5, dailyRate: 10 });
    expect(r.usedDays).toBe(0);
    expect(r.cost).toBe(0);
  });
});

describe('deadlineLevel', () => {
  it('yaklaşan, geçmiş ve uzak tarihleri ayırır', () => {
    expect(deadlineLevel('2026-12-05', '2026-11-30')).toEqual({ level: 'soon', daysLeft: 5 });
    expect(deadlineLevel('2026-11-29', '2026-11-30')).toEqual({ level: 'passed', daysLeft: -1 });
    expect(deadlineLevel('2027-02-01', '2026-11-30')?.level).toBe('ok');
    expect(deadlineLevel(null, '2026-11-30')).toBeNull();
  });
});

describe('toleranceCheck', () => {
  it('eksik bilgi varsa null', () => {
    expect(toleranceCheck(100, 98, null)).toBeNull();
    expect(toleranceCheck(0, 98, 5)).toBeNull();
    expect(toleranceCheck(100, null, 5)).toBeNull();
  });
  it('sınırlar dahil tolerans içinde', () => {
    expect(toleranceCheck(100, 95, 5)).toMatchObject({ min: 95, max: 105, within: true, diffPct: -5 });
    expect(toleranceCheck(100, 105, 5)?.within).toBe(true);
    expect(toleranceCheck(24.5, 24.5 * 1.1, 10)?.within).toBe(true);
  });
  it('dışarıda kalan teslim', () => {
    expect(toleranceCheck(100, 94.9, 5)).toMatchObject({ within: false, diffPct: -5.1 });
    expect(toleranceCheck(100, 105.2, 5)?.within).toBe(false);
  });
  it('%0 tolerans: tam miktar beklenir', () => {
    expect(toleranceCheck(100, 100, 0)?.within).toBe(true);
    expect(toleranceCheck(100, 100.01, 0)?.within).toBe(false);
  });
});
