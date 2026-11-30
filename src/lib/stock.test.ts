import { describe, it, expect } from 'vitest';
import {
  summarizeWarehouse, orderProgress, planWagons, allocate, zeroIfSmall, balesOf, buildProductView, productsInWarehouse, capacityText, capacityOf, fitUnitsToStock, ZERO, wagonCapacityAt, sortBySequence, moveInSequence,
  type StockPlate, type ReceiptLike, type OrderLike,
} from './stock';

const W = 'w1';
const receipts: ReceiptLike[] = [
  { warehouse_id: W, product_id: 'P', units: 124, bales: 992, gross_weight_kg: 248025, admt: 246.521 },
  { warehouse_id: W, product_id: 'P', units: 368, bales: 2944, gross_weight_kg: 736346, admt: 733.010 },
  { warehouse_id: W, product_id: 'P', units: 251, bales: null, gross_weight_kg: 502329, admt: 500.000 },
  { warehouse_id: W, product_id: 'P', units: 250, bales: 2000, gross_weight_kg: 500825, admt: 495.589 },
];

let n = 0;
const plate = (order_id: string, units: number, admt: number, load_status: StockPlate['load_status'] = 'loaded'): StockPlate => ({
  id: `p${++n}`, plate_no: `V${n}`, warehouse_id: W, load_status, loaded_date: null,
  units, bales: null, gross_weight_kg: 0, admt, file_id: order_id, file_no: order_id, order_id, product_id: 'P',
});

describe('stock rules', () => {
  it('balya boşsa unit × 8', () => {
    expect(balesOf(24, null)).toBe(192);
    expect(balesOf(24, 190)).toBe(190);
  });

  it('1000 kg altı fark 0 sayılır', () => {
    expect(zeroIfSmall(0.098)).toBe(0);
    expect(zeroIfSmall(-0.5)).toBe(0);
    expect(zeroIfSmall(1.2)).toBe(1.2);
  });

  it('depo özeti: planlandı düşmez, beklemede düşer, toplam = kalan + beklemede', () => {
    const plates = [plate('a', 24, 47.8), plate('a', 12, 23.9, 'pending'), plate('a', 24, 47.8, 'planned')];
    const s = summarizeWarehouse(W, receipts, plates);
    expect(s.incoming.units).toBe(993);
    expect(s.incoming.bales).toBe(992 + 2944 + 2008 + 2000);
    expect(s.incoming.admt).toBeCloseTo(1975.12, 3);
    expect(s.remaining.units).toBe(993 - 24 - 12);
    expect(s.total.units).toBe(993 - 24);
  });

  it('sipariş kalanı = talep − yüklenen; beklemede kalanı düşürmez', () => {
    const o: OrderLike = { id: 'b', file_no: 'B', customer_name: 'X', tonnage_mt: 480, warehouse_id: W, product_id: 'P' };
    const p = orderProgress(o, [plate('b', 7, 14.03655), plate('b', 12, 23.9, 'pending')], 1.989);
    expect(p.remaining.admt).toBeCloseTo(465.963, 3);
    expect(p.pending.units).toBe(12);
  });

  it('vagon planı 24\'lük bölünür ve ortak vagonu işaretler', () => {
    const mk = (id: string, t: number): OrderLike => ({ id, file_no: id, customer_name: id, tonnage_mt: t, warehouse_id: W, product_id: 'P' });
    const prog = [orderProgress(mk('x', 89 * 2), [], 2), orderProgress(mk('y', 31 * 2), [], 2)];
    const wagons = planWagons(prog);
    expect(wagons.map(w => w.units)).toEqual([24, 24, 24, 24, 24]);
    expect(wagons[3].shared).toBe(true);
    expect(wagons[3].slices.map(s => s.units)).toEqual([17, 7]);
  });

  it('vagon kapasitesi: ilk 4 vagon 24, sonrası 20', () => {
    const mk = (id: string, t: number): OrderLike => ({ id, file_no: id, customer_name: id, tonnage_mt: t, warehouse_id: W, product_id: 'P' });
    const prog = [orderProgress(mk('x', 100 * 2), [], 2), orderProgress(mk('y', 50 * 2), [], 2)];
    const wagons = planWagons(prog, { groups: [{ count: 4, units: 24 }], units: 20 });
    // 150 unit = 4 × 24 (96) + 20 + 20 + 14
    expect(wagons.map(w => w.capacity)).toEqual([24, 24, 24, 24, 20, 20, 20]);
    expect(wagons.map(w => w.units)).toEqual([24, 24, 24, 24, 20, 20, 14]);
    // x'in 100 unit'i: 96 + 4 → 5. vagon ortak (4 + 16)
    expect(wagons[4].shared).toBe(true);
    expect(wagons[4].slices.map(s => s.units)).toEqual([4, 16]);
    expect(capacityText({ groups: [{ count: 4, units: 24 }], units: 20 })).toBe('4 vagon × 24, sonrası 20 unit');
    // Birden fazla grup: 2 × 24, 3 × 22, sonrası 20
    const multi = { groups: [{ count: 2, units: 24 }, { count: 3, units: 22 }], units: 20 };
    expect([1, 2, 3, 5, 6, 9].map(n => wagonCapacityAt(multi, n))).toEqual([24, 24, 22, 22, 20, 20]);
    // Veritabanından gelen bozuk / boş gruplar yok sayılır
    expect(capacityOf({ wagon_units: 20, wagon_groups: [{ count: 0, units: 24 }, { count: '4', units: 24 }] })).toEqual({ units: 20, groups: [{ count: 4, units: 24 }] });
    expect(capacityText(capacityOf(null))).toBe('24 unit');
  });

  it('kalan unit depodaki gerçek stoktan: talep stokla eşleşince toplam = stok unit', () => {
    const mk = (id: string, t: number): OrderLike => ({ id, file_no: id, customer_name: id, tonnage_mt: t, warehouse_id: W, product_id: 'P' });
    // Gerçek durum: kalan 499.815 + 465.963 + 175.259 t ≈ stok 1.140,935 t / 574 unit
    const prog = [orderProgress(mk('g', 499.815), [], 1.989), orderProgress(mk('a', 465.963), [], 2.005), orderProgress(mk('p', 175.259), [], 1.991)];
    expect(prog.reduce((t, p) => t + p.remaining.units, 0)).toBe(571); // eski tahmin
    const fit = fitUnitsToStock(prog, { ...ZERO, units: 574, admt: 1140.935 });
    expect(fit.reduce((t, p) => t + p.remaining.units, 0)).toBe(574);
    expect(fit.map(p => p.remaining.units)).toEqual([252, 234, 88]);
    // Talep stoktan azsa stok tamamen dağıtılmaz, kalan depoda kalır
    const less = fitUnitsToStock([orderProgress(mk('x', 100), [], 2)], { ...ZERO, units: 574, admt: 1140.935 });
    expect(less[0].remaining.units).toBe(50);
  });

  it('farklı ürünlerin stoğu karışmaz', () => {
    const rec: ReceiptLike[] = [...receipts, { warehouse_id: W, product_id: 'K', units: 100, bales: null, gross_weight_kg: 0, admt: 200 }];
    const orders: OrderLike[] = [
      { id: 'u', file_no: 'U', customer_name: 'U', tonnage_mt: 100, warehouse_id: W, product_id: 'P' },
      { id: 'k', file_no: 'K', customer_name: 'K', tonnage_mt: 300, warehouse_id: W, product_id: 'K' },
    ];
    const vP = buildProductView(W, 'P', rec, [], orders);
    const vK = buildProductView(W, 'K', rec, [], orders);
    expect(vP.summary.incoming.units).toBe(993);
    expect(vK.summary.incoming.units).toBe(100);
    expect(vP.progress.map(p => p.order.id)).toEqual(['u']);
    expect(vK.alloc.get('k')!.shortage).toBe(100);
    expect(vK.perUnit).toBe(2);
    expect(productsInWarehouse(W, rec, [], orders).sort()).toEqual(['K', 'P']);
  });

  it('stok yeterliliği sırayla dağıtılır', () => {
    const mk = (id: string, t: number): OrderLike => ({ id, file_no: id, customer_name: id, tonnage_mt: t, warehouse_id: W, product_id: 'P' });
    const prog = [orderProgress(mk('x', 100), [], 2), orderProgress(mk('y', 100), [], 2)];
    const a = allocate(prog, 150);
    expect(a.get('x')!.shortage).toBe(0);
    expect(a.get('y')!.shortage).toBe(50);
  });
});

