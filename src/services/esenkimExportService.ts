/**
 * Esenkim (export_container profili) — Commercial Invoice + Packing List taslak üretimi ve
 * taslakların Konteyner & Sevkiyat kartından yenilenmesi.
 *
 * SUNPLUS KORUMA: SUNPLUS'ın generateMissingDocuments / packingListService.create akışı kullanılmaz
 * ve değiştirilmez. Bu servis yalnız profil 'export_container' iken çağrılır.
 * Elle (uygulama) ve Claude Code (doc-intake, Faz 6) aynı fonksiyonları kullanır.
 */
import { supabase } from './supabase';
import { invoiceService } from './invoiceService';
import { packingListService } from './packingListService';
import type { TradeFile, CompanySettings, BankAccount, Customer, Product, Invoice, PackingList } from '@/types/database';
import type { TransportPlate } from './transportService';
import type { InvoiceFormData } from '@/types/forms';
import { buildExportMeta, platesToContainers, type ExportMeta } from '@/lib/esenkim/exportMeta';
import { today } from '@/lib/formatters';

type Ccy = InvoiceFormData['currency'];

export interface ExportDocsInput {
  file: TradeFile;
  settings: CompanySettings | undefined;
  banks: BankAccount[];
  plates: TransportPlate[];
  /** 1 USD = kaç currency */
  rates: Record<string, number> | undefined;
}

export interface ExportDocsResult { created: string[]; updated: string[]; skipped: string[]; problems: string[] }

/** Belge numarası tabanı: proforma ESN-2609015-02 → 2609015-02; yoksa dosya no */
export function esenkimDocBase(file: Pick<TradeFile, 'proforma_ref' | 'file_no'>): string {
  const pi = (file.proforma_ref ?? '').trim();
  const m = pi.match(/^ESN-(?:PI-)?(.+)$/i);
  if (m) return m[1];
  if (pi) return pi.replace(/\s+/g, '-');
  return file.file_no.trim().replace(/\s+/g, '-');
}

