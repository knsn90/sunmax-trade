/**
 * Esenkim Faz 5 — Gelen belge girişi: belge türleri, AI çıktı şeması, "Sistemde / Belgede / Uygula?"
 * fark tablosu ve beklenen belge seti. Saf fonksiyonlar (test edilebilir); servis docIntakeService.ts.
 */
import { normalizeContainerNo, formatContainerNo } from './containerNo';

export const DOC_KINDS = [
  'seaway_bill', 'bill_of_lading', 'payment_receipt', 'loading_photo', 'supplier_coa',
  'customs_declaration', 'freight_invoice', 'insurance_policy', 'certificate_of_origin',
  'weighbridge_ticket', 'other',
] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  seaway_bill: 'Seaway Bill',
  bill_of_lading: 'Konşimento (B/L)',
  payment_receipt: 'Dekont',
  loading_photo: 'Yükleme fotoğrafı',
  supplier_coa: 'Üretici analiz sertifikası',
  customs_declaration: 'Gümrük beyannamesi',
  freight_invoice: 'Navlun faturası',
  insurance_policy: 'Sigorta poliçesi',
  certificate_of_origin: 'Menşe şahadetnamesi',
  weighbridge_ticket: 'Kantar fişi',
  other: 'Diğer',
};

export interface ExtractedContainer {
  container_no: string | null;
  seal_no: string | null;
  type: string | null;
  packages: number | null;
  net_kg: number | null;
  gross_kg: number | null;
}

/** AI'ın döndürdüğü düz alan seti — belge türüne göre ilgisiz alanlar null */
export interface DocExtraction {
  doc_kind: DocKind;
  confidence: number;
  summary: string;
  // Konşimento / SWB
  bl_number: string | null;
  shipped_on_board_date: string | null;
  vessel_name: string | null;
  voyage_no: string | null;
  booking_no: string | null;
  carrier_name: string | null;
  port_of_loading: string | null;
  port_of_discharge: string | null;
  freight_terms: string | null;
  containers: ExtractedContainer[];
  // Dekont
  amount: number | null;
  currency: string | null;
  payment_date: string | null;
  reference: string | null;
  sender: string | null;
  bank_charge: number | null;
  bank_charge_currency: string | null;
  // Fotoğraf
  photo_container_no: string | null;
  photo_truck_plate: string | null;
  photo_taken_at: string | null;
  // Genel
  document_no: string | null;
  document_date: string | null;
  batch_no: string | null;
}

const S = { anyOf: [{ type: 'string' }, { type: 'null' }] } as const;
const N = { anyOf: [{ type: 'number' }, { type: 'null' }] } as const;

/** Structured outputs (output_config.format) şeması */
export const EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'doc_kind', 'confidence', 'summary', 'bl_number', 'shipped_on_board_date', 'vessel_name', 'voyage_no',
    'booking_no', 'carrier_name', 'port_of_loading', 'port_of_discharge', 'freight_terms', 'containers',
    'amount', 'currency', 'payment_date', 'reference', 'sender', 'bank_charge', 'bank_charge_currency',
    'photo_container_no', 'photo_truck_plate', 'photo_taken_at', 'document_no', 'document_date', 'batch_no',
  ],
  properties: {
    doc_kind: { type: 'string', enum: [...DOC_KINDS] },
    confidence: { type: 'number' },
    summary: { type: 'string' },
    bl_number: S, shipped_on_board_date: S, vessel_name: S, voyage_no: S, booking_no: S, carrier_name: S,
    port_of_loading: S, port_of_discharge: S, freight_terms: S,
    containers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['container_no', 'seal_no', 'type', 'packages', 'net_kg', 'gross_kg'],
        properties: { container_no: S, seal_no: S, type: S, packages: N, net_kg: N, gross_kg: N },
      },
    },
    amount: N, currency: S, payment_date: S, reference: S, sender: S, bank_charge: N, bank_charge_currency: S,
    photo_container_no: S, photo_truck_plate: S, photo_taken_at: S,
    document_no: S, document_date: S, batch_no: S,
  },
} as const;

