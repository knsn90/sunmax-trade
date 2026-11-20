/**
 * Esenkim Faz 3 — Kalite sertifikası (Quality Certificate) yardımcıları.
 * Parametre norm kontrolü ve fatura ile tutarlılık uyarıları. Saf fonksiyonlar (test edilebilir).
 */

export interface QcParameter {
  name: string;
  norm: string;
  actual: string;
}

/** products.coa_template */
export interface CoaTemplate {
  standard?: string;
  product_name?: string;
  packing?: string;
  conclusion?: string;
  parameters: { name: string; norm: string }[];
}

export interface QualityCertificate {
  id: string;
  tenant_id: string;
  trade_file_id: string;
  product_id: string | null;
  cert_no: number;
  cert_date: string;
  importer: string;
  product_name: string;
  standard: string;
  hs_code: string;
  net_weight_kg: number | null;
  batch_no: string;
  packing: string;
  manufacturing_date: string;
  parameters: QcParameter[];
  conclusion: string;
  doc_status: 'draft' | 'approved';
  created_via?: string | null;
  created_at: string;
  updated_at: string;
}

export type ParamCheck = 'ok' | 'fail' | 'unknown' | 'empty';

/** "99,61" / "<0.003" / "≤ 0.2" → { value, op } ; sayı değilse null */
export function parseMeasured(s: string): { value: number; op: '<' | '>' | '=' } | null {
  const t = (s ?? '').trim().replace(',', '.').replace(/\s+/g, '');
  const m = t.match(/^(<=|>=|≤|≥|<|>)?(-?\d+(?:\.\d+)?)%?$/);
  if (!m) return null;
  const op = m[1] === '<' || m[1] === '<=' || m[1] === '≤' ? '<' : m[1] === '>' || m[1] === '>=' || m[1] === '≥' ? '>' : '=';
  return { value: Number(m[2]), op };
}

/** Parametre adından sınır yönü: "not less than" → min, "not more than" → max */
export function limitKind(name: string): 'min' | 'max' | null {
  const n = (name ?? '').toLowerCase();
  if (/not less than|min(imum)?\b|en az/.test(n)) return 'min';
  if (/not more than|max(imum)?\b|en fazla/.test(n)) return 'max';
  return null;
}

/** Gerçek değer norma uyuyor mu? Sayısal sınır anlaşılamıyorsa 'unknown'. */
export function checkParameter(p: QcParameter): ParamCheck {
  if (!(p.actual ?? '').trim()) return 'empty';
  const kind = limitKind(p.name);
  const norm = parseMeasured(p.norm);
  const act = parseMeasured(p.actual);
  if (!kind || !norm || !act) {
    // Metin normlar: "Passes" / "Complies" olumlu, "Fails" olumsuz
    if (/^(fail|not pass|does not)/i.test(p.actual.trim())) return 'fail';
    return 'unknown';
  }
  const eps = 1e-12;
  if (kind === 'max') {
    // "<0.003" ile norm 0.003 → uygun (tespit sınırının altında)
    if (act.op === '<') return act.value <= norm.value + eps ? 'ok' : 'unknown';
    return act.value <= norm.value + eps ? 'ok' : 'fail';
  }
  if (act.op === '>') return act.value >= norm.value - eps ? 'ok' : 'unknown';
  if (act.op === '<') return act.value <= norm.value ? 'fail' : 'unknown';
  return act.value >= norm.value - eps ? 'ok' : 'fail';
}

export interface CertWarningContext {
  /** Fatura / ambalaj listesindeki net ağırlık (kg) */
  invoiceNetKg?: number | null;
  /** Dosyanın ürün adı / HS kodu */
  hsCode?: string | null;
}

/** Sertifika ile satış belgeleri arasındaki tutarsızlıklar ve norm dışı değerler */
export function certWarnings(cert: Pick<QualityCertificate, 'net_weight_kg' | 'parameters' | 'batch_no' | 'hs_code'>, ctx: CertWarningContext = {}): string[] {
  const w: string[] = [];
  const inv = Number(ctx.invoiceNetKg) || 0;
  const net = Number(cert.net_weight_kg) || 0;
  if (inv > 0 && net > 0 && Math.abs(net - inv) / inv > 0.005) {
    w.push(`Net ağırlık faturayla tutmuyor: sertifikada ${fmtT(net)}, faturada ${fmtT(inv)}.`);
  }
  if (inv > 0 && !net) w.push('Sertifikada net ağırlık boş.');
  if (!(cert.batch_no ?? '').trim()) w.push('Parti (batch) numarası boş.');
  if (ctx.hsCode && cert.hs_code && normHs(ctx.hsCode) !== normHs(cert.hs_code)) {
    w.push(`HS kodu farklı: sertifikada ${cert.hs_code}, üründe ${ctx.hsCode}.`);
  }
  (cert.parameters ?? []).forEach((p, i) => {
    const r = checkParameter(p);
    if (r === 'fail') w.push(`${i + 1}. parametre norm dışı: ${shortName(p.name)} — ${p.actual} (norm ${p.norm}).`);
  });
  const emptyCount = (cert.parameters ?? []).filter(p => !(p.actual ?? '').trim()).length;
  if (emptyCount) w.push(`${emptyCount} parametrenin gerçek değeri girilmedi.`);
  return w;
}

const normHs = (s: string) => s.replace(/\D/g, '').slice(0, 6);
const shortName = (s: string) => s.replace(/,?\s*%.*$/, '').replace(/^Mass fraction of /i, '');

/** 22000 → "22 t", 50350 → "50,35 t" */
export function fmtT(kg: number): string {
  const t = Math.round(kg) / 1000;
  return `${t.toLocaleString('tr-TR', { maximumFractionDigits: 3 })} t`;
}

/** Yazdırma için net ağırlık: 22000 → "22 t", 50350 → "50.35 t" */
export function fmtTonsEn(kg: number | null | undefined): string {
  const n = Number(kg) || 0;
  if (!n) return '';
  return `${(Math.round(n) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} t`;
}

/** Şablondan boş gerçek değerli parametre listesi */
export function parametersFromTemplate(t: CoaTemplate | null | undefined): QcParameter[] {
  return (t?.parameters ?? []).map(p => ({ name: p.name, norm: p.norm, actual: '' }));
}
