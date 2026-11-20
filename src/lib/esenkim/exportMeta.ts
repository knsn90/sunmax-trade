/**
 * Esenkim (export_container) belge anlık kopyası — invoices.export_meta / packing_lists.export_meta.
 *
 * Belge oluşturulduğu andaki taraf, sevkiyat, konteyner, banka ve not bilgilerini saklar; böylece
 * yazdırma kodu dosyaya ihtiyaç duymaz ve dosya sonradan değişse de kesilmiş belge değişmez.
 * Sayısal alanlar (miktar, fiyat, tutar, belge no/tarih) belgenin KENDİ kolonlarından okunur —
 * InvoiceModal'da yapılan düzeltmeler çıktıya yansır.
 */
import type { TradeFile, CompanySettings, BankAccount, Customer } from '@/types/database';
import type { TransportPlate } from '@/services/transportService';
import { formatContainerNo, summarizeEquipment } from './containerNo';

export interface ExportParty {
  name: string;
  lines: string[];        // adres satırları
  attn?: string;
  tel?: string;
  email?: string;
  website?: string;
}

export interface ExportContainer {
  container_no: string;
  seal_no: string;
  type: string;
  truck_plate: string;
  packages: number;
  net_kg: number;
  tare_kg: number;
  gross_kg: number;
}

export interface ExportBank {
  holder: string;
  currency: string;
  iban: string;
  swift: string;
  bank_name: string;
  bank_address: string;
  branch_name: string;
  branch_address: string;
}

export interface ExportMeta {
  version: 1;
  seller: ExportParty;
  consignee: ExportParty;
  buyer_commercial_id: string;
  country_of_beneficiary: string;
  partial_shipment: 'allowed' | 'not';
  transport_means: string;          // By Sea (Container)
  port_of_loading: string;
  port_of_discharge: string;
  final_delivery: string;
  country_of_origin: string;
  country_of_destination: string;
  terms_of_delivery: string;        // CIF JEDDAH, SAUDI ARABIA (Incoterms 2020)
  payment_terms: string;
  place_of_payment: string;
  vessel: string;
  voyage: string;
  etd: string | null;               // ISO tarih
  etd_place: string;                // Mersin
  booking_no: string;
  transshipment: string;
  insurance: string;
  equipment: string;
  goods_description: string;
  packing_description: string;
  hs_code: string;
  containers: ExportContainer[];
  /** Numarasız not satırları; "Total amount in words" yazdırma anında eklenir */
  notes: string[];
  discount: string;                 // N/A
  freight_charges: string;          // Included (CIF)
  other_charges: string;            // N/A
  signatory: string;
  place_of_issue: string;           // Istanbul, TURKEY
  bank: ExportBank | null;
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s,/(-])(\p{L})/gu, (_m, p, c) => p + c.toUpperCase());

/** "MERSIN, TURKEY" / "Mersin" → "Mersin" */
const cityOf = (port: string) => titleCase((port.split(',')[0] ?? '').trim());

function grossOf(p: TransportPlate): number {
  return Number(p.gross_weight_kg) || ((Number(p.net_weight_kg) || 0) + (Number(p.tare_kg) || 0));
}

export function platesToContainers(plates: TransportPlate[]): ExportContainer[] {
  return plates
    .filter(p => p.plate_status !== 'cancelled')
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map(p => ({
      container_no: formatContainerNo(p.plate_status === 'changed' && p.replacement_plate ? p.replacement_plate : p.plate_no),
      seal_no: p.seal_no ?? '',
      type: p.container_type ?? '',
      truck_plate: p.truck_plate ?? '',
      packages: Number(p.reels) || 0,
      net_kg: Number(p.net_weight_kg) || 0,
      tare_kg: Number(p.tare_kg) || 0,
      gross_kg: grossOf(p),
    }));
}

/** Fatura para birimine uyan banka hesabı: önce aynı para birimi, sonra IBAN'ı olan, sonra varsayılan. */
export function pickBankForCurrency(banks: BankAccount[], currency: string): BankAccount | null {
  const ibanFor = (b: BankAccount) => (currency === 'EUR' ? b.iban_eur : b.iban_usd) || '';
  return banks.find(b => b.currency === currency && ibanFor(b))
    ?? banks.find(b => ibanFor(b))
    ?? banks.find(b => b.is_default)
    ?? banks[0]
    ?? null;
}

function bankSnapshot(b: BankAccount | null, currency: string): ExportBank | null {
  if (!b) return null;
  return {
    holder: b.account_name ?? '',
    currency,
    iban: (currency === 'EUR' ? b.iban_eur : b.iban_usd) || b.iban_eur || b.iban_usd || '',
    swift: b.swift_bic ?? '',
    bank_name: b.bank_name ?? '',
    bank_address: b.bank_address ?? '',
    branch_name: b.branch_name ?? '',
    branch_address: b.branch_address ?? '',
  };
}

