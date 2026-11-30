/**
 * Esenkim Faz 6 — Claude Code komut satırı aracı.
 *
 *   node scripts/esenkim/run.mjs <eylem> '<json>'     (ya da json'u stdin'den)
 *
 * Kimlik: ESENKIM_API_KEY ortam değişkeni (Ayarlar → API Anahtarları'ndan kullanıcı üretir ve
 * KENDİSİ ortama koyar). doc-intake edge function anahtarı o kullanıcının normal oturumuna çevirir;
 * aşağıdaki eylemler uygulamanın AYNI servislerini aynı RLS/tenant kurallarıyla çağırır.
 *
 * Taslak kuralı: oluşturulan belgeler draft düşer ve created_via='claude_code' etiketi taşır.
 * Onay / final PDF her zaman uygulamada kullanıcıdadır.
 */
import { readFileSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { supabase } from '@/services/supabase';
import { tradeFileService, ORDER_INFO_FIELDS } from '@/services/tradeFileService';
import { customerService } from '@/services/customerService';
import { transportService, type TransportPlate } from '@/services/transportService';
import { settingsService } from '@/services/settingsService';
import { qualityCertService } from '@/services/qualityCertService';
import { transactionService } from '@/services/transactionService';
import { dropboxService } from '@/services/dropboxService';
import { tradeFileAttachmentsService } from '@/services/tradeFileAttachmentsService';
import { applyDiff, saveExtraction } from '@/services/docIntakeService';
import { createDraftReceipt } from '@/services/esenkimReceiptService';
import { generateExportDocs, refreshExportDocs, setExportDocsDate } from '@/services/esenkimExportService';
import { fetchRates } from '@/hooks/useExchangeRate';
import { buildPaymentPlan, matchReceipt, stageFromDescription } from '@/lib/esenkim/paymentPlan';
import { buildDiff, expectedDocs, DOC_KINDS, type DocExtraction, type DocKind } from '@/lib/esenkim/docIntake';
import { normalizeContainerNo, formatContainerNo, checkContainerNo } from '@/lib/esenkim/containerNo';
import { customerSchema, newTradeFileSchema, saleConversionSchema } from '@/types/forms';
import type { TradeFile, Transaction } from '@/types/database';
import { stockService, type StockData, type Warehouse } from '@/services/stockService';
import {
  buildProductView, productsInWarehouse, capacityOf, capacityText, balesOf, BALES_PER_UNIT, type LoadStatus, type Qty,
} from '@/lib/stock';

const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/doc-intake`;
const TAG = 'claude_code';

interface Session { user: { id: string; email: string }; tenant_id: string; api_key_id: string }
let S: Session;

async function login() {
  const key = process.env.ESENKIM_API_KEY;
  if (!key) throw new Error('ESENKIM_API_KEY ortam değişkeni yok. Ayarlar → API Anahtarları\'ndan üretip ortamınıza ekleyin.');
  const res = await fetch(FN, { method: 'POST', headers: { 'x-api-key': key } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Giriş reddedildi: ${j.error ?? res.status}`);
  const { error } = await supabase.auth.setSession({ access_token: j.access_token, refresh_token: j.refresh_token });
  if (error) throw new Error(error.message);
  S = { user: j.user, tenant_id: j.tenant_id, api_key_id: j.api_key_id };
}

async function audit(action: string, target: string | null, detail: unknown, ok = true) {
  await supabase.from('api_audit_log').insert({
    tenant_id: S.tenant_id, api_key_id: S.api_key_id, user_id: S.user.id, action, target, detail: detail as object, ok,
  });
}

async function tag(table: string, ids: string[]) {
  if (!ids.length) return;
  const { error } = await supabase.from(table).update({ created_via: TAG }).in('id', ids);
  if (error) throw new Error(`${table} etiketlenemedi: ${error.message}`);
}

const req = <T>(v: T | undefined | null, name: string): T => {
  if (v == null || v === '') throw new Error(`${name} gerekli`);
  return v;
};

async function resolveFile(a: { fileId?: string; file_no?: string }): Promise<TradeFile> {
  let id = a.fileId;
  if (!id && a.file_no) {
    const { data, error } = await supabase.from('trade_files').select('id').eq('file_no', a.file_no).is('deleted_at', null).maybeSingle();
    if (error) throw new Error(error.message);
    id = data?.id;
  }
  return tradeFileService.getById(req(id, 'fileId veya file_no (bulunamadı)'));
}

