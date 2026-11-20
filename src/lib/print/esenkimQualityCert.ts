/**
 * Esenkim Faz 3 — Quality Certificate çıktısı.
 * Referans: ESENKIM_Quality_Certificate_137.pdf (Algharib). Yalnız Esenkim kartından çağrılır.
 */
import type { CompanySettings } from '@/types/database';
import type { QualityCertificate } from '@/lib/esenkim/qualityCert';
import { fmtTonsEn } from '@/lib/esenkim/qualityCert';
import { buildFullHtml } from '@/lib/printDocument';

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Kimyasal formüllerde rakamları alt simge yapar: (NH4)2CO3 → (NH<sub>4</sub>)<sub>2</sub>CO<sub>3</sub> */
export function chemHtml(s: string): string {
  return esc(s).replace(/((?:[A-Z][a-z]?|\))\d+)+/g, m => m.replace(/(?<=[A-Za-z)])(\d+)/g, '<sub>$1</sub>'));
}

const LINE = '#222';
const HEAD_BG = '#f2f2f2';

const CSS = `
  .qc { font-family: 'Times New Roman', Times, serif; font-size: 11px; color: #111; line-height: 1.3; }
  .qc .logo { margin: 0 0 14px 18px; }
  .qc .logo img { max-height: 60px; max-width: 220px; object-fit: contain; }
  .qc .logo .sub { font-family: Helvetica, Arial, sans-serif; font-size: 7.5px; color: #555; letter-spacing: .5px; margin-top: 2px; }
  .qc h1 { text-align: center; font-size: 19px; font-style: italic; font-weight: 700; text-decoration: underline; margin: 6px 0 18px; }
  .qc table { width: 100%; border-collapse: collapse; }
  .qc .info td { border: 1px solid ${LINE}; padding: 4px 8px; }
  .qc .info td:first-child { font-weight: 700; width: 34%; }
  .qc .params { margin-top: 16px; }
  .qc .params th { border: 1px solid ${LINE}; background: ${HEAD_BG}; padding: 6px 6px; font-weight: 700; }
  .qc .params td { border: 1px solid ${LINE}; padding: 5px 6px; vertical-align: middle; }
  .qc .params td.c { text-align: center; }
  .qc .concl { margin-top: 14px; font-size: 12px; }
  .qc .footer { text-align: center; margin-top: 40px; border-top: 1.5px solid #3c8dbc; padding-top: 4px; font-family: Helvetica, Arial, sans-serif; font-size: 9px; color: #333; width: 85%; margin-left: auto; margin-right: auto; }
`;

export function buildQualityCertHtml(cert: QualityCertificate, settings: CompanySettings, meta: { customerName: string; fileNo: string }): string {
  const isDraft = cert.doc_status !== 'approved';
  const logo = settings.logo_url
    ? `<img src="${settings.logo_url}"><div class="sub">${esc((settings.company_name || '').toLocaleUpperCase('tr-TR'))}</div>`
    : `<div style="font-size:18px;font-weight:700">${esc(settings.company_name)}</div>`;

  const info: [string, string][] = [
    ['Importer', cert.importer],
    ['Product Name', cert.product_name],
    ['Produced according to the standard', cert.standard],
    ['HS Code', cert.hs_code],
    ['Net Weight', fmtTonsEn(cert.net_weight_kg)],
    ['Batch No.', cert.batch_no],
    ['Packing', cert.packing],
    ['Manufacturing Date', cert.manufacturing_date],
  ];

  const addr = [settings.address_line1, settings.address_line2].filter(Boolean).join(' ').replace(/\s*\/\s*TURKEY$/i, '');
  const web = (settings.website || '').toUpperCase();

  const body = `<style>${CSS}</style><div class="qc">
  <div class="logo">${logo}</div>
  <h1>QUALITY CERTIFICATE No. ${esc(cert.cert_no)}</h1>
  <table class="info">
    ${info.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}
  </table>
  <table class="params">
    <tr><th style="width:6%">No</th><th>Parameters</th><th style="width:24%">Specifications norm</th><th style="width:20%">Actual parameters</th></tr>
    ${(cert.parameters ?? []).map((p, i) => `<tr><td class="c">${i + 1}</td><td>${chemHtml(p.name)}</td><td class="c">${chemHtml(p.norm)}</td><td class="c">${esc(p.actual)}</td></tr>`).join('')}
  </table>
  ${cert.conclusion ? `<div class="concl">${esc(cert.conclusion)}</div>` : ''}
  <div class="footer">${esc(addr)}<br>${esc(web)}${web && settings.email ? '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;' : ''}${esc(settings.email || '')}</div>
  </div>`;

  return buildFullHtml(body, `Quality Certificate No. ${cert.cert_no}`, isDraft, {
    customerName: meta.customerName,
    fileNo: meta.fileNo,
    documentName: `ESENKIM_Quality_Certificate_${cert.cert_no}`,
  }, settings.company_name);
}

export function printQualityCert(cert: QualityCertificate, settings: CompanySettings, meta: { customerName: string; fileNo: string }) {
  const win = window.open('', '_blank', 'width=1010,height=860');
  if (!win) return;
  win.document.write(buildQualityCertHtml(cert, settings, meta));
  win.document.close();
}