function consigneeOf(c: Customer | null | undefined): ExportParty {
  if (!c) return { name: '', lines: [] };
  const cityCountry = [c.city, c.country].filter(Boolean).join(' / ').toUpperCase();
  return {
    name: (c.name ?? '').toUpperCase(),
    lines: [c.address, cityCountry].filter(Boolean) as string[],
    attn: c.contact_person ?? undefined,
    tel: c.contact_phone || undefined,
    email: c.contact_email || undefined,
  };
}

function sellerOf(s: CompanySettings | undefined): ExportParty {
  return {
    name: (s?.company_name ?? '').toUpperCase(),
    lines: [s?.address_line1, s?.address_line2].filter(Boolean) as string[],
    tel: s?.phone || undefined,
    email: s?.email || undefined,
    website: s?.website || undefined,
  };
}

function freightText(incoterms: string): string {
  const t = incoterms.toUpperCase();
  if (['CIF', 'CIP'].includes(t)) return `Included (${t})`;
  if (['CFR', 'CPT'].includes(t)) return `Freight included (${t})`;
  return 'N/A';
}

export interface BuildExportMetaInput {
  file: TradeFile;
  settings: CompanySettings | undefined;
  customer: Customer | null;
  banks: BankAccount[];
  plates: TransportPlate[];
  currency: string;
}

export function buildExportMeta({ file, settings, customer, banks, plates, currency }: BuildExportMetaInput): ExportMeta {
  const incoterms = (file.incoterms ?? settings?.default_incoterms ?? '').trim().toUpperCase();
  const pol = file.port_of_loading ?? settings?.default_port_of_loading ?? '';
  const pod = file.port_of_discharge ?? '';
  const containers = platesToContainers(plates);
  const hs = file.product?.hs_code ?? '';
  const paymentTerms = file.payment_terms ?? settings?.payment_terms ?? '';
  const packing = file.packing_description ?? '';
  const isBigBag = /big ?bag|jumbo/i.test(packing);
  const podUpper = pod.toUpperCase();

  const notes = [
    `Individual ${isBigBag ? 'big bag' : 'package'} weights may vary. The weights stated above are based on the certified weighbridge tickets taken at the time of loading.`,
    'The following documents are provided: Commercial Invoice / Packing List / Certificate of Origin / Certificate of Analysis.',
    ...(hs ? [`HS Code: ${hs}`] : []),
    ...(paymentTerms ? [`Payment terms: ${paymentTerms}.`.replace(/\.\.$/, '.')] : []),
    ...(['CIF', 'CIP'].includes(incoterms) && pod
      ? [`Freight and insurance are included in the invoice value as per ${incoterms} ${cityOf(pod)} terms.`]
      : ['CFR', 'CPT'].includes(incoterms) && pod
        ? [`Freight is included in the invoice value as per ${incoterms} ${cityOf(pod)} terms.`]
        : []),
  ];

  return {
    version: 1,
    seller: sellerOf(settings),
    consignee: consigneeOf(customer ?? file.customer),
    buyer_commercial_id: file.buyer_commercial_id ?? '',
    country_of_beneficiary: 'Turkey',
    partial_shipment: file.partial_shipment ?? 'allowed',
    transport_means: file.transport_mode === 'truck' ? 'By Road (Truck)'
      : file.transport_mode === 'railway' ? 'By Rail (Wagon)' : 'By Sea (Container)',
    port_of_loading: pol,
    port_of_discharge: pod,
    final_delivery: file.final_delivery ?? pod,
    country_of_origin: file.country_of_origin ?? file.product?.origin_country ?? 'Turkey',
    country_of_destination: titleCase(customer?.country ?? file.customer?.country ?? ''),
    terms_of_delivery: incoterms ? `${incoterms}${podUpper ? ' ' + podUpper : ''} (Incoterms 2020)` : '',
    payment_terms: paymentTerms,
    place_of_payment: file.place_of_payment ?? 'Istanbul, Turkey',
    vessel: file.vessel_name ?? '',
    voyage: file.voyage_no ?? '',
    etd: file.etd ?? null,
    etd_place: cityOf(pol),
    booking_no: file.booking_no ?? '',
    transshipment: file.transshipment ?? '',
    insurance: file.insurance_terms
      ?? (['CIF', 'CIP'].includes(incoterms) ? `Included – arranged by Seller (${incoterms})` : 'By Buyer'),
    equipment: file.equipment || summarizeEquipment(containers.map(c => c.type)),
    goods_description: (file.goods_description ?? file.product?.name ?? '').toUpperCase(),
    packing_description: packing,
    hs_code: hs,
    containers,
    notes,
    discount: 'N/A',
    freight_charges: freightText(incoterms),
    other_charges: 'N/A',
    signatory: settings?.signatory ?? '',
    place_of_issue: 'Istanbul, TURKEY',
    bank: bankSnapshot(pickBankForCurrency(banks, currency), currency),
  };
}
