import { supabase } from './supabase';
import { dbErrorMessage } from '@/lib/dbErrors';
import { sortOrderClauses, type TradeFileSort } from '@/lib/tradeFileSort';
import type { TradeFile } from '@/types/database';
import type { TradeFileStatus } from '@/types/enums';
import type {
  NewTradeFileFormData,
  SaleConversionFormData,
  DeliveryFormData,
} from '@/types/forms';

// file_no çakışmasında sıra numarasını bir artırır.
// Parti:  "ANA/P2"            → "ANA/P3"
// Kök:    "CODE-07 25-11 ..." → "CODE-08 25-11 ..."
function bumpFileNo(fileNo: string): string {
  const batch = /^(.*\/P)(\d+)$/.exec(fileNo);
  if (batch) return `${batch[1]}${parseInt(batch[2], 10) + 1}`;
  const root = /^([A-Za-z0-9]+-)(\d+)(.*)$/.exec(fileNo);
  if (root) {
    const n = parseInt(root[2], 10) + 1;
    return `${root[1]}${String(n).padStart(2, '0')}${root[3]}`;
  }
  return `${fileNo}-2`;
}

/** "Sipariş Bilgileri" kartında tek yerden girilebilen alanlar (belgeler bunlardan dolar). */
export const ORDER_INFO_FIELDS = [
  'septi_ref', 'insurance_tr', 'insurance_ir', 'bl_number', 'proforma_ref', 'customer_ref',
  'vessel_name', 'eta', 'arrival_date', 'gross_weight_kg', 'packages',
  'payment_terms', 'incoterms', 'port_of_loading', 'port_of_discharge', 'transport_mode',
  'tonnage_mt', 'delivered_admt', 'count_unit', 'qty_unit',
  // Esenkim ödeme planı (Faz 4) — peşinat oranı
  'advance_rate',
  // Konteyner / deniz sevkiyatı (yalnız export_container profilinde gösterilir)
  'booking_no', 'voyage_no', 'etd', 'shipped_on_board_date', 'transshipment',
  'final_delivery', 'equipment', 'carrier_name',
  // İhracat belge bilgileri (export_container profili)
  'goods_description', 'packing_description', 'country_of_origin', 'insurance_terms',
  'partial_shipment', 'place_of_payment', 'buyer_commercial_id',
  // Lojistik takibi (094) — akreditif, belge/gümrük, demuraj (iki profilde de)
  'lc_number', 'lc_issuing_bank', 'lc_amount', 'lc_expiry_date', 'lc_latest_shipment_date',
  'origin_cert_no', 'origin_cert_date', 'inspection_company', 'inspection_cert_no',
  'customs_declaration_no', 'customs_declaration_date', 'notify_party',
  'free_days', 'demurrage_rate',
  // Miktar toleransı, net ağırlık, forwarder (097)
  'quantity_tolerance_pct', 'net_weight_kg', 'forwarder_name',
] as const;
export type OrderInfoField = (typeof ORDER_INFO_FIELDS)[number];
/** Partilerin boş alanlarına yayılabilen metin alanları (tarih/sayı parti bazlıdır, yayılmaz). */
export const ORDER_INFO_TEXT_FIELDS = [
  'septi_ref', 'insurance_tr', 'insurance_ir', 'bl_number', 'proforma_ref', 'customer_ref',
  'vessel_name', 'payment_terms', 'incoterms', 'port_of_loading', 'port_of_discharge',
  'booking_no', 'voyage_no', 'transshipment', 'final_delivery', 'equipment', 'carrier_name',
  'lc_number', 'lc_issuing_bank', 'notify_party', 'inspection_company', 'forwarder_name',
] as const;

// Minimal select for paginated list page (TradeFilesPage) — sadece gösterilen alanlar
const FILE_SELECT_PAGINATED = `
  id, file_no, file_date, status, tonnage_mt, delivered_admt, selling_price,
  eta, batch_no, parent_file_id,
  customer:customers!customer_id(id, name, code, country, logo_url),
  product:products!product_id(id, name, unit),
  creator:profiles!created_by(id, full_name)
`;

