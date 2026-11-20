/**
 * Esenkim (export_container profili) Commercial Invoice ve Packing List şablonları.
 * Elle hazırlanan ESN-INV / ESN-PL PDF'leriyle birebir düzen (Algharib ESN-2609015-02 referans).
 *
 * SUNPLUS KORUMA: Bu dosya yalnız belge `export_meta` taşıyorsa VE firma profili 'export_container'
 * ise kullanılır (bkz. isEsenkimExportDoc). SUNPLUS belgelerinde export_meta hiç yoktur.
 */
import type { CompanySettings, Invoice, PackingList, PackingListItem } from '@/types/database';
import type { ExportMeta, ExportParty } from '@/lib/esenkim/exportMeta';
import { amountInWords } from '@/lib/esenkim/amountInWords';
import { formatContainerNo, summarizeEquipment } from '@/lib/esenkim/containerNo';
import { buildFullHtml } from '@/lib/printDocument';

const NAVY = '#2f5597';
const TITLE = '#1f3864';
const LIGHT = '#f2f2f2';
const TOTAL_BG = '#dde6f3';
const LINE = '#9aa3ad';

/** Belge Esenkim ihracat şablonuyla mı basılmalı? */
export function isEsenkimExportDoc(doc: { export_meta?: unknown } | null | undefined, settings: CompanySettings | null | undefined): boolean {
  return !!doc?.export_meta && settings?.doc_profile === 'export_container';
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const nl = (s: string) => esc(s).replace(/\n/g, '<br>');
const kg = (n: number) => Math.round(n || 0).toLocaleString('en-US');
const dec = (n: number, d: number) => (n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** 2026-09-24 → 24.09.2026 */
const dmy = (iso: string | null | undefined) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return d && m && y ? `${d}.${m}.${y}` : iso;
};
/** 2026-09-30 → 30 September 2026 */
const longDate = (iso: string | null | undefined) => {
  if (!iso) return '';
  const dt = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(dt.getTime()) ? iso : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** "CIF JEDDAH, SAUDI ARABIA (Incoterms 2020)" → "CIF Jeddah, Saudi Arabia (Incoterms 2020)" */
function softTerms(t: string): string {
  const m = t.match(/^(\S+)\s+(.*?)\s*(\(Incoterms[^)]*\))?$/);
  if (!m) return t;
  const place = m[2].toLowerCase().replace(/(^|[\s,/-])(\p{L})/gu, (_x, p: string, c: string) => p + c.toUpperCase());
  return [m[1], place, m[3]].filter(Boolean).join(' ').replace(' (', ' (');
}

const CSS = `
  .esx { font-family: Helvetica, Arial, sans-serif; font-size: 9px; color: #111; line-height: 1.35; }
  .esx .logo { text-align: center; margin-bottom: 4px; }
  .esx .logo img { max-height: 52px; max-width: 200px; object-fit: contain; }
  .esx .logo .sub { font-size: 7.5px; color: #555; letter-spacing: .5px; margin-top: 2px; }
  .esx h1 { text-align: center; font-size: 21px; font-weight: 400; color: ${TITLE}; margin: 4px 0 8px; letter-spacing: .3px; }
  .esx table { width: 100%; border-collapse: collapse; }
  .esx .box td { border: 1px solid ${LINE}; padding: 3px 6px; vertical-align: top; }
  .esx .grey { background: ${LIGHT}; }
  .esx .grid th { background: ${NAVY}; color: #fff; font-weight: 400; padding: 4px 4px; border: 1px solid ${NAVY}; text-align: center; font-size: 9.5px; }
  .esx .grid td { border: 1px solid ${LINE}; padding: 4px 4px; text-align: center; }
  .esx .grid tr.tot td { background: ${TOTAL_BG}; }
  .esx .kv td { border: 1px solid ${LINE}; padding: 4px 6px; }
  .esx .kv td:first-child { background: ${LIGHT}; width: 22%; }
  .esx .gap { height: 7px; }
  .esx .sign td { vertical-align: top; }
  .esx .footer { text-align: center; margin-top: 12px; border-top: 1.5px solid #3c8dbc; padding-top: 4px; font-size: 9px; color: #333; width: 85%; margin-left: auto; margin-right: auto; }
`;

function partyBlock(label: string, p: ExportParty, opts: { webMail?: boolean } = {}): string {
  const lines = [p.name, ...p.lines].filter(Boolean).map(esc);
  if (opts.webMail && (p.website || p.email)) {
    lines.push(`${p.website ? `Website: ${esc(p.website)}` : ''}${p.website && p.email ? ' ' : ''}${p.email ? `Mail: ${esc(p.email)}` : ''}`);
  } else {
    if (p.attn) lines.push(`Attn: ${esc(p.attn)}`);
    if (p.tel) lines.push(`Tel: ${esc(p.tel)}`);
    if (p.email) lines.push(`Email: ${esc(p.email)}`);
  }
  return `${esc(label)}<br>${lines.join('<br>')}`;
}

function header(settings: CompanySettings, title: string): string {
  const logo = settings.logo_url
    ? `<img src="${settings.logo_url}"><div class="sub">${esc((settings.company_name || '').toUpperCase())}</div>`
    : `<div style="font-size:18px;font-weight:700">${esc(settings.company_name)}</div>`;
  return `<div class="logo">${logo}</div><h1>${esc(title)}</h1>`;
}

function footer(settings: CompanySettings): string {
  const addr = [settings.address_line1, settings.address_line2].filter(Boolean).join(' ').replace(/\s*\/\s*TURKEY$/i, '');
  const web = (settings.website || '').toUpperCase();
  return `<div class="footer">${esc(addr)}<br>${esc(web)}${web && settings.email ? '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;' : ''}${esc(settings.email || '')}</div>`;
}

function signBlock(left: string, m: ExportMeta, dateIso: string, placeLabel: string): string {
  return `
  <table class="box sign" style="margin-top:12px"><tr>
    <td style="width:56%;height:96px;font-size:9px">${left}</td>
    <td style="padding:8px 10px">
      <table style="font-size:9.5px">
        <tr><td style="border:0;padding:3px 0;width:48%">Name of signatory:</td><td style="border:0;padding:3px 0">${esc(m.signatory)}</td></tr>
        <tr><td style="border:0;padding:3px 0">${placeLabel}</td><td style="border:0;padding:3px 0">${esc(m.place_of_issue)}&nbsp;&nbsp;&nbsp;&nbsp;${dmy(dateIso)}</td></tr>
        <tr><td style="border:0;padding:3px 0">Seal and Signature:</td><td style="border:0"></td></tr>
        <tr><td style="border:0;height:22px"></td><td style="border:0;vertical-align:bottom;border-bottom:1px solid #555 !important"></td></tr>
      </table>
    </td>
  </tr></table>`;
}

// ─── Commercial Invoice ──────────────────────────────────────────────────────

export function buildEsenkimInvoiceHtml(inv: Invoice, settings: CompanySettings, isDraft: boolean): string {
  const m = inv.export_meta as ExportMeta;
  const ccy = inv.currency;
  const qty = Number(inv.quantity_admt) || 0;
  const price = Number(inv.unit_price) || 0;
  const total = Number(inv.total) || qty * price;
  const c = m.containers ?? [];
  const totNet = c.reduce((s, r) => s + r.net_kg, 0) || qty * 1000;
  const totGross = c.reduce((s, r) => s + r.gross_kg, 0) || Number(inv.gross_weight_kg) || 0;
  const totPk = c.reduce((s, r) => s + r.packages, 0);
  const equipment = m.equipment || summarizeEquipment(c.map(r => r.type));
  const b = m.bank;

  const notes = [...(m.notes ?? []), `Total amount in words: ${amountInWords(total, ccy)}.`];
  const vesselLines = [
    m.vessel || m.voyage ? `Vessel / Voyage: ${esc([m.vessel, m.voyage].filter(Boolean).join(' / '))}` : '',
    m.etd ? `ETD ${esc(m.etd_place)}: ${esc(longDate(m.etd))}` : '',
    m.booking_no ? `Booking No.: ${esc(m.booking_no)}` : '',
    m.transshipment ? `Transshipment: ${esc(m.transshipment)}` : '',
  ].filter(Boolean).join('<br>');

  const itemDesc = [
    esc(m.goods_description || inv.product_name),
    esc([equipment, m.packing_description.replace(/\s*\([^)]*\)\s*$/, '')].filter(Boolean).join(' - ')),
    m.hs_code ? `HS Code: ${esc(m.hs_code)}` : '',
  ].filter(Boolean).join('<br>');

  const body = `<style>${CSS}</style><div class="esx">
  ${header(settings, 'COMMERCIAL INVOICE')}
  <table class="box">
    <tr>
      <td class="grey" style="width:33.3%">${partyBlock('SELLER / EXPORTER:', { ...m.seller, website: undefined, email: undefined, tel: undefined })}</td>
      <td style="width:33.3%">Invoice No.:<br>${esc(inv.invoice_no)}</td>
      <td>Invoice Date:<br>${dmy(inv.invoice_date)}<br><br>Proforma Invoice No.:<br>${esc(inv.proforma_no ?? '')}</td>
    </tr>
    <tr>
      <td rowspan="2">${partyBlock('SHIPPER (name, address):', m.seller, { webMail: true })}</td>
      <td rowspan="2">${partyBlock('CONSIGNEE (name, address):', m.consignee)}</td>
      <td style="height:36px">Buyer Commercial ID No.:<br>${esc(m.buyer_commercial_id)}</td>
    </tr>
    <tr><td>Country of beneficiary:<br>${esc(m.country_of_beneficiary)}</td></tr>
    <tr><td colspan="3" class="grey">Bankers details:</td></tr>
    <tr><td colspan="3" style="padding:6px">
      ${b ? `<table style="font-size:9.5px">
        <tr><td style="border:0;width:13%;padding:2px 0">Account holder</td><td style="border:0;width:35%;padding:2px 4px">${esc(b.holder)}</td>
            <td style="border:0;width:14%;padding:2px 0">Currency</td><td style="border:0;padding:2px 4px">${esc(b.currency)}</td></tr>
        <tr><td style="border:0;padding:2px 0">IBAN</td><td style="border:0;padding:2px 4px">${esc(b.iban)}</td>
            <td style="border:0;padding:2px 0">SWIFT / BIC Code</td><td style="border:0;padding:2px 4px">${esc(b.swift)}</td></tr>
        <tr><td style="border:0;padding:2px 0">Bank Name</td><td style="border:0;padding:2px 4px">${esc(b.bank_name)}</td>
            <td style="border:0;padding:2px 0">${b.bank_address ? 'Bank Address' : ''}</td><td style="border:0;padding:2px 4px">${esc(b.bank_address)}</td></tr>
        <tr><td style="border:0;padding:2px 0">${b.branch_name ? 'Branch Name' : ''}</td><td style="border:0;padding:2px 4px">${esc(b.branch_name)}</td>
            <td style="border:0;padding:2px 0">${b.branch_address ? 'Branch Address' : ''}</td><td style="border:0;padding:2px 4px">${esc(b.branch_address)}</td></tr>
      </table>` : `<span style="color:#b45309">Banka hesabı tanımlı değil — Ayarlar → Banka Hesapları'ndan ${esc(ccy)} hesabı ekleyin.</span>`}
    </td></tr>
    <tr>
      <td>Partial shipment:<br>( ${m.partial_shipment === 'not' ? 'x' : '&nbsp;'} ) not allowed&nbsp;&nbsp;( ${m.partial_shipment === 'not' ? '&nbsp;' : 'x'} ) allowed</td>
      <td>Terms of delivery:<br>${esc(m.terms_of_delivery)}</td>
      <td>Terms of payment:<br>${nl(m.payment_terms)}</td>
    </tr>
    <tr>
      <td>Transport mode and means:<br>${esc(m.transport_means)}</td>
      <td>Port of loading:<br>${esc(m.port_of_loading)}</td>
      <td>Place of payment:<br>${esc(m.place_of_payment)}</td>
    </tr>
    <tr>
      <td>Port of discharge:<br>${esc(m.port_of_discharge)}</td>
      <td>Final place of delivery:<br>${esc(m.final_delivery)}</td>
      <td>${vesselLines}</td>
    </tr>
    <tr>
      <td>Country of origin:<br>${esc(m.country_of_origin)}</td>
      <td>Country of destination:<br>${esc(m.country_of_destination)}</td>
      <td>Transaction currency:<br>${esc(ccy)}</td>
    </tr>
    <tr><td></td><td></td><td>Insurance:<br>${esc(m.insurance)}</td></tr>
  </table>

  <div class="gap"></div>
  <table class="grid">
    <tr>
      <th style="width:6%">Item</th><th style="width:33%">Item description</th>
      <th>Total net<br>wt (KG)</th><th>Total Gross<br>wt (KG)</th><th>Quantity<br>(MT)</th>
      <th>Price<br>(${esc(ccy)}/MT)</th><th>Amount<br>(${esc(ccy)})</th>
    </tr>
    <tr>
      <td>1</td><td style="text-align:left">${itemDesc}</td>
      <td>${kg(totNet)}</td><td>${kg(totGross)}</td><td>${dec(qty, 3)}</td><td>${dec(price, 2)}</td><td>${dec(total, 2)}</td>
    </tr>
  </table>

  ${c.length ? `<div class="gap"></div>
  <table class="grid">
    <tr><th>Container No.</th><th>Seal No.</th><th>Type</th><th>Packages</th><th>Net Weight (KG)</th><th>Gross Weight (KG)</th></tr>
    ${c.map(r => `<tr><td>${esc(formatContainerNo(r.container_no))}</td><td>${esc(r.seal_no)}</td><td>${esc(r.type)}</td><td>${r.packages}</td><td>${kg(r.net_kg)}</td><td>${kg(r.gross_kg)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="2">TOTAL</td><td>${esc(equipment)}</td><td>${totPk}</td><td>${kg(totNet)}</td><td>${kg(totGross)}</td></tr>
  </table>` : ''}

  <div class="gap"></div>
  <table><tr>
    <td style="vertical-align:top;font-size:9px;padding-right:14px">
      Note:<br>${notes.map((n, i) => `${i + 1}- ${esc(n)}`).join('<br>')}
    </td>
    <td style="width:33%;vertical-align:top">
      <table class="box">
        <tr><td>Total amount:</td><td style="width:18%">${esc(ccy)}</td><td style="text-align:center">${dec(total, 2)}</td></tr>
        <tr><td>Discount:</td><td></td><td style="text-align:center">${esc(m.discount)}</td></tr>
        <tr><td>Freight Charges:</td><td></td><td style="text-align:center">${esc(m.freight_charges)}</td></tr>
        <tr><td>Other Charges:</td><td></td><td style="text-align:center">${esc(m.other_charges)}</td></tr>
        <tr class="grey"><td>Total Amount:</td><td>${esc(ccy)}</td><td style="text-align:center">${dec(total, 2)}</td></tr>
      </table>
    </td>
  </tr></table>

  ${signBlock('It is hereby certified that this invoice shows the actual price of the goods described, that no other invoice has been or will be issued, and that all particulars are true and correct.', m, inv.invoice_date, 'Place and date of issue:')}
  ${footer(settings)}
  </div>`;

  return buildFullHtml(body, `Commercial Invoice ${inv.invoice_no}`, isDraft, {
    customerName: inv.customer?.name ?? m.consignee.name ?? '',
    fileNo: (inv.trade_file as unknown as { file_no?: string } | null)?.file_no ?? '',
    documentName: inv.invoice_no,
  }, settings.company_name);
}

// ─── Packing List ────────────────────────────────────────────────────────────

/** PL satırları: packing_list_items'ta konteyner bilgisi varsa onlar, yoksa anlık kopyadaki konteynerler */
function plRows(pl: PackingList, m: ExportMeta) {
  const items: PackingListItem[] = (pl.packing_list_items ?? []).slice().sort((a, b) => (a.item_order ?? 0) - (b.item_order ?? 0));
  if (items.length && items.some(i => i.container_no || i.vehicle_plate)) {
    return items.map(i => {
      const net = Number(i.net_weight_kg) || (Number(i.admt) || 0) * 1000;
      const gross = Number(i.gross_weight_kg) || net + (Number(i.tare_kg) || 0);
      return {
        container_no: i.container_no || i.vehicle_plate, seal_no: i.seal_no ?? '', type: i.container_type ?? '',
        packages: Number(i.reels) || 0, net_kg: net, tare_kg: Number(i.tare_kg) || Math.max(0, gross - net), gross_kg: gross,
      };
    });
  }
  return m.containers ?? [];
}

export function buildEsenkimPackingListHtml(pl: PackingList, settings: CompanySettings, isDraft: boolean): string {
  const m = pl.export_meta as ExportMeta;
  const rows = plRows(pl, m);
  const tot = rows.reduce((t, r) => ({ pk: t.pk + r.packages, net: t.net + r.net_kg, tare: t.tare + r.tare_kg, gross: t.gross + r.gross_kg }), { pk: 0, net: 0, tare: 0, gross: 0 });
  const equipment = m.equipment || summarizeEquipment(rows.map(r => r.type));
  const isBigBag = /big ?bag|jumbo/i.test(m.packing_description);
  const pkText = isBigBag
    ? `${tot.pk} jumbo bags (big bags)${/25 ?kg/i.test(m.packing_description) ? ', each containing 25 kg bags' : ''}`
    : `${tot.pk} ${esc(pl.unit_label || 'packages').toLowerCase()}`;
  const consignee = partyBlock('CONSIGNEE:', { ...m.consignee, tel: m.consignee.tel?.split('/')[0]?.trim() });

  const body = `<style>${CSS}</style><div class="esx">
  ${header(settings, 'PACKING LIST')}
  <table class="box">
    <tr>
      <td style="width:33.3%">${partyBlock('SHIPPER / EXPORTER:', { ...m.seller, website: undefined, email: undefined })}${m.seller.website || m.seller.email ? `<br>${esc(m.seller.website ?? '')}&nbsp;&nbsp;${esc(m.seller.email ?? '')}` : ''}</td>
      <td style="width:33.3%">${consignee}</td>
      <td>Packing List No.: ${esc(pl.packing_list_no)}<br>Date: ${dmy(pl.pl_date)}<br><br>Proforma Invoice No.: ${esc(pl.invoice_no ?? '')}<br>Terms of delivery: ${esc(softTerms(m.terms_of_delivery))}</td>
    </tr>
    <tr><td>Port of Loading:<br>${esc(m.port_of_loading)}</td><td>Port of Discharge:<br>${esc(m.port_of_discharge)}</td><td>Country of Origin:<br>${esc(m.country_of_origin)}</td></tr>
    <tr><td>Booking No.:<br>${esc(m.booking_no)}</td><td>Vessel / Voyage:<br>${esc([m.vessel, m.voyage].filter(Boolean).join(' / '))}</td><td>ETD ${esc(m.etd_place)}:<br>${esc(longDate(m.etd))}</td></tr>
    <tr><td>Equipment:<br>${esc(equipment)}</td><td>Transshipment:<br>${esc(m.transshipment)}</td><td>Country of Destination:<br>${esc(m.country_of_destination)}</td></tr>
  </table>

  <div class="gap"></div>
  <table class="kv">
    <tr><td>Description of Goods</td><td>${esc(m.goods_description || pl.description || '')}</td></tr>
    <tr><td>HS Code</td><td>${esc(m.hs_code)}</td></tr>
    <tr><td>Packing</td><td>${esc(m.packing_description)}</td></tr>
  </table>

  <div class="gap"></div>
  <table class="grid">
    <tr><th style="width:6%">No</th><th>Container No.</th><th>Seal No.</th><th>Type</th><th>No. of<br>Packages</th><th>Net Weight<br>(KG)</th><th>Tare<br>(KG)</th><th>Gross Weight<br>(KG)</th></tr>
    ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(formatContainerNo(r.container_no))}</td><td>${esc(r.seal_no)}</td><td>${esc(r.type)}</td><td>${r.packages}</td><td>${kg(r.net_kg)}</td><td>${kg(r.tare_kg)}</td><td>${kg(r.gross_kg)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="3">TOTAL</td><td>${esc(equipment)}</td><td>${tot.pk}</td><td>${kg(tot.net)}</td><td>${kg(tot.tare)}</td><td>${kg(tot.gross)}</td></tr>
  </table>

  <div class="gap"></div>
  <table class="kv">
    <tr><td>Total Packages</td><td>${pkText}</td></tr>
    <tr><td>Total Net Weight</td><td>${kg(tot.net)} KG</td></tr>
    <tr><td>Total Gross Weight</td><td>${kg(tot.gross)} KG</td></tr>
  </table>

  ${signBlock(`We hereby certify that the particulars given above are true and correct, and that the goods have been packed and loaded as described.<br><br>Note: Individual ${isBigBag ? 'big bag' : 'package'} weights may vary. The weights stated above are based on the certified weighbridge tickets taken at the time of loading.`, m, pl.pl_date, 'Place and date:')}
  <div style="height:40px"></div>
  ${footer(settings)}
  </div>`;

  return buildFullHtml(body, `Packing List ${pl.packing_list_no}`, isDraft, {
    customerName: pl.customer?.name ?? m.consignee.name ?? '',
    fileNo: (pl.trade_file as unknown as { file_no?: string } | null)?.file_no ?? '',
    documentName: pl.packing_list_no,
  }, settings.company_name);
}
