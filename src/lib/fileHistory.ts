// Sipariş dosyası olay geçmişi — trade_file_history RPC (migration 098) sonucunu
// okunabilir satırlara çevirir. Saf fonksiyonlar (test edilebilir); arayüz ayrı.

export interface FileHistoryEntry {
  id: string;
  created_at: string;
  action: 'create' | 'update' | 'delete' | string;
  entity: 'trade_files' | 'invoices' | 'proformas' | 'packing_lists' | 'transactions' | string;
  doc_no: string | null;
  user_name: string | null;
  /** Yalnız dosya güncellemelerinde: { alan: [eski, yeni] } */
  changes: Record<string, [unknown, unknown]> | null;
}

export type HistoryTone = 'green' | 'blue' | 'teal' | 'amber' | 'gray' | 'red';

export interface HistoryChange { field: string; label: string; from: string; to: string }

export interface DescribedEntry {
  title: string;
  tone: HistoryTone;
  changes: HistoryChange[];
}

const STATUS_TR: Record<string, string> = {
  request: 'Talep', sale: 'Satış', delivery: 'Teslimat', completed: 'Tamamlandı', cancelled: 'İptal',
};
const STATUS_EVENT: Record<string, { title: string; tone: HistoryTone }> = {
  sale:      { title: 'Satışa çevrildi',     tone: 'blue' },
  delivery:  { title: 'Teslimata geçti',     tone: 'teal' },
  completed: { title: 'Tamamlandı',          tone: 'green' },
  cancelled: { title: 'İptal edildi',        tone: 'gray' },
  request:   { title: 'Talebe döndürüldü',   tone: 'amber' },
};
const TRANSPORT_TR: Record<string, string> = { truck: 'Kara (Tır)', railway: 'Demiryolu', sea: 'Deniz' };

const ENTITY_TR: Record<string, string> = {
  invoices: 'Fatura', proformas: 'Proforma', packing_lists: 'Ambalaj listesi', transactions: 'Mali işlem',
};

/** Dosya alanları için Türkçe etiket. Bilinmeyen alan adı olduğu gibi gösterilir. */
export const HISTORY_FIELD_LABELS: Record<string, string> = {
  status: 'Durum', file_no: 'Dosya No', file_date: 'Dosya Tarihi', customer_id: 'Müşteri', product_id: 'Ürün',
  supplier_id: 'Tedarikçi', tonnage_mt: 'Sipariş Miktarı', delivered_admt: 'Teslim Miktarı',
  selling_price: 'Satış Fiyatı', purchase_price: 'Alış Fiyatı', freight_cost: 'Navlun',
  currency: 'Para Birimi', sale_currency: 'Satış Para Birimi', purchase_currency: 'Alış Para Birimi',
  freight_currency: 'Navlun Para Birimi', advance_rate: 'Peşinat Oranı (%)', purchase_advance_rate: 'Alış Peşinat Oranı (%)',
  payment_terms: 'Ödeme Şartı', incoterms: 'Teslim Koşulları', transport_mode: 'Yükleme Türü',
  port_of_loading: 'Yükleme Limanı', port_of_discharge: 'Boşaltma Limanı', eta: 'Tahmini Varış', etd: 'ETD',
  revised_eta: 'Revize Varış', delay_notes: 'Gecikme Notu', arrival_date: 'Varış', vessel_name: 'Gemi / Araç',
  bl_number: 'Konşimento No', septi_ref: 'SEPTİ / CB No', insurance_tr: 'Sigorta (TR)', insurance_ir: 'Sigorta (IR)',
  proforma_ref: 'Proforma Ref.', customer_ref: 'Müşteri Ref.', register_no: 'Tescil No',
  gross_weight_kg: 'Brüt (KG)', net_weight_kg: 'Net (KG)', packages: 'Paket Sayısı',
  count_unit: 'Sayım Birimi', qty_unit: 'Miktar Birimi', notes: 'Notlar', cancel_reason: 'İptal Nedeni',
  deleted_at: 'Çöp kutusu', parent_file_id: 'Ana Dosya', batch_no: 'Parti No', warehouse_id: 'Depo',
  dropbox_folder_url: 'Dropbox Klasörü', dropbox_folder_path: 'Dropbox Yolu', pnl_data: 'Kâr/Zarar Tablosu',
  booking_no: 'Booking No', voyage_no: 'Sefer No', carrier_name: 'Taşıyıcı Hat', shipped_on_board_date: 'Gemiye Yükleme',
  quantity_tolerance_pct: 'Miktar Toleransı (±%)', forwarder_name: 'Forwarder',
  lc_number: 'Akreditif No', lc_amount: 'Akreditif Tutarı', lc_expiry_date: 'Akreditif Son Geçerlilik',
  lc_latest_shipment_date: 'Son Yükleme Tarihi', free_days: 'Serbest Gün', demurrage_rate: 'Günlük Demuraj',
};