async function plates(fileId: string): Promise<TransportPlate[]> {
  const p = await transportService.getPlanByFile(fileId);
  return (p?.transport_plates ?? []).filter(x => x.plate_status !== 'cancelled').sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

async function planFor(file: TradeFile) {
  const txns = await transactionService.list({ tradeFileIds: [file.id] } as never);
  const ccy = file.sale_currency ?? file.currency ?? 'USD';
  const proformas = file.proformas ?? [];
  const proforma = proformas.find(p => p.proforma_no === file.proforma_ref) ?? proformas[proformas.length - 1];
  const invoices = (file.invoices ?? []).filter(i => i.invoice_type === 'commercial');
  const invoice = invoices.find(i => i.doc_status === 'approved') ?? invoices[0];
  const receipts = (txns as Transaction[]).filter(t =>
    (t.transaction_type === 'receipt' || t.transaction_type === 'advance') && (t.party_type ?? 'customer') === 'customer');
  const plan = buildPaymentPlan({
    currency: invoice?.currency ?? ccy,
    advanceRate: Number(file.advance_rate) || 0,
    proformaTotal: Number(proforma?.total) || (Number(file.selling_price) || 0) * (Number(file.tonnage_mt) || 0),
    invoiceTotal: invoice ? Number(invoice.total) || 0 : null,
    receipts: receipts.map(t => ({ id: t.id, date: t.transaction_date, amount: Number(t.amount) || 0, currency: t.currency, reference: t.reference_no, stage: stageFromDescription(t.description) })),
  });
  return { plan, proforma, invoice, receipts };
}

// ── Stok yardımcıları ──
// Veritabanı ADMT'yi ton tutar; CLI her yerde kg alır/verir (ekrandaki gibi) → 1000× hatası olmasın.
const kgOf = (t: number) => Math.round(t * 1000);
const qtyOut = (q: Qty) => ({ units: q.units, bales: q.bales, gross_kg: Math.round(q.gross), admt_kg: kgOf(q.admt) });
const num = (v: unknown, name: string): number => {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n)) throw new Error(`${name} sayı olmalı`);
  return n;
};
const LOAD_STATUSES: LoadStatus[] = ['planned', 'pending', 'loaded'];

async function resolveWarehouse(data: StockData, ref: unknown): Promise<Warehouse> {
  const q = String(req(ref as string, 'warehouse (depo id veya adı)')).trim();
  const byId = data.warehouses.find(w => w.id === q);
  if (byId) return byId;
  const hits = data.warehouses.filter(w => w.name.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')));
  const exact = hits.filter(w => w.name.toLocaleLowerCase('tr') === q.toLocaleLowerCase('tr'));
  if (exact.length === 1) return exact[0];
  if (hits.length === 1) return hits[0];
  throw new Error(hits.length ? `Depo belirsiz: ${hits.map(w => w.name).join(', ')}` : `Depo bulunamadı: ${q} (stock-warehouses ile listeleyin)`);
}

async function resolveProduct(ref: unknown): Promise<{ id: string; name: string }> {
  const q = String(req(ref as string, 'product (ürün id veya adı)')).trim();
  const { data, error } = await supabase.from('products').select('id, name').or(`id.eq.${/^[0-9a-f-]{36}$/i.test(q) ? q : '00000000-0000-0000-0000-000000000000'},name.ilike.%${q.replace(/[,()%]/g, '')}%`).limit(10);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { id: string; name: string }[];
  const exact = rows.filter(r => r.id === q || r.name.toLocaleLowerCase('tr') === q.toLocaleLowerCase('tr'));
  if (exact.length === 1) return exact[0];
  if (rows.length === 1) return rows[0];
  throw new Error(rows.length ? `Ürün belirsiz: ${rows.map(r => r.name).join(', ')}` : `Ürün bulunamadı: ${q}`);
}

/** Ekrandaki Stok sayfasıyla aynı hesap (aynı kapasite + dağıtım sırası) */
function productView(data: StockData, w: Warehouse, productId: string) {
  return buildProductView(w.id, productId, data.receipts, data.plates, data.orders, capacityOf(w), w.order_sequence);
}

/** Giriş girdisini kontrol eder: kg → ton, balya boşsa unit × 8 sayılır, unit başı ağırlık makul olmalı */
function receiptValues(a: A, partial: boolean) {
  const out: Record<string, unknown> = {};
  if (!partial || a.units != null) {
    const u = num(a.units, 'units');
    if (!Number.isInteger(u) || u <= 0) throw new Error('units pozitif tam sayı olmalı');
    out.units = u;
  }
  if (a.bales !== undefined) out.bales = a.bales === null || a.bales === '' ? null : Math.round(num(a.bales, 'bales'));
  if (!partial || a.gross_kg != null) out.gross_weight_kg = num(a.gross_kg ?? 0, 'gross_kg');
  if (!partial || a.admt_kg != null) {
    const kg = num(a.admt_kg, 'admt_kg (net ADMT, kg)');
    if (kg <= 0) throw new Error('admt_kg pozitif olmalı');
    out.admt = kg / 1000;
  }
  if (a.part_name !== undefined) out.part_name = String(a.part_name ?? '').trim();
  if (a.receipt_date !== undefined) {
    if (a.receipt_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(a.receipt_date))) throw new Error('receipt_date YYYY-MM-DD olmalı');
    out.receipt_date = a.receipt_date || null;
  }
  if (a.notes !== undefined) out.notes = String(a.notes ?? '');
  return out;
}

