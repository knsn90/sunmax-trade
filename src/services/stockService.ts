/**
 * Stok takibi — depolar, stok girişleri ve stok hesabına giren yüklemeler.
 * Yükleme satırları mevcut transport_plates tablosundan okunur (yeni yükleme tablosu yok).
 * Kurallar: src/lib/stock.ts
 */
import { supabase } from './supabase';
import type { LoadStatus, StockPlate, OrderLike } from '@/lib/stock';

export interface Warehouse {
  id: string;
  name: string;
  notes: string;
  is_active: boolean;
  /** Vagon planı: önce sıralı gruplar (ör. 4 × 24), sonraki tüm vagonlar `wagon_units` */
  wagon_units: number;
  wagon_groups: { count: number; units: number }[];
  /** Stok dağıtım sırası (sipariş id listesi); listede olmayanlar dosya tarihine göre sonra gelir */
  order_sequence: string[];
}

export interface StockReceipt {
  id: string;
  warehouse_id: string;
  product_id: string;
  part_name: string;
  receipt_date: string | null;
  units: number;
  bales: number | null;
  gross_weight_kg: number;
  admt: number; // ton
  notes: string;
  product?: { id: string; name: string } | null;
}

export type StockReceiptInput = Omit<StockReceipt, 'id' | 'product'>;

export interface StockOrder extends OrderLike {
  status: string;
  product_name: string;
}

export interface StockData {
  warehouses: Warehouse[];
  receipts: StockReceipt[];
  orders: StockOrder[];
  plates: StockPlate[];
}

const ok = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as T;
};

type PlateRow = {
  id: string; plate_no: string; replacement_plate: string | null; plate_status: string;
  warehouse_id: string | null; load_status: LoadStatus; loaded_date: string | null;
  reels: number; bales: number | null; gross_weight_kg: number; admt: number;
  plan: { trade_file_id: string; file: { id: string; file_no: string; parent_file_id: string | null; product_id: string; deleted_at: string | null } | null } | null;
};