// Used for list queries — reports ve diğer genel kullanım için
// supplier join kaldırıldı (liste sayfasında kullanılmıyor), * yerine explicit colonlar
const FILE_SELECT = `
  id, file_no, file_date, status, tonnage_mt, delivered_admt, selling_price, purchase_price,
  incoterms, transport_mode, port_of_loading, port_of_discharge,
  proforma_ref, register_no, septi_ref, insurance_tr, insurance_ir, eta, vessel_name, currency,
  purchase_currency, sale_currency, freight_cost, freight_currency, parent_file_id, batch_no,
  customer_id, product_id, created_at, updated_at,
  customer:customers!customer_id(id, name, code, country, logo_url),
  product:products!product_id(id, name, unit),
  creator:profiles!created_by(id, full_name)
`;

// Used for detail page — includes sub-documents + batches
// Belge alt-kayıtları TAM çekilir: print (Packing List / Invoice / Proforma)
// bu objeleri doğrudan kullanır — eksik alan → boş PDF.
const FILE_DETAIL_SELECT = `
  id, file_no, file_date, status, tonnage_mt, delivered_admt,
  gross_weight_kg, packages, arrival_date, bl_number,
  payment_terms, advance_rate, purchase_advance_rate, customer_ref, notes, dropbox_folder_url, dropbox_folder_path,
  count_unit, qty_unit,
  selling_price, purchase_price, incoterms, transport_mode,
  port_of_loading, port_of_discharge, proforma_ref, register_no, septi_ref,
  insurance_tr, insurance_ir, eta, vessel_name, revised_eta, delay_notes, currency,
  booking_no, voyage_no, etd, shipped_on_board_date, transshipment, final_delivery, equipment, carrier_name,
  goods_description, packing_description, country_of_origin, insurance_terms, partial_shipment, place_of_payment, buyer_commercial_id,
  purchase_currency, sale_currency, freight_cost, freight_currency, parent_file_id,
  batch_no, customer_id, product_id, created_by, created_at,
  updated_at, deleted_at, cancel_reason, supplier_id,
  customer:customers!customer_id(id, name, code, country, address, contact_phone, logo_url, parent:customers!parent_customer_id(id, name, code, country, address, contact_phone)),
  product:products!product_id(id, name, unit, category_id),
  supplier:suppliers!supplier_id(id, name, logo_url, country),
  suppliers:trade_file_suppliers(id, position, quantity_mt, purchase_price, currency, supplier_id, supplier:suppliers!supplier_id(id, name, logo_url, country)),
  invoices(*),
  packing_lists(*, packing_list_items(*)),
  proformas(*),
  batches:trade_files!parent_file_id(id, file_no, batch_no, status, tonnage_mt, delivered_admt, supplier_id, transport_mode, eta, deleted_at, gross_weight_kg, packages, arrival_date, bl_number, septi_ref, insurance_tr, insurance_ir, packing_lists(*, packing_list_items(*)), invoices(*))
`;

// Minimal select for mutations — no joins, avoids Supabase load
const MUTATION_SELECT = 'id, file_no, status';

// Minimal select for "all files including batches" — used in invoice modals
const FILE_SELECT_ALL = `
  id, file_no, status, tonnage_mt, delivered_admt, selling_price, purchase_price,
  purchase_currency, sale_currency, currency, freight_cost, freight_currency, parent_file_id, batch_no,
  supplier_id, customer_id,
  customer:customers!customer_id(id, name),
  product:products!product_id(id, name),
  supplier:suppliers!supplier_id(id, name),
  suppliers:trade_file_suppliers(supplier_id)
`;

