import { describe, it, expect } from 'vitest';
import {
  summarizeWarehouse, orderProgress, planWagons, allocate, zeroIfSmall, balesOf, buildProductView, productsInWarehouse,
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
