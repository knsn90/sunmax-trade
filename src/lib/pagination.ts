/**
 * Sayfalama penceresi: çok sayfada tüm numaraları çizmek yerine
 * ilk, son ve geçerli sayfanın komşularını gösterir; aradaki boşluklar 'gap' olur.
 * Örn. (10, 20) → [1, 'gap', 9, 10, 11, 'gap', 20]
 */
export type PageItem = number | 'gap';

export function pageWindow(current: number, total: number, siblings = 1): PageItem[] {
  if (total <= 0) return [];
  const cur = Math.min(Math.max(1, current), total);
  // İlk + son + geçerli + 2×komşu + 2 boşluk sığıyorsa hepsini göster
  if (total <= siblings * 2 + 5) return Array.from({ length: total }, (_, i) => i + 1);

  const start = Math.max(2, cur - siblings);
  const end = Math.min(total - 1, cur + siblings);
  const items: PageItem[] = [1];
  // Tek sayfalık boşluk için "…" yerine numaranın kendisi gösterilir
  if (start === 3) items.push(2); else if (start > 3) items.push('gap');
  for (let p = start; p <= end; p++) items.push(p);
  if (end === total - 2) items.push(total - 1); else if (end < total - 2) items.push('gap');
  items.push(total);
  return items;
}