export function extractionPrompt(ctx: { fileNo: string; customer: string; containers: string[]; expectedAmount?: string }): string {
  return `You read incoming export shipping and payment documents for a Turkish chemical exporter (ESENKIM) and extract structured data.

Context of the order this document was uploaded to:
- Order: ${ctx.fileNo}, buyer: ${ctx.customer}
- Containers already recorded: ${ctx.containers.length ? ctx.containers.join(', ') : '(none)'}
${ctx.expectedAmount ? `- Open payment amounts: ${ctx.expectedAmount}\n` : ''}
Rules:
- doc_kind: seaway_bill (non-negotiable sea waybill), bill_of_lading, payment_receipt (bank transfer advice / SWIFT / dekont), loading_photo (photo of a container or truck being loaded), supplier_coa (producer analysis certificate), customs_declaration, freight_invoice, insurance_policy, certificate_of_origin, weighbridge_ticket, other.
- Dates as YYYY-MM-DD. For B/L or SWB, shipped_on_board_date is the "shipped on board" / "laden on board" date, not the issue date.
- Container numbers as 4 letters + 7 digits without spaces or dashes (e.g. TEMU8805666). Weights in kg as numbers.
- freight_terms: "prepaid" or "collect" if stated.
- For payment receipts: amount and currency credited to the beneficiary, value/payment date, the payment reference or remittance info (e.g. invoice/PO number), the ordering customer as sender, and any charge shown with its currency.
- For photos: read the container number painted on the container and the truck licence plate if visible.
- Use null for anything not present. Never guess numbers. confidence is 0..1 for the doc_kind and key fields.
- summary: one short sentence in Turkish describing the document.`;
}

// ─── Fark tablosu ────────────────────────────────────────────────────────────

export type FileFieldKey =
  | 'bl_number' | 'shipped_on_board_date' | 'vessel_name' | 'voyage_no' | 'booking_no'
  | 'carrier_name' | 'port_of_loading' | 'port_of_discharge';

export const FILE_FIELD_LABEL: Record<FileFieldKey, string> = {
  bl_number: 'B/L / SWB No',
  shipped_on_board_date: 'Gemiye yükleme tarihi',
  vessel_name: 'Gemi',
  voyage_no: 'Sefer no',
  booking_no: 'Booking no',
  carrier_name: 'Taşıyıcı / hat',
  port_of_loading: 'Yükleme limanı',
  port_of_discharge: 'Tahliye limanı',
};

export interface DiffRow {
  id: string;
  target: { kind: 'file'; field: FileFieldKey } | { kind: 'plate'; plateId: string; field: 'seal_no' | 'gross_weight_kg' | 'truck_plate' | 'container_type' };
  label: string;
  current: string;
  incoming: string;
  /** İkisi de dolu ve farklı */
  conflict: boolean;
  /** Varsayılan seçim: sistem boşsa uygula, çelişkide kullanıcı seçer */
  apply: boolean;
  value: string | number;
}

export interface DiffNote { level: 'warn' | 'info'; text: string }

export interface DiffPlate {
  id: string;
  plate_no: string;
  seal_no?: string | null;
  gross_weight_kg?: number | null;
  truck_plate?: string | null;
  container_type?: string | null;
}

const normText = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const isEmpty = (v: unknown) => v == null || String(v).trim() === '';

