/**
 * Stok takibi hesap kuralları (saf fonksiyonlar — UI ve servisten bağımsız, test edilebilir).
 *
 * Kurallar:
 *  - 1 unit = 8 balya; 1 vagon = 24 unit; ana birim ADMT (veritabanında TON).
 *  - "Beklemede" ve "Yüklendi" depodan düşer, "Planlandı" düşmez.
 *  - Toplam stok = depoda kalan + beklemede.
 *  - Sipariş kalanı = talep − yüklenen (beklemede kalanı düşürmez); |fark| < 1000 kg (1 t) ise 0.
 */

export const BALES_PER_UNIT = 8;
export const UNITS_PER_WAGON = 24;
/** Sipariş kalanı bu değerin (ton) altındaysa 0 kabul edilir — 1000 kg. */
export const ZERO_TOLERANCE_T = 1;

export type LoadStatus = 'planned' | 'pending' | 'loaded';

export const LOAD_STATUS_META: Record<LoadStatus, { label: string; dot: string; text: string }> = {
  planned: { label: 'Planlandı', dot: 'bg-gray-300',  text: 'text-gray-500' },
  pending: { label: 'Beklemede', dot: 'bg-amber-400', text: 'text-amber-700' },
  loaded:  { label: 'Yüklendi',  dot: 'bg-green-400', text: 'text-green-700' },
};

export interface Qty {
  units: number;
  bales: number;
  gross: number; // kg
  admt: number;  // ton
}

export const ZERO: Qty = { units: 0, bales: 0, gross: 0, admt: 0 };

export const add = (a: Qty, b: Qty): Qty => ({
  units: a.units + b.units, bales: a.bales + b.bales, gross: a.gross + b.gross, admt: a.admt + b.admt,
});
export const sub = (a: Qty, b: Qty): Qty => ({
  units: a.units - b.units, bales: a.bales - b.bales, gross: a.gross - b.gross, admt: a.admt - b.admt,
});

/** Balya boşsa unit × 8 */
export const balesOf = (units: number, bales: number | null | undefined): number =>
  bales != null ? bales : units * BALES_PER_UNIT;

export interface ReceiptLike {
  warehouse_id: string;
  units: number;
  bales: number | null;
  gross_weight_kg: number;
  admt: number;
}

export interface StockPlate {
  id: string;
  plate_no: string;
  warehouse_id: string | null;
  load_status: LoadStatus;
  loaded_date: string | null;
  units: number;
  bales: number | null;
  gross_weight_kg: number;
  admt: number;
  /** Plakanın bağlı olduğu dosya (parti olabilir) */
  file_id: string;
  file_no: string;
  /** Kök sipariş (parti ise ana dosya) */
  order_id: string;
}

const qtyOfReceipt = (r: ReceiptLike): Qty => ({
  units: Number(r.units) || 0,
  bales: balesOf(Number(r.units) || 0, r.bales),
  gross: Number(r.gross_weight_kg) || 0,
  admt: Number(r.admt) || 0,
});

export const qtyOfPlate = (p: Pick<StockPlate, 'units' | 'bales' | 'gross_weight_kg' | 'admt'>): Qty => ({
  units: Number(p.units) || 0,
  bales: balesOf(Number(p.units) || 0, p.bales),
  gross: Number(p.gross_weight_kg) || 0,
  admt: Number(p.admt) || 0,
});

const sumBy = <T,>(rows: T[], f: (r: T) => Qty): Qty => rows.reduce((acc, r) => add(acc, f(r)), ZERO);

export interface WarehouseSummary {
  incoming: Qty;
  loaded: Qty;
  pending: Qty;
  planned: Qty;
  /** Depoda kalan = gelen − yüklenen − beklemede */
  remaining: Qty;
  /** Toplam stok = depoda kalan + beklemede */
  total: Qty;
}

export function summarizeWarehouse(warehouseId: string, receipts: ReceiptLike[], plates: StockPlate[]): WarehouseSummary {
  const incoming = sumBy(receipts.filter(r => r.warehouse_id === warehouseId), qtyOfReceipt);
  const mine = plates.filter(p => p.warehouse_id === warehouseId);
  const loaded = sumBy(mine.filter(p => p.load_status === 'loaded'), qtyOfPlate);
  const pending = sumBy(mine.filter(p => p.load_status === 'pending'), qtyOfPlate);
  const planned = sumBy(mine.filter(p => p.load_status === 'planned'), qtyOfPlate);
  const remaining = sub(sub(incoming, loaded), pending);
  return { incoming, loaded, pending, planned, remaining, total: add(remaining, pending) };
}