function checkPerUnit(units: number, admtT: number, force: boolean) {
  const per = (admtT * 1000) / units;
  if (!force && (per < 500 || per > 5000)) {
    throw new Error(`Unit başına ${Math.round(per)} kg makul değil (500–5.000 kg beklenir). admt_kg'nin kg olduğundan emin olun; doğruysa force:true ile tekrar gönderin.`);
  }
}

const fileFields = (f: TradeFile) => ({
  bl_number: f.bl_number, shipped_on_board_date: f.shipped_on_board_date, vessel_name: f.vessel_name,
  voyage_no: f.voyage_no, booking_no: f.booking_no, carrier_name: f.carrier_name,
  port_of_loading: f.port_of_loading, port_of_discharge: f.port_of_discharge, etd: f.etd,
});

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

type A = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const actions: Record<string, (a: A) => Promise<unknown>> = {
  async whoami() {
    const { data } = await supabase.from('company_settings').select('company_name, doc_profile').maybeSingle();
    return { user: S.user.email, tenant_id: S.tenant_id, company: data?.company_name, doc_profile: data?.doc_profile };
  },

  // ── Stok (depo, girişler, dağıtım, vagon planı) ──
  // Tüm miktarlar kg. Hesaplar ekrandaki Stok sayfasıyla aynı fonksiyonlardan gelir.
  async 'stock-warehouses'() {
    const data = await stockService.getStockData();
    return data.warehouses.map(w => ({
      id: w.id, name: w.name, is_active: w.is_active, capacity: capacityText(capacityOf(w)),
      wagon_units: w.wagon_units, wagon_groups: w.wagon_groups,
      products: productsInWarehouse(w.id, data.receipts, data.plates, data.orders).length,
    }));
  },

  async 'stock-view'(a) {
    const data = await stockService.getStockData();
    const w = await resolveWarehouse(data, a.warehouse);
    const only = a.product ? (await resolveProduct(a.product)).id : null;
    const names = new Map<string, string>();
    data.receipts.forEach(r => r.product?.name && names.set(r.product_id, r.product.name));
    data.orders.forEach(o => o.product_name && names.set(o.product_id, o.product_name));
    const pids = productsInWarehouse(w.id, data.receipts, data.plates, data.orders).filter(p => !only || p === only);
    return {
      warehouse: { id: w.id, name: w.name, capacity: capacityText(capacityOf(w)) },
      products: pids.map(pid => {
        const v = productView(data, w, pid);
        const open = v.progress.filter(p => p.remaining.admt > 0);
        return {
          product_id: pid, product: names.get(pid) ?? '',
          stock: { incoming: qtyOut(v.summary.incoming), loaded: qtyOut(v.summary.loaded), pending: qtyOut(v.summary.pending), remaining: qtyOut(v.summary.remaining), total: qtyOut(v.summary.total) },
          open_need_kg: kgOf(v.totalNeed), open_need_units: v.totalNeedUnits,
          // Dağıtım sırası: stok bu sırayla verilir (stock-set-sequence ile değiştirilir)
          orders: v.progress.map(p => ({
            order: open.indexOf(p) >= 0 ? open.indexOf(p) + 1 : null,
            fileId: p.order.id, file_no: p.order.file_no, customer: p.order.customer_name,
            demand_kg: kgOf(p.demand.admt), loaded_units: p.loaded.units, loaded_kg: kgOf(p.loaded.admt),
            pending_units: p.pending.units, remaining_units: p.remaining.units, remaining_kg: kgOf(p.remaining.admt),
            shortage_kg: kgOf(v.alloc.get(p.order.id)?.shortage ?? 0),
          })),
          wagons: {
            count: v.wagons.length,
            list: v.wagons.map(x => ({ no: x.no, capacity: x.capacity, units: x.units, shared: x.shared, slices: x.slices.map(s => `${s.file_no}:${s.units}`) })),
          },
        };
      }),
    };
  },

  async 'stock-receipts'(a) {
    const data = await stockService.getStockData();
    const w = await resolveWarehouse(data, a.warehouse);
    const only = a.product ? (await resolveProduct(a.product)).id : null;
    return data.receipts.filter(r => r.warehouse_id === w.id && (!only || r.product_id === only)).map(r => ({
      id: r.id, product: r.product?.name ?? r.product_id, part_name: r.part_name, receipt_date: r.receipt_date,
      units: r.units, bales: balesOf(r.units, r.bales), gross_kg: r.gross_weight_kg, admt_kg: kgOf(r.admt),
    }));
  },

  async 'stock-add-receipt'(a) {
    const data = await stockService.getStockData();
    const w = await resolveWarehouse(data, a.warehouse);
    if (!w.is_active) throw new Error(`"${w.name}" kapalı depo; giriş eklenmez`);
    const p = await resolveProduct(a.product);
    const v = receiptValues(a, false);
    checkPerUnit(v.units as number, v.admt as number, !!a.force);
    const part = String(v.part_name ?? '');
    const dup = part && data.receipts.find(r => r.warehouse_id === w.id && r.product_id === p.id && r.part_name.trim().toLocaleLowerCase('tr') === part.toLocaleLowerCase('tr'));
    if (dup && !a.force) {
      return { duplicate: true, existing: { id: dup.id, part_name: dup.part_name, units: dup.units, admt_kg: kgOf(dup.admt), receipt_date: dup.receipt_date }, note: 'Aynı depo + ürün + part adı zaten var; eklenmedi. Farklı bir giriş ise force:true.' };
    }
    const id = await stockService.createReceipt({
      warehouse_id: w.id, product_id: p.id, part_name: part, receipt_date: (v.receipt_date as string) ?? null,
      units: v.units as number, bales: (v.bales as number | null) ?? null, gross_weight_kg: v.gross_weight_kg as number,
      admt: v.admt as number, notes: (v.notes as string) ?? '',
    });
    await tag('stock_receipts', [id]);
    return { id, warehouse: w.name, product: p.name, part_name: part, units: v.units, bales: balesOf(v.units as number, (v.bales as number | null) ?? null), admt_kg: Math.round((v.admt as number) * 1000) };
  },

  async 'stock-update-receipt'(a) {
    const id = String(req(a.id, 'id'));
    const data = await stockService.getStockData();
    const cur = data.receipts.find(r => r.id === id);
    if (!cur) throw new Error('Giriş bulunamadı');
    const v = receiptValues(a.patch ?? {}, true);
    if (Object.keys(v).length === 0) throw new Error('patch boş (part_name, receipt_date, units, bales, gross_kg, admt_kg, notes)');
    checkPerUnit((v.units as number) ?? cur.units, (v.admt as number) ?? cur.admt, !!a.force);
    await stockService.updateReceipt(id, v);
    return { id, before: { part_name: cur.part_name, units: cur.units, admt_kg: kgOf(cur.admt), receipt_date: cur.receipt_date }, updated: Object.keys(v) };
  },

  async 'stock-delete-receipt'(a) {
    const id = String(req(a.id, 'id'));
    const data = await stockService.getStockData();
    const cur = data.receipts.find(r => r.id === id);
    if (!cur) throw new Error('Giriş bulunamadı');
    await stockService.deleteReceipt(id);
    return { deleted: { id, part_name: cur.part_name, units: cur.units, admt_kg: kgOf(cur.admt) } };
  },

  async 'stock-set-order-warehouse'(a) {
    const f = await resolveFile(a);
    if (f.parent_file_id) throw new Error('Depo ana sipariş dosyasına bağlanır (bu bir parti dosyası)');
    let wid: string | null = null;
    if (a.warehouse != null) {
      const w = await resolveWarehouse(await stockService.getStockData(), a.warehouse);
      if (!w.is_active) throw new Error(`"${w.name}" kapalı depo`);
      wid = w.id;
    }
    await stockService.setOrderWarehouse(f.id, wid);
    return { file_no: f.file_no, warehouse_id: wid };
  },

  async 'stock-set-sequence'(a) {
    const data = await stockService.getStockData();
    const w = await resolveWarehouse(data, a.warehouse);
    const refs = req(a.order as string[], 'order (file_no listesi, sırayla)');
    if (!Array.isArray(refs) || refs.length === 0) throw new Error('order bir file_no listesi olmalı');
    const mine = data.orders.filter(o => o.warehouse_id === w.id);
    const ids = refs.map(r => {
      const o = mine.find(x => x.file_no === String(r) || x.id === String(r));
      if (!o) throw new Error(`${r} bu depoya bağlı bir sipariş değil`);
      return o.id;
    });
    if (new Set(ids).size !== ids.length) throw new Error('order listesinde tekrar var');
    const sequence = [...ids, ...(w.order_sequence ?? []).filter(x => !ids.includes(x))];
    await stockService.setWarehouseSequence(w.id, sequence);
    return { warehouse: w.name, first: refs };
  },

  async 'stock-set-plate-status'(a) {
    const id = String(req(a.plate_id, 'plate_id'));
    const status = String(req(a.status, 'status')) as LoadStatus;
    if (!LOAD_STATUSES.includes(status)) throw new Error(`status: ${LOAD_STATUSES.join(' | ')}`);
    const data = await stockService.getStockData();
    const p = data.plates.find(x => x.id === id);
    if (!p) throw new Error('Plaka bulunamadı (depoya bağlı ve iptal edilmemiş olmalı)');
    const values: Record<string, unknown> = { load_status: status };
    if (a.loaded_date !== undefined) {
      if (a.loaded_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(a.loaded_date))) throw new Error('loaded_date YYYY-MM-DD olmalı');
      values.loaded_date = a.loaded_date || null;
    }
    await transportService.updatePlate(id, values as never);
    return { plate_no: p.plate_no, file_no: p.file_no, before: p.load_status, after: status };
  },

  async 'stock-set-capacity'(a) {
    const data = await stockService.getStockData();
    const w = await resolveWarehouse(data, a.warehouse);
    const units = Math.round(num(a.units, 'units (sonraki tüm vagonlar)'));
    if (units < 1 || units > 200) throw new Error('units 1–200 olmalı');
    const groups = (Array.isArray(a.groups) ? a.groups : []).map((g: A, i: number) => {
      const count = Math.round(num(g?.count, `groups[${i}].count`)); const u = Math.round(num(g?.units, `groups[${i}].units`));
      if (count < 1 || u < 1 || u > 200) throw new Error(`groups[${i}] geçersiz (count ≥ 1, units 1–200)`);
      return { count, units: u };
    });
    await stockService.setWarehouseCapacity(w.id, { wagon_units: units, wagon_groups: groups });
    return { warehouse: w.name, before: capacityText(capacityOf(w)), after: capacityText({ units, groups }), bales_per_unit: BALES_PER_UNIT };
  },

  // ── Müşteri ──
  async 'find-customer'(a) {
    const q = String(req(a.query, 'query'));
    const { data, error } = await supabase.from('customers').select('id, name, code, country, city').ilike('name', `%${q}%`).limit(10);
    if (error) throw new Error(error.message);
    return data;
  },
  async 'create-customer'(a) {
    const c = await customerService.create(customerSchema.parse(a));
    await tag('customers', [c.id]);
    return { id: c.id, name: c.name };
  },

  // ── Tedarikçi ──
  async 'find-supplier'(a) {
    const { data, error } = await supabase.from('suppliers').select('id, name, country, city').ilike('name', `%${a.query ?? ''}%`).limit(20);
    if (error) throw new Error(error.message);
    return data;
  },

  // ── Ürün ──
  async 'find-product'(a) {
    const { data, error } = await supabase.from('products').select('id, name, hs_code, unit').ilike('name', `%${a.query ?? ''}%`).limit(10);
    if (error) throw new Error(error.message);
    return data;
  },

  // ── Satış dosyası ──
  async 'find-file'(a) {
    const q = String(a.query ?? '');
    const { data, error } = await supabase.from('trade_files')
      .select('id, file_no, status, file_date, tonnage_mt, proforma_ref, customer_ref, customer:customers(name)')
      .is('deleted_at', null)
      .or(`file_no.ilike.%${q}%,proforma_ref.ilike.%${q}%,customer_ref.ilike.%${q}%`)
      .order('file_date', { ascending: false }).limit(15);
    if (error) throw new Error(error.message);
    return data;
  },
  async 'get-file'(a) {
    const f = await resolveFile(a);
    const [pl, att, certs, pp] = await Promise.all([
      plates(f.id), tradeFileAttachmentsService.list(f.id), qualityCertService.listByFile(f.id), planFor(f),
    ]);
    const kinds = new Set(att.map(x => x.doc_kind).filter(Boolean) as string[]);
    return {
      id: f.id, file_no: f.file_no, status: f.status, customer: f.customer?.name, product: f.product?.name,
      dropbox_folder_path: f.dropbox_folder_path,
      order_info: Object.fromEntries(ORDER_INFO_FIELDS.map(k => [k, (f as unknown as A)[k] ?? null]).filter(([, v]) => v != null && v !== '')),
      selling_price: f.selling_price, sale_currency: f.sale_currency,
      containers: pl.map(p => ({ id: p.id, container_no: p.plate_no, seal_no: p.seal_no, type: p.container_type, truck_plate: p.truck_plate, packages: p.reels, net_kg: p.net_weight_kg, tare_kg: p.tare_kg, gross_kg: p.gross_weight_kg })),
      proformas: (f.proformas ?? []).map(p => ({ no: p.proforma_no, total: p.total, status: p.doc_status })),
      invoices: (f.invoices ?? []).map(i => ({ id: i.id, no: i.invoice_no, type: i.invoice_type, total: i.total, currency: i.currency, status: i.doc_status })),
      packing_lists: (f.packing_lists ?? []).map(p => ({ id: p.id, no: p.packing_list_no, status: p.doc_status })),
      quality_certificates: certs.map(c => ({ id: c.id, no: c.cert_no, status: c.doc_status, batch_no: c.batch_no })),
      attachments: att.map(x => ({ id: x.id, name: x.name, doc_kind: x.doc_kind, applied: !!x.applied_at })),
      payment_plan: { currency: pp.plan.currency, advance: pp.plan.advance, balance: pp.plan.balance, collected: pp.plan.collected, remaining: pp.plan.remaining },
      missing_docs: expectedDocs({
        incoterms: f.incoterms, transportMode: f.transport_mode,
        hasProforma: (f.proformas ?? []).length > 0,
        hasCommercialInvoice: (f.invoices ?? []).some(i => i.invoice_type === 'commercial'),
        hasPackingList: (f.packing_lists ?? []).length > 0, hasQualityCert: certs.length > 0,
        advanceDue: !!pp.plan.advance, advancePaid: pp.plan.advance?.status === 'paid', balancePaid: pp.plan.balance?.status === 'paid', kinds,
      }).filter(d => !d.done).map(d => d.label),
    };
  },
  async 'create-file'(a) {
    const input = newTradeFileSchema.parse(a);
    const f = await tradeFileService.create({ ...input, file_no: req(a.file_no, 'file_no'), tenantId: S.tenant_id });
    await tag('trade_files', [f.id]);
    return { id: f.id, file_no: f.file_no, status: f.status };
  },
  async 'convert-to-sale'(a) {
    const f = await resolveFile(a);
    const r = await tradeFileService.convertToSale(f.id, saleConversionSchema.parse(a.data ?? {}));
    return { id: r.id, status: r.status };
  },
  async 'update-file'(a) {
    const f = await resolveFile(a);
    const patch = req(a.patch, 'patch') as A;
    const bad = Object.keys(patch).filter(k => !(ORDER_INFO_FIELDS as readonly string[]).includes(k));
    if (bad.length) throw new Error(`Güncellenemeyen alan(lar): ${bad.join(', ')}. İzinli: ${ORDER_INFO_FIELDS.join(', ')}`);
    await tradeFileService.updateOrderInfo(f.id, patch);
    return { id: f.id, updated: Object.keys(patch) };
  },

  /** Mevcut Dropbox klasörünü dosyaya bağla (uygulamadaki "Klasör bağla" ile aynı servis). */
  async 'link-folder'(a) {
    const f = await resolveFile(a);
    const r = await dropboxService.linkFolder(String(req(a.folderPath, 'folderPath')));
    await dropboxService.saveFolderToDb(f.id, r.folderPath, r.folderUrl);
    return r;
  },

  // ── Konteynerler ──
  async 'upsert-containers'(a) {
    const f = await resolveFile(a);
    const list = req(a.containers, 'containers') as A[];
    const plan = (await transportService.getPlanByFile(f.id)) ?? (await transportService.upsertPlan(f.id, {}));
    const existing = await plates(f.id);
    const byNo = new Map(existing.map(p => [normalizeContainerNo(p.plate_no), p]));
    const out: A[] = [];
    let order = Math.max(-1, ...existing.map(p => p.sort_order ?? 0)) + 1;
    for (const c of list) {
      const no = normalizeContainerNo(String(req(c.container_no, 'container_no')));
      const chk = checkContainerNo(no);
      const net = c.net_kg != null ? Number(c.net_kg) : undefined;
      const tare = c.tare_kg != null ? Number(c.tare_kg) : undefined;
      const values: Partial<TransportPlate> = {};
      if (c.seal_no != null) values.seal_no = String(c.seal_no);
      if (c.type != null) values.container_type = String(c.type);
      if (c.truck_plate != null) values.truck_plate = String(c.truck_plate).toUpperCase();
      if (c.packages != null) values.reels = Number(c.packages);
      if (net != null) { values.net_weight_kg = net; values.admt = Math.round(net) / 1000; }
      if (tare != null) values.tare_kg = tare;
      if (c.gross_kg != null) values.gross_weight_kg = Number(c.gross_kg);
      else if (net != null && tare != null) values.gross_weight_kg = net + tare;
      const p = byNo.get(no);
      if (p) { await transportService.updatePlate(p.id, values); out.push({ container_no: formatContainerNo(no), action: 'updated', check: chk.status }); }
      else {
        await transportService.addPlates(plan.id, [{ plate_no: formatContainerNo(no), ...values } as never], order++);
        out.push({ container_no: formatContainerNo(no), action: 'added', check: chk.status });
      }
    }
    return out;
  },

  // ── Taslak belgeler ──
  async 'generate-docs'(a) {
    const f = await resolveFile(a);
    const started = new Date(Date.now() - 5000).toISOString();
    const [settings, banks, rates, pl] = await Promise.all([settingsService.getSettings(), settingsService.getBankAccounts(), fetchRates().catch(() => null), plates(f.id)]);
    const r = await generateExportDocs({ file: f, settings, banks, plates: pl, rates: rates?.rates });
    for (const t of ['invoices', 'packing_lists']) {
      const { data } = await supabase.from(t).select('id').eq('trade_file_id', f.id).gte('created_at', started);
      await tag(t, (data ?? []).map((x: { id: string }) => x.id));
    }
    return r;
  },
  async 'refresh-docs'(a) {
    const f = await resolveFile(a);
    const [settings, banks, pl] = await Promise.all([settingsService.getSettings(), settingsService.getBankAccounts(), plates(f.id)]);
    return refreshExportDocs({ file: f, settings, banks, plates: pl, rates: undefined });
  },
  /** Taslak CI + PL tarihini birlikte değiştirir: {fileId, date:"YYYY-MM-DD"} */
  async 'set-doc-date'(a) {
    const f = await resolveFile(a);
    const date = String(a.date ?? '');
    return { date, updated: await setExportDocsDate(f, date) };
  },
  async 'create-coa'(a) {
    const f = await resolveFile(a);
    const settings = await settingsService.getSettings();
    const pl = await plates(f.id);
    const net = pl.reduce((s, p) => s + (Number(p.net_weight_kg) || 0), 0) || null;
    const cert = await qualityCertService.createForFile(f, settings, { netWeightKg: a.net_weight_kg ?? net });
    const patch: A = {};
    for (const k of ['batch_no', 'manufacturing_date', 'packing', 'importer', 'cert_date']) if (a[k] != null) patch[k] = a[k];
    if (a.actuals && typeof a.actuals === 'object') {
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      patch.parameters = cert.parameters.map(p => {
        const hit = Object.entries(a.actuals as A).find(([n]) => norm(n) === norm(p.name));
        return hit ? { ...p, actual: String(hit[1]) } : p;
      });
    }
    const saved = Object.keys(patch).length ? await qualityCertService.update(cert.id, patch) : cert;
    await tag('quality_certificates', [cert.id]);
    return { id: saved.id, cert_no: saved.cert_no, unmatched_actuals: a.actuals ? Object.keys(a.actuals).filter(n => !saved.parameters.some(p => p.actual && p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === n.toLowerCase().replace(/[^a-z0-9]/g, ''))) : [] };
  },

  // ── Ekler ──
  async attach(a) {
    const f = await resolveFile(a);
    if (!f.dropbox_folder_path) throw new Error('Dosyaya Dropbox klasörü bağlı değil — uygulamada Ekler bölümünden bağlayın');
    const path = String(req(a.path, 'path'));
    const size = statSync(path).size;
    if (size > 20 * 1024 * 1024) throw new Error('20 MB sınırı');
    const name = a.name ?? basename(path);
    const up = await dropboxService.uploadAttachment(f.customer?.name ?? '', f.file_no, name, readFileSync(path).toString('base64'), f.dropbox_folder_path);
    const att = await tradeFileAttachmentsService.create({
      trade_file_id: f.id, name, file_type: MIME[extname(path).toLowerCase()] ?? null, file_size_bytes: size,
      dropbox_url: up.viewLink, dropbox_path: up.filePath,
    });
    if (a.extracted) {
      const x = a.extracted as DocExtraction;
      if (!DOC_KINDS.includes(x.doc_kind)) x.doc_kind = (a.doc_kind as DocKind) ?? 'other';
      x.containers ??= [];
      await saveExtraction(att.id, x);
    } else if (a.doc_kind) {
      const { error } = await supabase.from('trade_file_attachments').update({ doc_kind: a.doc_kind }).eq('id', att.id);
      if (error) throw new Error(error.message);
    }
    await tag('trade_file_attachments', [att.id]);
    return { id: att.id, name, dropbox_path: up.filePath };
  },
  async diff(a) {
    const f = await resolveFile(a);
    let x = a.extracted as DocExtraction | undefined;
    if (!x) {
      const { data, error } = await supabase.from('trade_file_attachments').select('extracted').eq('id', req(a.attachmentId, 'attachmentId veya extracted')).single();
      if (error) throw new Error(error.message);
      x = data.extracted as DocExtraction;
    }
    return buildDiff(fileFields(f), await plates(f.id), { ...x, containers: x.containers ?? [] });
  },
  /** Varsayılan: yalnız çelişkisiz (sistemde boş) alanlar. rowIds verilirse yalnız onlar. */
  async apply(a) {
    const f = await resolveFile(a);
    const attId = String(req(a.attachmentId, 'attachmentId'));
    const { data, error } = await supabase.from('trade_file_attachments').select('extracted').eq('id', attId).single();
    if (error) throw new Error(error.message);
    const { rows, notes } = buildDiff(fileFields(f), await plates(f.id), data.extracted as DocExtraction);
    const ids: string[] | undefined = a.rowIds;
    const chosen = rows.filter(r => (ids ? ids.includes(r.id) : r.apply));
    const n = chosen.length ? await applyDiff(f.id, attId, chosen) : 0;
    return { applied: chosen.map(r => r.id), skipped_conflicts: rows.filter(r => !chosen.includes(r)).map(r => ({ id: r.id, label: r.label, current: r.current, incoming: r.incoming })), notes, count: n };
  },

  // ── Ödeme ──
  async 'payment-plan'(a) {
    const f = await resolveFile(a);
    const { plan } = await planFor(f);
    return plan;
  },
  /** Claude Code'un oluşturduğu taslak tahsilatın açıklamasını düzelt (başka kayıtlara dokunmaz). */
  async 'set-receipt-description'(a) {
    const id = String(req(a.id, 'id'));
    const { data, error } = await supabase.from('transactions')
      .update({ description: String(req(a.description, 'description')) })
      .eq('id', id).eq('created_via', TAG).select('id, description');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Kayıt bulunamadı veya Claude Code ile oluşturulmamış');
    return data[0];
  },
  async 'propose-payment'(a) {
    const f = await resolveFile(a);
    const { plan, proforma, invoice, receipts } = await planFor(f);
    const amount = Number(req(a.amount, 'amount'));
    const ccy = String(req(a.currency, 'currency')).toUpperCase();
    if (ccy !== plan.currency) throw new Error(`Dekont ${ccy}, ödeme planı ${plan.currency} — elle girilmeli`);
    const dup = receipts.find(r => Math.abs((Number(r.amount) || 0) - amount) < 0.01 && (!a.reference || !r.reference_no || r.reference_no === a.reference));
    if (dup && !a.force) return { created: false, duplicate: { id: dup.id, date: dup.transaction_date, reference: dup.reference_no } };
    const m = matchReceipt(plan, amount);
    const rates = (await fetchRates()).rates;
    const rateOf = (c: string) => (c === 'USD' ? 1 : Number(rates[c]) || 0);
    const banks = await settingsService.getBankAccounts();
    const bank = banks.find(b => b.currency === ccy && b.is_default) ?? banks.find(b => b.currency === ccy) ?? null;
    const feeCcy = String(a.fee_currency ?? ccy).toUpperCase();
    const t = await createDraftReceipt({
      file: f, stage: m.stage ?? 'balance', advanceRate: Number(f.advance_rate) || 0,
      proformaNo: proforma?.proforma_no, invoiceNo: invoice?.invoice_no,
      date: req(a.date, 'date'), amount, currency: ccy, rate: rateOf(ccy), reference: String(a.reference ?? ''), bank,
      fee: Number(a.fee) || 0, feeCurrency: feeCcy, feeRate: rateOf(feeCcy),
      notes: `Claude Code${a.source ? ` · ${a.source}` : ''}${a.sender ? ` · gönderen ${a.sender}` : ''}`,
    });
    await tag('transactions', [t.id]);
    return { created: true, id: t.id, stage: m.stage, exact: m.exact, diff: m.diff };
  },
};