export const tradeFileService = {
  /** Tüm dosyalar — alt partiler (batch) dahil. Fatura modallarında dosya seçimi için. */
  async listAll(statuses?: TradeFileStatus[]): Promise<TradeFile[]> {
    let query = supabase
      .from('trade_files')
      .select(FILE_SELECT_ALL)
      .is('deleted_at', null)
      .order('file_no', { ascending: true });

    if (statuses?.length) {
      query = query.in('status', statuses);
    }
    const { data, error } = await query;
    if (error) throw new Error(dbErrorMessage(error));
    if (data === null) throw new Error('Request aborted or timed out — please refresh');
    return data as unknown as TradeFile[];
  },

  async list(filters?: {
    status?: TradeFileStatus;
    customerId?: string;
    search?: string;
  }): Promise<TradeFile[]> {
    let query = supabase
      .from('trade_files')
      .select(FILE_SELECT)
      .is('deleted_at', null)
      .is('parent_file_id', null)          // sadece ana dosyalar — parti/batch'ler hariç
      .order('created_at', { ascending: false });

    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.customerId) {
      query = query.eq('customer_id', filters.customerId);
    }
    if (filters?.search) {
      query = query.or(
        `file_no.ilike.%${filters.search}%`
      );
    }

    const { data, error } = await query;
    if (error) throw new Error(dbErrorMessage(error));
    if (data === null) throw new Error('Request aborted or timed out — please refresh');
    return data as unknown as TradeFile[];
  },

  /** Sayfalı liste — TradeFilesPage için. Sunucu tarafında filtre + pagination. */
  async listPaginated(params: {
    status?: TradeFileStatus;
    customerId?: string;
    search?: string;
    sort?: TradeFileSort;
    page: number;
    pageSize: number;
  }): Promise<{ data: TradeFile[]; count: number }> {
    const { page, pageSize, status, customerId, search, sort } = params;
    const from = (page - 1) * pageSize;
    const to   = from + pageSize - 1;

    let query = supabase
      .from('trade_files')
      .select(FILE_SELECT_PAGINATED, { count: 'estimated' })  // exact → full table scan; estimated uses pg_stats
      .is('deleted_at', null)
      .is('parent_file_id', null);

    for (const o of sortOrderClauses(sort)) {
      query = query.order(o.column, { ascending: o.ascending, nullsFirst: o.nullsFirst });
    }
    query = query.range(from, to);

    if (status) query = query.eq('status', status);
    if (customerId) query = query.eq('customer_id', customerId);
    // Trailing wildcard — B-tree index kullanabilir, leading % kaldırıldı
    if (search?.trim()) query = query.ilike('file_no', `${search.trim()}%`);

    const { data, error, count } = await query;
    if (error) throw new Error(dbErrorMessage(error));
    return { data: (data ?? []) as unknown as TradeFile[], count: count ?? 0 };
  },

  async getById(id: string): Promise<TradeFile> {
    const { data, error } = await supabase
      .from('trade_files')
      .select(FILE_DETAIL_SELECT)
      .eq('id', id)
      .single();

    if (error) throw new Error(dbErrorMessage(error));

    // Soft-delete edilmiş (çöp kutusuna atılmış) partileri ana dosyanın batch
    // listesinden çıkar — embed deleted_at'i filtrelemez, aksi halde silinen parti
    // hâlâ görünür ve toplamlara katılır.
    const row = data as unknown as { batches?: { deleted_at?: string | null }[] };
    if (Array.isArray(row.batches)) {
      row.batches = row.batches.filter((b) => !b.deleted_at);
    }
    return data as unknown as TradeFile;
  },

  async create(
    input: NewTradeFileFormData & {
      file_no: string;
      parent_file_id?: string | null;
      batch_no?: number | null;
      initialStatus?: TradeFileStatus;
      tenantId?: string | null;
    },
  ): Promise<TradeFile> {
    // tenant_id is passed from the hook (useAuth profile) — no extra network calls needed
    const tenantId = input.tenantId ?? null;

    const basePayload = {
      tenant_id: tenantId,
      file_date: input.file_date,
      customer_id: input.customer_id,
      product_id: input.product_id,
      tonnage_mt: input.tonnage_mt,
      customer_ref: input.customer_ref,
      notes: input.notes,
      eta: input.eta || null,
      status: (input.initialStatus ?? 'request') as TradeFileStatus,
      parent_file_id: input.parent_file_id ?? null,
      batch_no: input.batch_no ?? null,
    };

    // file_no çakışmasına dayanıklı: unique violation (23505) olursa
    // sıra numarasını artırıp yeniden dene (stale count / yarış durumu backstop).
    let fileNo = input.file_no;
    let batchNo = input.batch_no ?? null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const { data, error } = await supabase
        .from('trade_files')
        .insert({ ...basePayload, file_no: fileNo, batch_no: batchNo })
        .select(MUTATION_SELECT)
        .single();

      if (!error) return data as TradeFile;

      // file_no ya da (ana dosya, parti no) çakışması — ikisinde de sonraki numara denenir
      const isDup =
        (error as { code?: string }).code === '23505' &&
        /file_no|parent_batch_no/.test(error.message ?? '');
      if (!isDup) throw new Error(dbErrorMessage(error));

      // Sonraki numarayı dene
      fileNo = bumpFileNo(fileNo);
      if (batchNo != null) batchNo = batchNo + 1;
    }
    throw new Error('Benzersiz dosya numarası üretilemedi — lütfen dosya numarasını elle değiştirin.');
  },

  async convertToSale(
    id: string,
    input: SaleConversionFormData,
  ): Promise<TradeFile> {
    const { data, error } = await supabase
      .from('trade_files')
      .update({
        status: 'sale' as TradeFileStatus,
        supplier_id: input.supplier_id,
        selling_price: input.selling_price,
        purchase_price: input.purchase_price,
        freight_cost: input.freight_cost,
        freight_currency: input.freight_currency,
        port_of_loading: input.port_of_loading,
        port_of_discharge: input.port_of_discharge,
        incoterms: input.incoterms,
        currency: input.sale_currency,         // backward compat
        purchase_currency: input.purchase_currency,
        sale_currency: input.sale_currency,
        payment_terms: input.payment_terms,
        advance_rate: input.advance_rate,
        purchase_advance_rate: input.purchase_advance_rate ?? 0,
        transport_mode: input.transport_mode,
        eta: input.eta || null,
        vessel_name: input.vessel_name || null,
        proforma_ref: input.proforma_ref || null,
        register_no: input.register_no || null,
      })
      .eq('id', id)
      .eq('status', 'request')
      .select(MUTATION_SELECT)
      .single();

    if (error) throw new Error(dbErrorMessage(error));
    if (input.suppliers?.length) {
      await this.syncSuppliers(id, input.suppliers);
    }
    return data as TradeFile;
  },

  /**
   * Bir trade file için çoklu tedarikçi satırlarını eşitler.
   * Mevcut satırlar tamamen silinip yeniden yazılır (delete + insert).
   * Sıralama `position` alanı ile yönetilir (1 = birincil tedarikçi).
   */
  /** Tedarikçi listesini tek işlemde değiştirir (095: sync_trade_file_suppliers RPC). */
  async syncSuppliers(
    tradeFileId: string,
    rows: NonNullable<SaleConversionFormData['suppliers']>,
  ): Promise<void> {
    const payload = rows.map((r) => ({
      supplier_id: r.supplier_id,
      quantity_mt: r.quantity_mt,
      purchase_price: r.purchase_price,
      currency: r.currency,
      fx_rate: r.currency === 'USD' ? 1 : r.fx_rate,
      freight_cost: r.freight_cost ?? 0,
      notes: r.notes ?? '',
    }));
    const { error } = await supabase.rpc('sync_trade_file_suppliers', {
      p_trade_file_id: tradeFileId,
      p_rows: payload,
    });
    if (error) throw new Error(dbErrorMessage(error));
  },

  async convertToDelivery(
    id: string,
    input: DeliveryFormData,
  ): Promise<TradeFile> {
    // Teslimat bilgisi düzenlenirken tamamlanmış dosya 'Teslimat'a geri düşmesin;
    // yalnızca 'Satış'taki dosya 'Teslimat'a ilerler.
    const { data: current, error: curErr } = await supabase
      .from('trade_files').select('status').eq('id', id).single();
    if (curErr) throw new Error(dbErrorMessage(curErr));
    const curStatus = (current as { status: TradeFileStatus }).status;
    if (curStatus !== 'sale' && curStatus !== 'delivery' && curStatus !== 'completed') {
      throw new Error('Teslimat bilgisi yalnızca Satış, Teslimat veya Tamamlandı durumundaki dosyaya girilebilir.');
    }

    const { data, error } = await supabase
      .from('trade_files')
      .update({
        ...(curStatus === 'sale' ? { status: 'delivery' as TradeFileStatus } : {}),
        delivered_admt: input.delivered_admt,
        gross_weight_kg: input.gross_weight_kg,
        packages: input.packages,
        arrival_date: input.arrival_date || null,
        bl_number: input.bl_number || null,
        septi_ref: input.septi_ref || null,
        insurance_tr: input.insurance_tr || null,
        insurance_ir: input.insurance_ir || null,
      })
      .eq('id', id)
      .select(MUTATION_SELECT)
      .single();

    if (error) throw new Error(dbErrorMessage(error));
    return data as TradeFile;
  },

  /**
   * Sipariş bilgilerini tek sefer güncelle (detay sayfasındaki "Sipariş Bilgileri" kartı).
   * Yalnızca beyaz listedeki alanlar yazılır. Boş string → NULL.
   * propagate=true: ana dosyada girilen METİN alanları, partilerin (child) BOŞ alanlarına da
   * işlenir — dolu olanlara dokunulmaz.
   */
  async updateOrderInfo(
    id: string,
    patch: Partial<Record<OrderInfoField, string | number | null>>,
    propagate = true,
  ): Promise<void> {
    const clean: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (!(ORDER_INFO_FIELDS as readonly string[]).includes(k)) continue;
      const val = typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : (v ?? null);
      // Sipariş miktarı zorunlu — boşaltma isteği yok sayılır
      if (k === 'tonnage_mt' && (val == null || Number(val) <= 0)) continue;
      clean[k] = val;
    }
    if (Object.keys(clean).length === 0) return;

    const { error } = await supabase
      .from('trade_files').update(clean).eq('id', id);
    if (error) throw new Error(dbErrorMessage(error));

    // Parti miktarı değişirse ana dosyanın teslim toplamını veritabanı trigger'ı
    // (fn_update_parent_delivered_admt, migration 088) yeniden hesaplar.

    if (!propagate) return;
    for (const [k, v] of Object.entries(clean)) {
      if (v == null || !(ORDER_INFO_TEXT_FIELDS as readonly string[]).includes(k)) continue;
      // Parti dosyalarında alan boşsa (NULL veya '') doldur
      const { error: pErr } = await supabase
        .from('trade_files')
        .update({ [k]: v })
        .eq('parent_file_id', id)
        .is('deleted_at', null)
        .or(`${k}.is.null,${k}.eq.`);
      if (pErr) throw new Error(dbErrorMessage(pErr));
    }
  },

  async updatePnl(
    id: string,
    pnlData: TradeFile['pnl_data'],
  ): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .update({ pnl_data: pnlData })
      .eq('id', id);

    if (error) throw new Error(dbErrorMessage(error));
  },

  /** Soft-delete — çöp kutusuna taşı */
  async delete(id: string): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw new Error(dbErrorMessage(error));
  },

  /** Geri yükle — çöp kutusundan çıkar */
  async restore(id: string): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .update({ deleted_at: null })
      .eq('id', id);
    if (error) throw new Error(dbErrorMessage(error));
  },

  /**
   * Dosyaya bağlı, çöpte olmayan belge / işlem sayıları — silme diyaloğu
   * "belgeler ne olsun?" seçimini gerçek veriye göre göstersin diye.
   */
  async countLinkedDocuments(id: string): Promise<{
    proformas: number; invoices: number; packingLists: number; transactions: number;
  }> {
    const count = async (table: 'proformas' | 'invoices' | 'packing_lists' | 'transactions') => {
      const { count: n, error } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq('trade_file_id', id)
        .is('deleted_at', null);
      if (error) throw new Error(dbErrorMessage(error));
      return n ?? 0;
    };
    const [proformas, invoices, packingLists, transactions] = await Promise.all([
      count('proformas'), count('invoices'), count('packing_lists'), count('transactions'),
    ]);
    return { proformas, invoices, packingLists, transactions };
  },

  /**
   * Kalıcı sil. Notlar, ekler, tedarikçiler, nakliye planı ve yükümlülükler dosyayla silinir;
   * proforma / fatura / ambalaj listesi / işlemler SİLİNMEZ — bağlantıları kopar, çöpte
   * olmayanlar "Eşlenmedi" işaretlenir (095).
   */
  async hardDelete(id: string): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .delete()
      .eq('id', id);
    if (error) throw new Error(dbErrorMessage(error));
  },

  /**
   * Soft-delete with document choice.
   * keepDocuments=false → dosya + tüm belgeler çöp kutusuna atılır
   * keepDocuments=true  → sadece dosya çöp kutusuna atılır, belgeler "Eşlenmedi" olarak işaretlenir
   */
  async deleteWithChoice(id: string, keepDocuments: boolean): Promise<void> {
    // Tek işlem: bir adım hata verirse hiçbiri uygulanmaz (095: delete_trade_file_with_choice RPC)
    const { error } = await supabase.rpc('delete_trade_file_with_choice', {
      p_id: id,
      p_keep_documents: keepDocuments,
    });
    if (error) throw new Error(dbErrorMessage(error));
  },

  /** Çöp kutusundaki dosyaları listele */
  async listDeleted(): Promise<TradeFile[]> {
    const { data, error } = await supabase
      .from('trade_files')
      .select(FILE_SELECT)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false });
    if (error) throw new Error(dbErrorMessage(error));
    return data as unknown as TradeFile[];
  },

  async noteDelay(id: string, data: { revised_eta: string; delay_notes?: string }): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .update({ revised_eta: data.revised_eta, delay_notes: data.delay_notes ?? null })
      .eq('id', id);
    if (error) throw new Error(dbErrorMessage(error));
  },

  async countByCustomer(customerId: string): Promise<number> {
    const { count, error } = await supabase
      .from('trade_files')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', customerId);
    if (error) throw new Error(dbErrorMessage(error));
    return count ?? 0;
  },

  async updateFileNo(id: string, fileNo: string): Promise<void> {
    const { error } = await supabase
      .from('trade_files')
      .update({ file_no: fileNo })
      .eq('id', id);
    if (error) throw error;
  },

  async countByCustomerPrefix(prefix: string): Promise<number> {
    const { count, error } = await supabase
      .from('trade_files')
      .select('*', { count: 'exact', head: true })
      .like('file_no', `%${prefix}%`);

    if (error) throw new Error(dbErrorMessage(error));
    return count ?? 0;
  },

  async updateSaleDetails(
    id: string,
    input: SaleConversionFormData,
  ): Promise<TradeFile> {
    const { data, error } = await supabase
      .from('trade_files')
      .update({
        supplier_id: input.supplier_id,
        selling_price: input.selling_price,
        purchase_price: input.purchase_price,
        freight_cost: input.freight_cost,
        freight_currency: input.freight_currency,
        port_of_loading: input.port_of_loading,
        port_of_discharge: input.port_of_discharge,
        incoterms: input.incoterms,
        currency: input.sale_currency,         // backward compat
        purchase_currency: input.purchase_currency,
        sale_currency: input.sale_currency,
        payment_terms: input.payment_terms,
        advance_rate: input.advance_rate,
        purchase_advance_rate: input.purchase_advance_rate ?? 0,
        transport_mode: input.transport_mode,
        eta: input.eta || null,
        vessel_name: input.vessel_name || null,
        proforma_ref: input.proforma_ref || null,
        register_no: input.register_no || null,
      })
      .eq('id', id)
      .select(MUTATION_SELECT)
      .single();

    if (error) throw new Error(dbErrorMessage(error));
    if (input.suppliers?.length) {
      await this.syncSuppliers(id, input.suppliers);
    }
    return data as TradeFile;
  },

  async updateFileInfo(id: string, input: NewTradeFileFormData): Promise<TradeFile> {
    const { data, error } = await supabase
      .from('trade_files')
      .update({
        file_date: input.file_date,
        customer_id: input.customer_id,
        product_id: input.product_id,
        tonnage_mt: input.tonnage_mt,
        customer_ref: input.customer_ref,
        notes: input.notes,
      })
      .eq('id', id)
      .select(MUTATION_SELECT)
      .single();

    if (error) throw new Error(dbErrorMessage(error));
    return data as TradeFile;
  },

  async changeStatus(id: string, newStatus: TradeFileStatus, cancelReason?: string): Promise<TradeFile> {
    const patch: Record<string, unknown> = { status: newStatus };
    if (newStatus === 'cancelled' && cancelReason !== undefined) {
      patch.cancel_reason = cancelReason || null;
    }
    const { data, error } = await supabase
      .from('trade_files')
      .update(patch)
      .eq('id', id)
      .select('id, file_no, status, parent_file_id')
      .single();

    if (error) throw new Error(dbErrorMessage(error));

    // Parti durumu değişince ana dosyanın delivered_admt'si veritabanı trigger'ı ile
    // (fn_update_parent_delivered_admt, migration 088) yeniden hesaplanır.

    return data as TradeFile;
  },
};
