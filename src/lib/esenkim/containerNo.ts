/**
 * ISO 6346 konteyner numarası yardımcıları (Esenkim konteyner ihracatı).
 * Biçim: 3 harf sahip kodu + kategori harfi (U/J/Z) + 6 rakam seri + 1 kontrol hanesi.
 * Örn. TEMU880566-6, CLHU 900800 4, CLHU9008004 → hepsi "TEMU8805666" biçimine normalize edilir.
 */

const LETTER_VALUES: Record<string, number> = (() => {
  // A=10, 11'in katları atlanır (11, 22, 33)
  const map: Record<string, number> = {};
  let v = 10;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++;
    map[ch] = v++;
  }
  return map;
})();

/** Boşluk, tire, nokta vb. ayırıcıları atıp büyük harfe çevirir. */
export function normalizeContainerNo(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** İlk 10 karakter için kontrol hanesini hesaplar (geçersiz biçimde null). */
export function containerCheckDigit(first10: string): number | null {
  const s = normalizeContainerNo(first10).slice(0, 10);
  if (!/^[A-Z]{3}[UJZ]\d{6}$/.test(s)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    const val = i < 4 ? LETTER_VALUES[ch] : Number(ch);
    sum += val * 2 ** i;
  }
  return (sum % 11) % 10;
}

export type ContainerNoCheck =
  | { status: 'empty' }
  | { status: 'format'; normalized: string }               // biçim ISO 6346'ya uymuyor
  | { status: 'invalid'; normalized: string; expected: number } // kontrol hanesi tutmuyor
  | { status: 'valid'; normalized: string };

export function checkContainerNo(raw: string): ContainerNoCheck {
  const n = normalizeContainerNo(raw);
  if (!n) return { status: 'empty' };
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(n)) return { status: 'format', normalized: n };
  const expected = containerCheckDigit(n)!;
  return expected === Number(n[10]) ? { status: 'valid', normalized: n } : { status: 'invalid', normalized: n, expected };
}

/** Belge gösterimi: TEMU8805666 → "TEMU880566-6" (biçim dışıysa olduğu gibi). */
export function formatContainerNo(raw: string): string {
  const n = normalizeContainerNo(raw);
  return /^[A-Z]{4}\d{7}$/.test(n) ? `${n.slice(0, 10)}-${n[10]}` : (raw ?? '').trim().toUpperCase();
}

/** Konteyner tiplerinden ekipman özeti: ["40' HC","40' HC"] → "2 x 40' HC" */
export function summarizeEquipment(types: (string | null | undefined)[]): string {
  const counts = new Map<string, number>();
  for (const t of types) {
    const k = (t ?? '').trim();
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].map(([t, c]) => `${c} x ${t}`).join(' + ');
}