async function main() {
  const [action, raw] = process.argv.slice(2);
  if (!action || action === 'help' || !actions[action]) {
    console.log(JSON.stringify({ actions: Object.keys(actions) }, null, 2));
    process.exit(action && action !== 'help' ? 1 : 0);
  }
  let args: A = {};
  const text = raw ?? (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'));
  if (text.trim()) args = JSON.parse(text);
  await login();
  const target = args.fileId ?? args.file_no ?? args.query ?? args.warehouse ?? args.id ?? args.plate_id ?? null;
  try {
    const result = await actions[action](args);
    await audit(action, target, { args: redact(args) });
    console.log(JSON.stringify({ ok: true, result }, null, 2));
  } catch (e) {
    await audit(action, target, { args: redact(args), error: (e as Error).message }, false).catch(() => {});
    console.log(JSON.stringify({ ok: false, error: (e as Error).message }, null, 2));
    process.exitCode = 1;
  } finally {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

/** Audit'e büyük içerik yazma */
function redact(a: A): A {
  const o: A = { ...a };
  if (o.extracted) o.extracted = { doc_kind: o.extracted.doc_kind, summary: o.extracted.summary };
  return o;
}

main().catch(e => { console.log(JSON.stringify({ ok: false, error: (e as Error).message })); process.exit(1); });