/** Ortalama unit başına ADMT (ton). Veri yoksa 0. */
export const admtPerUnit = (q: Qty): number => (q.units > 0 ? q.admt / q.units : 0);

/** |x| < 1 t → 0 */
export const zeroIfSmall = (t: number): number => (Math.abs(t) < ZERO_TOLERANCE_T ? 0 : t);

export interface OrderLike {
  id: string;
  file_no: string;
  customer_name: string;
  tonnage_mt: number;
  warehouse_id: string | null;
  file_date?: string | null;
}

export interface OrderProgress {
  order: OrderLike;
  demand: { admt: number; units: number };
  loaded: Qty;
  pending: Qty;
  planned: Qty;
  /** Kalan = talep − yüklenen (|fark| < 1 t → 0) */
  remaining: { admt: number; units: number };
  /** Unit tahmini için kullanılan unit başına ADMT */
  admtPerUnit: number;
}

export function orderProgress(order: OrderLike, plates: StockPlate[], fallbackAdmtPerUnit: number): OrderProgress {
  const mine = plates.filter(p => p.order_id === order.id);
  const loaded = sumBy(mine.filter(p => p.load_status === 'loaded'), qtyOfPlate);
  const pending = sumBy(mine.filter(p => p.load_status === 'pending'), qtyOfPlate);
  const planned = sumBy(mine.filter(p => p.load_status === 'planned'), qtyOfPlate);
  const perUnit = admtPerUnit(add(loaded, pending)) || fallbackAdmtPerUnit;
  const demandAdmt = Number(order.tonnage_mt) || 0;
  const remainingAdmt = zeroIfSmall(demandAdmt - loaded.admt);
  const estUnits = (t: number) => (perUnit > 0 ? Math.round(t / perUnit) : 0);
  return {
    order,
    demand: { admt: demandAdmt, units: loaded.units + estUnits(remainingAdmt) },
    loaded, pending, planned,
    remaining: { admt: remainingAdmt, units: remainingAdmt === 0 ? 0 : Math.max(0, estUnits(remainingAdmt)) },
    admtPerUnit: perUnit,
  };
}

export interface Sufficiency {
  /** Bu sipariş dahil, sıradaki siparişlerin toplam kalanı (ton) */
  cumulativeNeed: number;
  /** Depodaki toplam stok (ton) */
  stock: number;
  /** Bu siparişin karşılanamayan kısmı (ton), 0 = yeterli */
  shortage: number;
}

/** Siparişler sırayla stoktan karşılanır; her siparişin eksik miktarını döner. */
export function allocate(progress: OrderProgress[], stockAdmt: number): Map<string, Sufficiency> {
  const out = new Map<string, Sufficiency>();
  let cum = 0;
  for (const p of progress) {
    const need = Math.max(0, p.remaining.admt);
    const before = cum;
    cum += need;
    const available = Math.max(0, stockAdmt - before);
    out.set(p.order.id, { cumulativeNeed: cum, stock: stockAdmt, shortage: zeroIfSmall(Math.max(0, need - available)) });
  }
  return out;
}

export interface WagonSlice {
  order_id: string;
  file_no: string;
  customer_name: string;
  units: number;
  admt: number; // ton (tahmini)
}

export interface Wagon {
  no: number;
  slices: WagonSlice[];
  units: number;
  shared: boolean;
}

/**
 * Kalan siparişleri sırayla 24 unit'lik vagonlara böler. Bir siparişin son vagonu doluysa
 * sonraki siparişle paylaşılır (ortak vagon). Planlanmış (vagon no'su olan) unit'ler düşülür.
 */
export function planWagons(progress: OrderProgress[]): Wagon[] {
  const wagons: Wagon[] = [];
  let cur: Wagon | null = null;
  for (const p of progress) {
    let left = Math.max(0, p.remaining.units - p.planned.units);
    while (left > 0) {
      if (!cur || cur.units >= UNITS_PER_WAGON) {
        cur = { no: wagons.length + 1, slices: [], units: 0, shared: false };
        wagons.push(cur);
      }
      const take = Math.min(left, UNITS_PER_WAGON - cur.units);
      cur.slices.push({
        order_id: p.order.id, file_no: p.order.file_no, customer_name: p.order.customer_name,
        units: take, admt: take * p.admtPerUnit,
      });
      cur.units += take;
      left -= take;
    }
  }
  for (const w of wagons) w.shared = w.slices.length > 1;
  return wagons;
}

/** Vagon/plaka no karşılaştırması için normalize (boşluk yok, büyük harf) */
export const normPlate = (s: string): string => s.replace(/\s+/g, '').toUpperCase();