// Değeri gösterilmeyen (yalnız "değişti" denen) alanlar: kimlikler, bağlantılar, büyük JSON
const OPAQUE = /(_id|_url|_path)$/;
// Gösterilmeyen alanlar: sistem/teknik
const HIDDEN = new Set(['is_orphaned', 'search_vector', 'created_by']);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

/** Tek bir değeri kısa metne çevir. */
export function formatHistoryValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (field === 'status') return STATUS_TR[String(v)] ?? String(v);
  if (field === 'transport_mode') return TRANSPORT_TR[String(v)] ?? String(v);
  if (field === 'deleted_at') return 'Çöpte';
  if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
  if (typeof v === 'number') return v.toLocaleString('en-US', { maximumFractionDigits: 3 });
  const s = String(v);
  if (ISO_DATE.test(s) || /^\d{4}-\d{2}-\d{2}T/.test(s)) return fmtDate(s);
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
}

function describeChanges(changes: FileHistoryEntry['changes']): HistoryChange[] {
  if (!changes) return [];
  const out: HistoryChange[] = [];
  for (const [field, pair] of Object.entries(changes)) {
    if (HIDDEN.has(field) || !Array.isArray(pair)) continue;
    const [from, to] = pair;
    const label = HISTORY_FIELD_LABELS[field] ?? field;
    if (OPAQUE.test(field) || from === '…' || to === '…') {
      out.push({ field, label, from: '', to: to == null || to === '' ? 'kaldırıldı' : 'değişti' });
    } else if (field === 'deleted_at') {
      out.push({ field, label, from: '', to: to ? 'çöp kutusuna taşındı' : 'geri alındı' });
    } else {
      out.push({ field, label, from: formatHistoryValue(field, from), to: formatHistoryValue(field, to) });
    }
  }
  // Durum her zaman başta
  return out.sort((a, b) => (a.field === 'status' ? -1 : b.field === 'status' ? 1 : 0));
}

export function describeHistoryEntry(e: FileHistoryEntry): DescribedEntry {
  if (e.entity !== 'trade_files') {
    const what = ENTITY_TR[e.entity] ?? e.entity;
    const no = e.doc_no ? ` ${e.doc_no}` : '';
    if (e.action === 'create') return { title: `${what}${no} oluşturuldu`, tone: 'green', changes: [] };
    if (e.action === 'delete') return { title: `${what}${no} silindi`, tone: 'red', changes: [] };
    return { title: `${what}${no} güncellendi`, tone: 'gray', changes: [] };
  }
  if (e.action === 'create') return { title: 'Dosya oluşturuldu', tone: 'green', changes: [] };
  if (e.action === 'delete') return { title: 'Dosya kalıcı silindi', tone: 'red', changes: [] };

  const changes = describeChanges(e.changes);
  const newStatus = e.changes?.status?.[1];
  if (typeof newStatus === 'string' && STATUS_EVENT[newStatus]) {
    return { ...STATUS_EVENT[newStatus], changes };
  }
  if (e.changes && 'deleted_at' in e.changes) {
    return e.changes.deleted_at[1]
      ? { title: 'Çöp kutusuna taşındı', tone: 'red', changes }
      : { title: 'Çöp kutusundan geri alındı', tone: 'green', changes };
  }
  const delivery = ['delivered_admt', 'arrival_date', 'bl_number', 'gross_weight_kg', 'net_weight_kg', 'packages'];
  if (changes.length > 0 && changes.every(c => delivery.includes(c.field))) {
    return { title: 'Teslimat bilgisi güncellendi', tone: 'teal', changes };
  }
  return { title: 'Düzenlendi', tone: 'blue', changes };
}