describe('stok dağıtım sırası', () => {
  const o = (id: string, file_date: string) => ({ id, file_no: id.toUpperCase(), file_date, customer_name: id, tonnage_mt: 100, warehouse_id: W, product_id: 'P' });
  const orders = [o('c', '2026-03-01'), o('a', '2026-01-01'), o('b', '2026-02-01')];

  it('sıra yoksa dosya tarihine göre, varsa önce elle belirlenen sıra', () => {
    expect(sortBySequence(orders).map(x => x.id)).toEqual(['a', 'b', 'c']);
    expect(sortBySequence(orders, ['c']).map(x => x.id)).toEqual(['c', 'a', 'b']);
  });

  it('taşıma görünen listeyi baştan yazar, diğer ürünlerin sırasını korur', () => {
    expect(moveInSequence(['a', 'b', 'c'], 'c', -1, ['x'])).toEqual(['a', 'c', 'b', 'x']);
    expect(moveInSequence(['a', 'b', 'c'], 'a', -1, ['x'])).toEqual(['x']); // en üstte: değişmez
  });

  it('stok sıradaki siparişe önce verilir', () => {
    const rec: ReceiptLike[] = [{ warehouse_id: W, product_id: 'P', units: 50, bales: null, gross_weight_kg: 0, admt: 100 }];
    const v = buildProductView(W, 'P', rec, [], orders, undefined, ['c']);
    expect(v.progress.map(p => p.order.id)).toEqual(['c', 'a', 'b']);
    expect(v.alloc.get('c')!.shortage).toBe(0);
    expect(v.alloc.get('a')!.shortage).toBe(100);
  });
});
