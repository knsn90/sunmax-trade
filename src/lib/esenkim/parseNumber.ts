/**
 * Esenkim formları için tek sayı okuyucu — TR ("25.175,50") ve EN ("25,175.50") yazımlarını birlikte anlar.
 *
 *  - İki ayraç birlikte varsa sondaki ondalıktır:      "25.175,5" → 25175.5 · "25,175.5" → 25175.5
 *  - Aynı ayraç birden çok kez geçiyorsa binliktir:     "1.250.000" → 1250000 · "1,250,000" → 1250000
 *  - Tek ayraç + ardından tam 3 rakam → binlik:        "25.175" → 25175 · "25,175" → 25175
 *  - Tek ayraç + 1–2 (veya 4+) rakam → ondalık:        "25,5" → 25.5 · "20220.20" → 20220.2
 *
 * `decimals3` = true ise tek ayraç + 3 rakam ondalık sayılır (ör. ton girişi "50.350" → 50.35).
 */
export function parseNumber(raw: string | number | null | undefined, opts: { decimals3?: boolean } = {}): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let t = raw.trim().replace(/[\s\u00a0']/g, '').replace(/[^\d.,-]/g, '');
  if (!t || t === '-') return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    t = t.split(thou).join('').replace(dec, '.');
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = t.split(sep);
    if (parts.length > 2) t = parts.join('');
    else if (parts[1].length === 3 && !opts.decimals3) t = parts.join('');
    else t = parts.join('.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Pozitif tutar; boş/geçersiz/negatif → 0 */
export const parseAmount = (v: string): number => {
  const n = parseNumber(v);
  return n != null && n > 0 ? n : 0;
};