export function buildDiff(
  file: Partial<Record<FileFieldKey | 'etd', string | null>>,
  plates: DiffPlate[],
  x: DocExtraction,
): { rows: DiffRow[]; notes: DiffNote[] } {
  const rows: DiffRow[] = [];
  const notes: DiffNote[] = [];

  if (x.doc_kind === 'seaway_bill' || x.doc_kind === 'bill_of_lading') {
    (Object.keys(FILE_FIELD_LABEL) as FileFieldKey[]).forEach(f => {
      const inc = x[f];
      if (isEmpty(inc)) return;
      const cur = file[f] ?? '';
      const same = f === 'shipped_on_board_date' ? String(cur).slice(0, 10) === String(inc).slice(0, 10) : normText(cur) === normText(inc);
      if (same) return;
      const conflict = !isEmpty(cur);
      rows.push({ id: `file:${f}`, target: { kind: 'file', field: f }, label: FILE_FIELD_LABEL[f], current: String(cur ?? ''), incoming: String(inc), conflict, apply: !conflict, value: String(inc) });
    });

    if (x.shipped_on_board_date && file.etd && x.shipped_on_board_date.slice(0, 10) !== String(file.etd).slice(0, 10)) {
      notes.push({ level: 'warn', text: `ETD ${dmy(file.etd)} girilmiş, belgeye göre gemiye yükleme ${dmy(x.shipped_on_board_date)}.` });
    }
    if (x.freight_terms && /collect/i.test(x.freight_terms)) {
      notes.push({ level: 'warn', text: 'Navlun "collect" (varışta ödenecek) görünüyor — CIF/CFR satışta kontrol edin.' });
    }

    const byNo = new Map(plates.map(p => [normalizeContainerNo(p.plate_no), p]));
    const seen = new Set<string>();
    for (const c of x.containers ?? []) {
      const no = normalizeContainerNo(c.container_no ?? '');
      if (!no) continue;
      seen.add(no);
      const p = byNo.get(no);
      if (!p) { notes.push({ level: 'warn', text: `Belgedeki ${formatContainerNo(no)} konteyneri sistemde yok.` }); continue; }
      if (c.seal_no && normText(c.seal_no) !== normText(p.seal_no)) {
        const conflict = !isEmpty(p.seal_no);
        rows.push({ id: `plate:${p.id}:seal`, target: { kind: 'plate', plateId: p.id, field: 'seal_no' }, label: `${formatContainerNo(no)} mühür`, current: p.seal_no ?? '', incoming: c.seal_no, conflict, apply: !conflict, value: c.seal_no });
      }
      if (c.type && !p.container_type) {
        rows.push({ id: `plate:${p.id}:type`, target: { kind: 'plate', plateId: p.id, field: 'container_type' }, label: `${formatContainerNo(no)} tip`, current: '', incoming: c.type, conflict: false, apply: true, value: c.type });
      }
      if (c.gross_kg && Math.abs((Number(p.gross_weight_kg) || 0) - c.gross_kg) > 1) {
        const conflict = !!Number(p.gross_weight_kg);
        rows.push({ id: `plate:${p.id}:gross`, target: { kind: 'plate', plateId: p.id, field: 'gross_weight_kg' }, label: `${formatContainerNo(no)} brüt (kg)`, current: p.gross_weight_kg ? String(p.gross_weight_kg) : '', incoming: String(c.gross_kg), conflict, apply: !conflict, value: c.gross_kg });
      }
    }
    for (const [no] of byNo) {
      if (no && (x.containers ?? []).length && !seen.has(no)) notes.push({ level: 'warn', text: `Sistemdeki ${formatContainerNo(no)} belgede geçmiyor.` });
    }
  }

  if (x.doc_kind === 'loading_photo') {
    const no = normalizeContainerNo(x.photo_container_no ?? '');
    const p = no ? plates.find(pl => normalizeContainerNo(pl.plate_no) === no) : undefined;
    if (no && !p) notes.push({ level: 'warn', text: `Fotoğraftaki ${formatContainerNo(no)} konteyneri sistemde yok.` });
    if (p && x.photo_truck_plate && normText(x.photo_truck_plate) !== normText(p.truck_plate)) {
      const conflict = !isEmpty(p.truck_plate);
      rows.push({ id: `plate:${p.id}:truck`, target: { kind: 'plate', plateId: p.id, field: 'truck_plate' }, label: `${formatContainerNo(no)} çekici plaka`, current: p.truck_plate ?? '', incoming: x.photo_truck_plate, conflict, apply: !conflict, value: x.photo_truck_plate });
    }
    if (p) notes.push({ level: 'info', text: `Fotoğraf ${formatContainerNo(no)} konteynerine ait${x.photo_taken_at ? ` · çekim ${dmy(x.photo_taken_at)}` : ''}.` });
  }

  return { rows, notes };
}

const dmy = (iso: string | null | undefined) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d && m && y ? `${d}.${m}.${y}` : String(iso);
};

// ─── Beklenen belge seti ─────────────────────────────────────────────────────

export interface ExpectedDoc { key: string; label: string; done: boolean; hint?: string }

export interface ExpectedDocsInput {
  incoterms: string | null | undefined;
  transportMode: string | null | undefined;
  hasProforma: boolean;
  hasCommercialInvoice: boolean;
  hasPackingList: boolean;
  hasQualityCert: boolean;
  advanceDue: boolean;
  advancePaid: boolean;
  balancePaid: boolean;
  kinds: Set<string>;
}

export function expectedDocs(i: ExpectedDocsInput): ExpectedDoc[] {
  const inc = (i.incoterms ?? '').toUpperCase();
  const sea = (i.transportMode ?? 'sea') === 'sea';
  const has = (k: DocKind) => i.kinds.has(k);
  const list: ExpectedDoc[] = [
    { key: 'proforma', label: 'Proforma', done: i.hasProforma },
    { key: 'ci', label: 'Commercial Invoice', done: i.hasCommercialInvoice },
    { key: 'pl', label: 'Packing List', done: i.hasPackingList },
    { key: 'coa', label: 'Kalite sertifikası', done: i.hasQualityCert },
    { key: 'coo', label: 'Menşe şahadetnamesi', done: has('certificate_of_origin') },
    ...(sea ? [{ key: 'bl', label: 'B/L / Seaway Bill', done: has('seaway_bill') || has('bill_of_lading') }] : []),
    ...(['CIF', 'CIP'].includes(inc) ? [{ key: 'ins', label: 'Sigorta poliçesi', done: has('insurance_policy') }] : []),
    { key: 'customs', label: 'Gümrük beyannamesi', done: has('customs_declaration') },
    { key: 'weigh', label: 'Kantar fişi', done: has('weighbridge_ticket') },
    ...(i.advanceDue ? [{ key: 'adv', label: 'Peşin dekontu', done: i.advancePaid }] : []),
    { key: 'bal', label: i.advanceDue ? 'Bakiye dekontu' : 'Tahsilat dekontu', done: i.balancePaid },
    ...(['CIF', 'CFR', 'CIP', 'CPT'].includes(inc) ? [{ key: 'freight', label: 'Navlun faturası', done: has('freight_invoice') }] : []),
  ];
  return list;
}