/** Dosyanın tam müşteri ve ürün kaydı (detay sorgusundaki kısmi embed'de olmayan alanlar için) */
async function loadParties(file: TradeFile): Promise<{ customer: Customer | null; product: Product | null }> {
  const [c, p] = await Promise.all([
    supabase.from('customers').select('*').eq('id', file.customer_id).maybeSingle(),
    file.product_id ? supabase.from('products').select('*').eq('id', file.product_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return { customer: (c.data as Customer | null) ?? null, product: (p.data as Product | null) ?? null };
}

function saleCurrency(file: TradeFile, settings: CompanySettings | undefined): Ccy {
  return (file.sale_currency ?? file.currency ?? settings?.default_currency ?? 'USD') as Ccy;
}

async function buildMeta(input: ExportDocsInput, currency: string): Promise<ExportMeta> {
  const { customer, product } = await loadParties(input.file);
  const fileWithProduct = { ...input.file, product: { ...(input.file.product ?? {}), ...(product ?? {}) } } as TradeFile;
  return buildExportMeta({ file: fileWithProduct, settings: input.settings, customer, banks: input.banks, plates: input.plates, currency });
}

/** Konteyner toplamları → miktar (MT), brüt, kap */
function totals(meta: ExportMeta, file: TradeFile) {
  const c = meta.containers;
  const net = c.reduce((s, r) => s + r.net_kg, 0);
  const gross = c.reduce((s, r) => s + r.gross_kg, 0);
  const packages = c.reduce((s, r) => s + r.packages, 0);
  const qty = net > 0 ? Math.round(net) / 1000 : Number(file.delivered_admt ?? file.tonnage_mt ?? 0);
  return { net, gross, packages, qty };
}

function plItems(meta: ExportMeta) {
  return meta.containers.map((r, i) => ({
    item_order: i + 1,
    vehicle_plate: r.container_no,
    reels: r.packages,
    admt: Math.round(r.net_kg) / 1000,
    gross_weight_kg: r.gross_kg,
    container_no: r.container_no,
    seal_no: r.seal_no || null,
    container_type: r.type || null,
    truck_plate: r.truck_plate || null,
    net_weight_kg: r.net_kg || null,
    tare_kg: r.tare_kg || null,
  }));
}

async function replacePlItems(plId: string, meta: ExportMeta) {
  const { error: delErr } = await supabase.from('packing_list_items').delete().eq('packing_list_id', plId);
  if (delErr) throw new Error(delErr.message);
  const items = plItems(meta).map(r => ({ ...r, packing_list_id: plId }));
  if (items.length) {
    const { error } = await supabase.from('packing_list_items').insert(items);
    if (error) throw new Error(error.message);
  }
}

/**
 * Yeni CI / PL için varsayılan belge tarihi. Satış geriye dönük işleniyorsa (bugün ETD / gemiye yüklemeden
 * sonraysa) belge o tarihte kesilmiş sayılır; aksi halde bugün. Kullanıcı Konteyner kartındaki
 * "Belge Tarihi" satırından iki belgeyi birlikte değiştirebilir.
 */
export function defaultDocDate(file: Pick<TradeFile, 'etd' | 'shipped_on_board_date'>): string {
  const t = today();
  const ship = [file.etd, file.shipped_on_board_date].filter((d): d is string => !!d).map(d => d.slice(0, 10)).sort()[0];
  return ship && ship < t ? ship : t;
}

/** Taslak CI + PL tarihini birlikte değiştirir (onaylılara dokunmaz). Güncellenen belge numaralarını döner. */
export async function setExportDocsDate(file: TradeFile, date: string): Promise<string[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Geçersiz tarih');
  const done: string[] = [];
  for (const inv of (file.invoices ?? []).filter(i => i.invoice_type === 'commercial' && i.doc_status !== 'approved')) {
    const { error } = await supabase.from('invoices').update({ invoice_date: date }).eq('id', inv.id);
    if (error) throw new Error(error.message);
    done.push(inv.invoice_no);
  }
  for (const pl of (file.packing_lists ?? []).filter(p => p.doc_status !== 'approved')) {
    const { error } = await supabase.from('packing_lists').update({ pl_date: date }).eq('id', pl.id);
    if (error) throw new Error(error.message);
    done.push(pl.packing_list_no);
  }
  return done;
}

export async function generateExportDocs(input: ExportDocsInput): Promise<ExportDocsResult> {
  const { file, settings, rates } = input;
  const res: ExportDocsResult = { created: [], updated: [], skipped: [], problems: [] };

  const missing: string[] = [];
  if (!file.customer_id) missing.push('Müşteri');
  if (!(Number(file.selling_price) > 0)) missing.push('Satış fiyatı');
  const containers = platesToContainers(input.plates);
  if (containers.length === 0) missing.push('Konteyner listesi (Konteyner & Sevkiyat kartı)');
  if (containers.some(c => !(c.net_kg > 0))) missing.push('Konteyner net ağırlıkları');
  if (missing.length) { res.problems.push(`Eksik bilgi: ${missing.join(', ')}`); return res; }

  const ccy = saleCurrency(file, settings);
  const meta = await buildMeta(input, ccy);
  const t = totals(meta, file);
  const base = esenkimDocBase(file);
  const proformaNo = (file.proforma_ref ?? '').trim();
  const docDate = defaultDocDate(file);

  // ── Packing List ──
  const hasPL = (file.packing_lists ?? []).length > 0;
  if (hasPL) res.skipped.push('Ambalaj listesi zaten var');
  else {
    try {
      const plNo = await packingListService.generateUniquePLNo(file.id, `ESN-PL-${base}`);
      const { data: pl, error } = await supabase.from('packing_lists').insert({
        packing_list_no: plNo,
        trade_file_id: file.id,
        customer_id: file.customer_id,
        pl_date: docDate,
        transport_mode: file.transport_mode ?? 'sea',
        invoice_no: proformaNo || null,   // Esenkim PL'de "Proforma Invoice No." olarak basılır
        description: meta.goods_description || null,
        unit_label: 'Packages',
        qty_unit: 'MT',
        total_reels: t.packages,
        total_admt: t.qty,
        total_gross_kg: t.gross,
        export_meta: meta,
      }).select('id, packing_list_no').single();
      if (error) throw new Error(error.message);
      await replacePlItems(pl.id, meta);
      res.created.push(`Packing List ${pl.packing_list_no}`);
    } catch (e) {
      res.problems.push(`Packing list oluşturulamadı: ${(e as Error).message}`);
    }
  }

  // ── Commercial Invoice ──
  const hasCI = (file.invoices ?? []).some(i => i.invoice_type === 'commercial');
  if (hasCI) res.skipped.push('Ticari fatura zaten var');
  else {
    try {
      const rate = ccy === 'USD' ? 1 : (rates?.[ccy] ?? 0);
      if (!(rate > 0)) throw new Error(`${ccy} kuru alınamadı (internet / kur servisi)`);
      const data: InvoiceFormData = {
        invoice_date: docDate,
        currency: ccy,
        usd_exchange_rate: Number(rate.toFixed(4)),
        incoterms: (file.incoterms ?? settings?.default_incoterms ?? '') as InvoiceFormData['incoterms'],
        proforma_no: proformaNo,
        cb_no: '',
        insurance_no: '',
        quantity_admt: t.qty,
        unit_price: Number(file.selling_price),
        freight: 0,
        gross_weight_kg: t.gross || undefined,
        packing_info: t.packages ? `${t.packages} packages` : '',
        payment_terms: meta.payment_terms,
        bill_to: '',
        ship_to: '',
        qty_unit: 'MT',
      };
      const invNo = await invoiceService.generateUniqueCommercialInvoiceNo(file.id, `ESN-INV-${base}`);
      const inv = await invoiceService.create(file.id, file.customer_id, meta.goods_description || (file.product?.name ?? ''), invNo, data, 'commercial');
      const { error } = await supabase.from('invoices').update({ export_meta: meta }).eq('id', inv.id);
      if (error) throw new Error(error.message);
      res.created.push(`Commercial Invoice ${inv.invoice_no}`);
      if (!meta.bank) res.problems.push(`Faturada banka bloğu boş: Ayarlar → Banka Hesapları'ndan ${ccy} hesabı ekleyin, sonra "Belgeleri Güncelle".`);
    } catch (e) {
      res.problems.push(`Ticari fatura oluşturulamadı: ${(e as Error).message}`);
    }
  }
  return res;
}

/**
 * Taslak Esenkim belgelerini kartın güncel haliyle yeniler (konteyner, sevkiyat, taraf, banka).
 * Onaylı belgelere dokunulmaz.
 */
export async function refreshExportDocs(input: ExportDocsInput): Promise<ExportDocsResult> {
  const { file, settings } = input;
  const res: ExportDocsResult = { created: [], updated: [], skipped: [], problems: [] };
  const ccy = saleCurrency(file, settings);

  const invs = (file.invoices ?? []).filter((i: Invoice) => i.invoice_type === 'commercial');
  const pls = (file.packing_lists ?? []) as PackingList[];

  for (const inv of invs) {
    if (inv.doc_status === 'approved') { res.skipped.push(`${inv.invoice_no} onaylı`); continue; }
    try {
      const meta = await buildMeta(input, inv.currency || ccy);
      const t = totals(meta, file);
      const qty = t.qty;
      const price = Number(inv.unit_price) || Number(file.selling_price) || 0;
      const subtotal = qty * price;
      const { error } = await supabase.from('invoices').update({
        export_meta: meta,
        quantity_admt: qty,
        gross_weight_kg: t.gross || null,
        subtotal,
        total: subtotal + (Number(inv.freight) || 0),
        payment_terms: meta.payment_terms || null,
        proforma_no: (file.proforma_ref ?? inv.proforma_no) || null,
      }).eq('id', inv.id);
      if (error) throw new Error(error.message);
      res.updated.push(inv.invoice_no);
    } catch (e) {
      res.problems.push(`${inv.invoice_no}: ${(e as Error).message}`);
    }
  }

  for (const pl of pls) {
    if (pl.doc_status === 'approved') { res.skipped.push(`${pl.packing_list_no} onaylı`); continue; }
    try {
      const meta = await buildMeta(input, ccy);
      const t = totals(meta, file);
      const { error } = await supabase.from('packing_lists').update({
        export_meta: meta,
        transport_mode: file.transport_mode ?? 'sea',
        invoice_no: (file.proforma_ref ?? pl.invoice_no) || null,
        description: meta.goods_description || null,
        unit_label: 'Packages',
        qty_unit: 'MT',
        total_reels: t.packages,
        total_admt: t.qty,
        total_gross_kg: t.gross,
      }).eq('id', pl.id);
      if (error) throw new Error(error.message);
      await replacePlItems(pl.id, meta);
      res.updated.push(pl.packing_list_no);
    } catch (e) {
      res.problems.push(`${pl.packing_list_no}: ${(e as Error).message}`);
    }
  }
  return res;
}
