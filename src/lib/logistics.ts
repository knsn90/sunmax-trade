/**
 * Sipariş dosyası lojistik hesapları — demuraj (serbest süre) ve akreditif tarih uyarıları.
 * Tarihler "YYYY-MM-DD" (yalnız gün) olarak işlenir; saat dilimi kayması olmaz.
 */

/** "YYYY-MM-DD" → gün sayısı (UTC gece yarısı). Geçersizse null. */
function dayNumber(date: string | null | undefined): number | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000);
}

/** Bugünün tarihi "YYYY-MM-DD" (yerel saat). */
export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** b − a gün farkı; tarihlerden biri yoksa null. */
export function daysBetween(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = dayNumber(a);
  const y = dayNumber(b);
  return x == null || y == null ? null : y - x;
}

/** Tarihe gün ekler → "YYYY-MM-DD". */
export function addDays(date: string, days: number): string | null {
  const n = dayNumber(date);
  if (n == null) return null;
  return new Date((n + days) * 86_400_000).toISOString().slice(0, 10);
}

export interface DemurrageResult {
  /** Sayaç başlangıcı (boşaltma ya da varış) yok → hesap yapılamaz */
  started: boolean;
  /** Boş iade girilmedi, sayaç bugüne kadar işliyor */
  open: boolean;
  /** Limanda / müşteride geçen gün (başlangıç ve bitiş günü dahil) */
  usedDays: number;
  /** Serbest sürenin son günü */
  freeUntil: string | null;
  /** Serbest süreden kalan gün (aşıldıysa 0) */
  remainingDays: number;
  /** Serbest süreyi aşan gün */
  overDays: number;
  /** overDays × günlük ücret */
  cost: number;
}

/**
 * Demuraj: başlangıç gününden (boşaltma) bitişe (boş iade, yoksa bugün) kadar geçen günler,
 * ilk gün dahil sayılır. Serbest günü aşan her gün × günlük ücret.
 */
export function calcDemurrage(input: {
  start: string | null | undefined;
  end?: string | null;
  freeDays: number | null | undefined;
  dailyRate?: number | null;
  today?: string;
}): DemurrageResult {
  const free = Math.max(0, input.freeDays ?? 0);
  const rate = Math.max(0, input.dailyRate ?? 0);
  const empty: DemurrageResult = { started: false, open: !input.end, usedDays: 0, freeUntil: null, remainingDays: free, overDays: 0, cost: 0 };
  if (!input.start || dayNumber(input.start) == null) return empty;

  const end = input.end || input.today || todayIso();
  const diff = daysBetween(input.start, end);
  if (diff == null) return empty;

  const usedDays = Math.max(0, diff + 1);
  const overDays = Math.max(0, usedDays - free);
  return {
    started: true,
    open: !input.end,
    usedDays,
    freeUntil: free > 0 ? addDays(input.start, free - 1) : input.start,
    remainingDays: Math.max(0, free - usedDays),
    overDays,
    cost: Math.round(overDays * rate * 100) / 100,
  };
}

export type DeadlineLevel = 'ok' | 'soon' | 'passed';

/** Akreditif son tarihleri: geçtiyse 'passed', `soonDays` içinde ise 'soon'. */
export function deadlineLevel(date: string | null | undefined, today: string = todayIso(), soonDays = 14): { level: DeadlineLevel; daysLeft: number } | null {
  const left = daysBetween(today, date);
  if (left == null) return null;
  return { level: left < 0 ? 'passed' : left <= soonDays ? 'soon' : 'ok', daysLeft: left };
}

/**
 * Teslim miktarı sözleşme toleransı içinde mi? (sipariş ± %tolerans)
 * Tolerans, sipariş ya da teslim miktarı girilmemişse null döner (uyarı gösterilmez).
 */
export function toleranceCheck(
  ordered: number | null | undefined,
  delivered: number | null | undefined,
  tolerancePct: number | null | undefined,
): { min: number; max: number; within: boolean; diffPct: number } | null {
  if (tolerancePct == null || !ordered || ordered <= 0 || !delivered || delivered <= 0) return null;
  const min = Math.round(ordered * (1 - tolerancePct / 100) * 1000) / 1000;
  const max = Math.round(ordered * (1 + tolerancePct / 100) * 1000) / 1000;
  const diffPct = Math.round(((delivered - ordered) / ordered) * 10000) / 100;
  // 0.0005: üç ondalığa yuvarlamadan doğan kayan nokta farkını yut
  return { min, max, within: delivered >= min - 0.0005 && delivered <= max + 0.0005, diffPct };
}
