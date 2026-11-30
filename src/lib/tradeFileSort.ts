// Sipariş listesi sıralaması — sunucu tarafında (sayfalama ile tutarlı olsun diye).
// Yalnız beyaz listedeki kolonlara izin verilir; durum enum sırasıyla sıralanır
// (talep → satış → teslimat → tamamlandı → iptal).

export type TradeFileSortKey = 'created_at' | 'file_no' | 'tonnage_mt' | 'file_date' | 'status';
export type SortDir = 'asc' | 'desc';
export interface TradeFileSort { key: TradeFileSortKey; dir: SortDir }

export const DEFAULT_TRADE_FILE_SORT: TradeFileSort = { key: 'created_at', dir: 'desc' };

const SORTABLE = new Set<TradeFileSortKey>(['created_at', 'file_no', 'tonnage_mt', 'file_date', 'status']);

/** Başlığa tıklanınca: aynı kolon → yön değişir; ikinci "artan"dan sonra varsayılana döner. */
export function nextSort(current: TradeFileSort, key: TradeFileSortKey): TradeFileSort {
  if (current.key !== key) return { key, dir: key === 'file_no' || key === 'status' ? 'asc' : 'desc' };
  const firstDir: SortDir = key === 'file_no' || key === 'status' ? 'asc' : 'desc';
  if (current.dir === firstDir) return { key, dir: firstDir === 'asc' ? 'desc' : 'asc' };
  return DEFAULT_TRADE_FILE_SORT;
}

/** Supabase .order() çağrıları: ana kolon + kararlı sıra için created_at, id. */
export function sortOrderClauses(sort?: TradeFileSort): { column: string; ascending: boolean; nullsFirst?: boolean }[] {
  const s = sort && SORTABLE.has(sort.key) ? sort : DEFAULT_TRADE_FILE_SORT;
  const main = { column: s.key, ascending: s.dir === 'asc', nullsFirst: false };
  if (s.key === 'created_at') return [main, { column: 'id', ascending: false }];
  return [main, { column: 'created_at', ascending: false }, { column: 'id', ascending: false }];
}