export const stockService = {
  async listWarehouses(): Promise<Warehouse[]> {
    return ok(await supabase.from('warehouses').select('id, name, notes, is_active, wagon_units, wagon_groups, order_sequence').order('name'));
  },

  async createWarehouse(name: string): Promise<Warehouse> {
    const r = await supabase.from('warehouses').insert({ name: name.trim() }).select('id, name, notes, is_active, wagon_units, wagon_groups, order_sequence').single();
    if (r.error) throw new Error(r.error.message);
    return r.data as Warehouse;
  },

  /** Depoyu kapatır / yeniden açar. Kayıtlar silinmez; kapalı depo seçimde ayrı listelenir. */
  async setWarehouseActive(id: string, isActive: boolean): Promise<void> {
    const { error } = await supabase.from('warehouses').update({ is_active: isActive }).eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** Depo stok dağıtım sırası (elle): sipariş id listesi */
  async setWarehouseSequence(id: string, sequence: string[]): Promise<void> {
    const { error } = await supabase.from('warehouses').update({ order_sequence: sequence }).eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** Depo vagon kapasitesi (vagon planı) */
  async setWarehouseCapacity(id: string, cap: { wagon_units: number; wagon_groups: { count: number; units: number }[] }): Promise<void> {
    const { error } = await supabase.from('warehouses').update(cap).eq('id', id);
    if (error) throw new Error(error.message);
  },

  async getStockData(): Promise<StockData> {
    const [warehouses, receipts, orders, plates] = await Promise.all([
      supabase.from('warehouses').select('id, name, notes, is_active, wagon_units, wagon_groups, order_sequence').order('name'),
      supabase.from('stock_receipts')
        .select('id, warehouse_id, product_id, part_name, receipt_date, units, bales, gross_weight_kg, admt, notes, product:products!product_id(id, name)')
        .order('receipt_date', { ascending: true, nullsFirst: true })
        .order('part_name'),
      supabase.from('trade_files')
        .select('id, file_no, file_date, status, tonnage_mt, warehouse_id, product_id, customer:customers!customer_id(name), product:products!product_id(name)')
        .not('warehouse_id', 'is', null)
        .is('parent_file_id', null)
        .is('deleted_at', null)
        .neq('status', 'cancelled')
        .order('file_date', { ascending: true })
        .order('file_no', { ascending: true }),
      supabase.from('transport_plates')
        .select('id, plate_no, replacement_plate, plate_status, warehouse_id, load_status, loaded_date, reels, bales, gross_weight_kg, admt, plan:transport_plans!transport_plan_id(trade_file_id, file:trade_files!trade_file_id(id, file_no, parent_file_id, product_id, deleted_at))')
        .not('warehouse_id', 'is', null)
        .neq('plate_status', 'cancelled'),
    ]);

    type OrderRow = { id: string; file_no: string; file_date: string; status: string; tonnage_mt: number; warehouse_id: string; product_id: string; customer: { name: string } | null; product: { name: string } | null };

    const orderRows = ok(orders) as unknown as OrderRow[];
    const orderProduct = new Map(orderRows.map(o => [o.id, o.product_id]));

    return {
      warehouses: ok(warehouses) as Warehouse[],
      receipts: (ok(receipts) as unknown as StockReceipt[]).map(r => ({ ...r, admt: Number(r.admt), gross_weight_kg: Number(r.gross_weight_kg) })),
      orders: orderRows.map(o => ({
        id: o.id, file_no: o.file_no, file_date: o.file_date, status: o.status,
        tonnage_mt: Number(o.tonnage_mt) || 0, warehouse_id: o.warehouse_id, product_id: o.product_id,
        customer_name: o.customer?.name ?? '—', product_name: o.product?.name ?? '',
      })),
      plates: (ok(plates) as unknown as PlateRow[])
        .filter(p => p.plan?.file && !p.plan.file.deleted_at)
        .map(p => ({
          id: p.id,
          plate_no: p.plate_status === 'changed' && p.replacement_plate ? p.replacement_plate : p.plate_no,
          warehouse_id: p.warehouse_id,
          load_status: p.load_status ?? 'loaded',
          loaded_date: p.loaded_date,
          units: Number(p.reels) || 0,
          bales: p.bales,
          gross_weight_kg: Number(p.gross_weight_kg) || 0,
          admt: Number(p.admt) || 0,
          file_id: p.plan!.file!.id,
          file_no: p.plan!.file!.file_no,
          order_id: p.plan!.file!.parent_file_id ?? p.plan!.file!.id,
          // Ürün kök siparişten; sipariş listede yoksa satırın kendi dosyasından
          product_id: orderProduct.get(p.plan!.file!.parent_file_id ?? p.plan!.file!.id) ?? p.plan!.file!.product_id,
        })),
    };
  },

  async createReceipt(input: StockReceiptInput): Promise<string> {
    const { data, error } = await supabase.from('stock_receipts').insert(input).select('id').single();
    if (error) throw new Error(error.message);
    return (data as { id: string }).id;
  },

  async updateReceipt(id: string, values: Partial<StockReceiptInput>): Promise<void> {
    const { error } = await supabase.from('stock_receipts').update(values).eq('id', id);
    if (error) throw new Error(error.message);
  },

  async deleteReceipt(id: string): Promise<void> {
    const { error } = await supabase.from('stock_receipts').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** Siparişin deposu (ayrı sorgu: sipariş detay sorgusunu yeni kolona bağımlı yapmamak için) */
  async getOrderWarehouseId(fileId: string): Promise<string | null> {
    const r = await supabase.from('trade_files').select('warehouse_id').eq('id', fileId).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return (r.data as { warehouse_id: string | null } | null)?.warehouse_id ?? null;
  },

  /**
   * Siparişi depoya bağlar. Siparişin ve partilerinin deposu boş plaka satırları da
   * bu depoya bağlanır (mevcut yüklemeler stok hesabına girer). Depo kaldırılırsa satırlara dokunulmaz.
   */
  async setOrderWarehouse(fileId: string, warehouseId: string | null): Promise<void> {
    const upd = await supabase.from('trade_files').update({ warehouse_id: warehouseId }).eq('id', fileId);
    if (upd.error) throw new Error(upd.error.message);
    if (!warehouseId) return;
    const files = ok(await supabase.from('trade_files').select('id').or(`id.eq.${fileId},parent_file_id.eq.${fileId}`)) as { id: string }[];
    const plans = ok(await supabase.from('transport_plans').select('id').in('trade_file_id', files.map(f => f.id))) as { id: string }[];
    if (plans.length === 0) return;
    const { error } = await supabase.from('transport_plates')
      .update({ warehouse_id: warehouseId })
      .in('transport_plan_id', plans.map(p => p.id))
      .is('warehouse_id', null);
    if (error) throw new Error(error.message);
  },
};
