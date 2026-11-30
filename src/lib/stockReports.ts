/**
 * Stok raporları:
 *  1) Stok durumu Excel (Stok / Siparişler / Vagon Planı / Yüklemeler sayfaları)
 *  2) Vagon planı yazdır / PDF
 *  3) Sipariş yükleme dökümü (yazdır / PDF + Excel)
 * Hesaplar src/lib/stock.ts'ten gelir; burada yalnızca biçimlendirme yapılır.
 * Ağırlıklar raporlarda kg (veritabanında ADMT ton).
 */
import type { CompanySettings } from '@/types/database';
import { buildFullHtml } from './printDocument';
import {
  balesOf, LOAD_STATUS_META, BALES_PER_UNIT, DEFAULT_WAGON_CAPACITY, capacityText,
  type Qty, type WarehouseSummary, type OrderProgress, type Sufficiency, type Wagon, type StockPlate, type WagonCapacity,
} from './stock';

/** Stok sayfasının görünümünden raporların ihtiyaç duyduğu alanlar */
export interface StockReportView {
  selected: { id: string; name: string } | null;
  products: { id: string; name: string; pv: { summary: WarehouseSummary } }[];
  summary: WarehouseSummary;
  progress: OrderProgress[];
  alloc: Map<string, Sufficiency>;
  wagonGroups: { product: string; wagons: Wagon[] }[];
  plates: StockPlate[];
  receipts: { part_name: string; receipt_date: string | null; units: number; bales: number | null; gross_weight_kg: number; admt: number; product_id: string }[];
  totalNeed: number;
  totalNeedUnits: number;
  productName: (pid: string) => string;
  /** Depo vagon kapasitesi (yoksa her vagon 24 unit) */
  capacity?: WagonCapacity;
}

const KG = (t: number) => Math.round(t * 1000);
const today = () => new Date().toISOString().slice(0, 10);
const trDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
const fmt = (n: number, d = 0) => n.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const statusLabel = (s: StockPlate['load_status']) => LOAD_STATUS_META[s]?.label ?? s;

// ── 1) Stok durumu Excel — biçimli çıktı stockExcel.ts'te (exceljs yalnızca Excel alınırken yüklenir)
export async function exportStockExcel(view: StockReportView, warehouseName: string, companyName = '') {
  const m = await import('./stockExcel');
  await m.exportStockExcel(view, warehouseName, companyName);
}

export const byDate = (a: StockPlate, b: StockPlate) =>
  (a.loaded_date ?? '9999').localeCompare(b.loaded_date ?? '9999') || a.plate_no.localeCompare(b.plate_no);

export function noteText(w: Wagon, j: number) {
  if (w.shared) return `Ortak vagon (${j + 1}/${w.slices.length}) · toplam ${w.units} unit`;
  if (w.units < w.capacity) return `Eksik dolu (${w.units}/${w.capacity})`;
  return '';
}

/** Yazdırma penceresi; tıklama anında senkron açılmalı (Safari açılır pencere engeli) */
export const openPrintWindow = () => window.open('', '_blank', 'width=1100,height=860');

// ── Belge iskeleti (uygulamanın diğer belgeleriyle aynı dil) ──────────────────
type PlanSettings = Pick<CompanySettings, 'company_name' | 'logo_url' | 'address_line1' | 'address_line2' | 'email'>;

const TH_S = 'padding:6px 6px;font-weight:700;font-size:9.5px;text-align:left;vertical-align:bottom';
const TD_S = 'padding:5px 6px;font-size:10px;vertical-align:top';
const sec = (t: string) => `<div style="font-size:10px;font-weight:700;letter-spacing:1px;margin:16px 0 4px">${t}</div>`;

/** Logo + firma solda, büyük gri başlık sağda, altında çizgili bilgi satırı */
function docHeader(settings: PlanSettings | null | undefined, title: string, meta: [string, string][]): string {
  const name = esc(settings?.company_name ?? '');
  const logo = settings?.logo_url
    ? `<img src="${esc(settings.logo_url)}" style="max-height:50px;max-width:160px;object-fit:contain;display:block">
       <div style="font-size:11px;font-weight:700;margin-top:5px">${name}</div>`
    : `<div style="font-size:18px;font-weight:900">${name}</div>`;
  const addr = [settings?.address_line1, settings?.address_line2].filter(Boolean).map(esc).join(', ');
  const w = Math.floor(100 / meta.length);
  return `<table style="width:100%;border-collapse:collapse;margin-bottom:14px"><tr>
    <td style="width:55%;vertical-align:top">${logo}
      ${addr ? `<div style="font-size:9px;color:#333;margin-top:2px">${addr}</div>` : ''}
    </td>
    <td style="text-align:right;vertical-align:top">
      <div style="font-size:28px;font-weight:700;color:#bbb;letter-spacing:2px;line-height:1">${esc(title)}</div>
      <div style="font-size:10px;margin-top:10px"><strong>TARİH:</strong>&nbsp;&nbsp;${trDate(today())}</div>
    </td></tr></table>
  <table style="width:100%;border-collapse:collapse;border-top:1px solid #888;border-bottom:1px solid #888;font-size:10px">
    <tr>${meta.map(([l]) => `<td style="padding:4px 8px;font-weight:700;width:${w}%">${esc(l)}</td>`).join('')}</tr>
    <tr>${meta.map(([, v]) => `<td style="padding:2px 8px 5px">${v}</td>`).join('')}</tr>
  </table>`;
}

/** Çerçeveli 4'lü özet kutusu */
function kpiBox(cells: [string, string, string][]): string {
  return `<table style="width:100%;border-collapse:collapse;border:1px solid #999"><tr>${cells.map(([label, main, sub], k) =>
    `<td style="width:${100 / cells.length}%;padding:8px 10px;vertical-align:top;${k < cells.length - 1 ? 'border-right:1px solid #ddd' : ''}">
       <div style="font-size:8.5px;font-weight:700;letter-spacing:.8px;color:#555">${label}</div>
       <div style="font-size:15px;font-weight:700;margin-top:3px">${main}</div>
       <div style="font-size:9px;color:#555;margin-top:1px">${sub}</div></td>`).join('')}</tr></table>`;
}

const notes = (lines: string[]) => `<div style="margin-top:14px;border-top:1px solid #aaa;padding-top:8px">
    <div style="font-weight:700;margin-bottom:3px">AÇIKLAMA:</div>${lines.map(l => `<div>• ${l}</div>`).join('')}</div>`;

/** Belgeyi uygulamanın belge penceresinde (A4 sayfa + sağ panel: Yazdır/PDF, yakınlaştır) açar */
function showDoc(title: string, body: string, settings: PlanSettings | null | undefined, win?: Window | null) {
  const html = buildFullHtml(`<div style="font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#000;line-height:1.4">${body}</div>`,
    title, false, undefined, settings?.company_name);
  const w = win ?? openPrintWindow();
  if (!w) { alert('Açılır pencere engellendi — tarayıcıda bu site için açılır pencerelere izin verin.'); return; }
  w.document.write(html);
  w.document.close();
}

// ── 2) Vagon planı ────────────────────────────────────────────────────────────
// Uygulamanın diğer belgeleriyle aynı çerçeve (buildFullHtml: A4 sayfa + sağ panel) ve
// aynı belge dili (logo + firma solda, büyük gri başlık sağda, siyah çizgili tablolar).


/** Ardışık vagon numaralarını "1–4, 7" biçiminde yazar */
function ranges(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? `${nums[i]}` : `${nums[i]}–${nums[j]}`);
    i = j;
  }
  return out.join(', ');
}

export function printWagonPlan(view: StockReportView, warehouseName: string, settings?: PlanSettings | null, win?: Window | null) {
  const s = view.summary;
  const cap = view.capacity ?? DEFAULT_WAGON_CAPACITY;
  const capLabel = cap.groups.length > 0
    ? capacityText(cap)
    : `${cap.units} unit (${cap.units * BALES_PER_UNIT} balya)`;
  const productLabel = view.selected?.name ?? 'Tüm ürünler';
  const multi = view.wagonGroups.length > 1;
  const allWagons = view.wagonGroups.flatMap(g => g.wagons);
  const wagonCount = allWagons.length;
  const sharedCount = allWagons.filter(w => w.shared).length;
  const diff = s.total.admt - view.totalNeed;
  const planned = view.plates.filter(p => p.load_status === 'planned');
  const plannedUnits = new Map<string, number>();
  planned.forEach(p => plannedUnits.set(p.order_id, (plannedUnits.get(p.order_id) ?? 0) + p.units));

  // Sipariş → vagonları (ürün grubu içinde numaralı)
  const byOrder = new Map<string, { product: string; nos: number[]; shared: number[]; units: number; admt: number }>();
  for (const g of view.wagonGroups) {
    for (const w of g.wagons) {
      for (const sl of w.slices) {
        const e = byOrder.get(sl.order_id) ?? { product: g.product, nos: [], shared: [], units: 0, admt: 0 };
        e.nos.push(w.no); if (w.shared) e.shared.push(w.no);
        e.units += sl.units; e.admt += sl.admt;
        byOrder.set(sl.order_id, e);
      }
    }
  }
  const open = view.progress.filter(p => p.remaining.admt > 0);

  let body = docHeader(settings, 'VAGON PLANI', [
    ['DEPO', esc(warehouseName)], ['ÜRÜN', esc(productLabel)],
    ['VAGON KAPASİTESİ', esc(capLabel)],
  ]);
  body += sec('ÖZET') + kpiBox([
    ['DEPODAKİ TOPLAM STOK', `${fmt(s.total.units)} unit`, `${fmt(KG(s.total.admt))} kg ADMT`],
    ['YÜKLENECEK (SİPARİŞ KALANI)', `${fmt(view.totalNeedUnits)} unit`, `${fmt(KG(view.totalNeed))} kg ADMT`],
    ['STOK − KALAN', `${diff >= 0 ? '+' : '−'}${fmt(Math.abs(KG(diff)))} kg`, diff >= 0 ? 'Stok siparişlere yetiyor' : 'Stok siparişlere yetmiyor'],
    ['GEREKEN VAGON', `${wagonCount}`, sharedCount ? `${sharedCount} tanesi ortak vagon` : 'ortak vagon yok'],
  ]);

  if (open.length > 0) {
    body += `${sec('SİPARİŞLERE GÖRE')}
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="border-bottom:1px solid #000">
        <th style="${TH_S}">SİPARİŞ</th><th style="${TH_S}">MÜŞTERİ</th>
        <th style="${TH_S};text-align:right">KALAN<br>UNIT</th><th style="${TH_S};text-align:right">KALAN<br>ADMT KG</th>
        <th style="${TH_S};text-align:right">VAGON<br>ADEDİ</th><th style="${TH_S}">VAGON #</th>
      </tr></thead><tbody>`;
    for (const p of open) {
      const e = byOrder.get(p.order.id);
      const pl = plannedUnits.get(p.order.id) ?? 0;
      const nos = e ? `${multi ? `${esc(e.product)}: ` : ''}${ranges(e.nos)}${e.shared.length ? ` <span style="color:#555">(ortak: ${e.shared.join(', ')})</span>` : ''}` : '—';
      body += `<tr style="border-bottom:1px solid #ddd">
        <td style="${TD_S};font-weight:700">${esc(p.order.file_no)}</td><td style="${TD_S}">${esc(p.order.customer_name)}</td>
        <td style="${TD_S};text-align:right">${fmt(p.remaining.units)}</td><td style="${TD_S};text-align:right">${fmt(KG(p.remaining.admt))}</td>
        <td style="${TD_S};text-align:right">${e?.nos.length ?? 0}</td>
        <td style="${TD_S}">${nos}${pl ? `<div style="font-size:9px;color:#555">+ ${pl} unit vagonu belli (aşağıda)</div>` : ''}</td></tr>`;
    }
    body += `</tbody><tfoot><tr style="border-top:1px solid #888">
      <td colspan="2" style="${TD_S};font-weight:700">TOPLAM</td>
      <td style="${TD_S};text-align:right;font-weight:700">${fmt(view.totalNeedUnits)}</td>
      <td style="${TD_S};text-align:right;font-weight:700">${fmt(KG(view.totalNeed))}</td>
      <td style="${TD_S};text-align:right;font-weight:700">${wagonCount}</td><td></td></tr></tfoot></table>`;
  }

  if (wagonCount === 0) body += `<p style="margin-top:16px;color:#555">Planlanacak kalan yok — tüm siparişler yüklenmiş veya vagonları belli.</p>`;
  for (const g of view.wagonGroups) {
    const units = g.wagons.reduce((t, w) => t + w.units, 0);
    const admt = g.wagons.reduce((t, w) => t + w.slices.reduce((a, x) => a + x.admt, 0), 0);
    body += `${sec(`VAGON LİSTESİ${multi || !view.selected ? ` — ${esc(g.product.toLocaleUpperCase('tr'))}` : ''}`)}
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="border-bottom:1px solid #000">
        <th style="${TH_S};width:7%">VAGON</th><th style="${TH_S}">MÜŞTERİ / SİPARİŞ</th>
        <th style="${TH_S};text-align:right;width:8%">UNIT</th><th style="${TH_S};text-align:right;width:13%">ADMT KG<br><span style="font-weight:400">(tahmini)</span></th>
        <th style="${TH_S};text-align:center;width:10%">DOLULUK</th><th style="${TH_S};width:20%">VAGON NO</th>
      </tr></thead><tbody>`;
    for (const w of g.wagons) {
      const full = w.units >= w.capacity;
      w.slices.forEach((sl, j) => {
        const first = j === 0, last = j === w.slices.length - 1;
        const bg = w.shared ? 'background:#f3f3f3;' : '';
        body += `<tr style="${bg}${last ? 'border-bottom:1px solid #ddd' : ''};break-inside:avoid">
          ${first ? `<td rowspan="${w.slices.length}" style="${TD_S};font-size:13px;font-weight:700">${w.no}</td>` : ''}
          <td style="${TD_S}">${esc(sl.customer_name)} <span style="color:#555">· ${esc(sl.file_no)}</span>
            ${w.shared && first ? `<div style="font-size:8.5px;font-weight:700;letter-spacing:.6px;margin-top:1px">ORTAK VAGON — ${w.slices.map(x => `${x.units}`).join(' + ')} = ${w.units} unit</div>` : ''}</td>
          <td style="${TD_S};text-align:right;font-weight:700">${sl.units}</td>
          <td style="${TD_S};text-align:right">${fmt(KG(sl.admt))}</td>
          ${first ? `<td rowspan="${w.slices.length}" style="${TD_S};text-align:center">${w.units}/${w.capacity}${full ? '' : '<div style="font-size:8.5px;font-weight:700">EKSİK</div>'}</td>
          <td rowspan="${w.slices.length}" style="${TD_S}"><div style="border-bottom:1px solid #999;height:16px"></div></td>` : ''}
        </tr>`;
      });
    }
    body += `</tbody><tfoot><tr style="border-top:1px solid #888">
      <td colspan="2" style="${TD_S};font-weight:700">${g.wagons.length} VAGON${g.wagons.filter(w => w.shared).length ? ` · ${g.wagons.filter(w => w.shared).length} ORTAK` : ''}</td>
      <td style="${TD_S};text-align:right;font-weight:700">${units}</td>
      <td style="${TD_S};text-align:right;font-weight:700">${fmt(KG(admt))}</td><td colspan="2"></td></tr></tfoot></table>`;
  }

  if (planned.length > 0) {
    body += `${sec('VAGON NO\'SU BELLİ OLANLAR (PLANLANDI)')}
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="border-bottom:1px solid #000">
        <th style="${TH_S}">VAGON NO</th><th style="${TH_S}">SİPARİŞ</th>
        <th style="${TH_S};text-align:right">UNIT</th><th style="${TH_S};text-align:right">ADMT KG</th></tr></thead><tbody>`;
    for (const p of planned) {
      body += `<tr style="border-bottom:1px solid #ddd"><td style="${TD_S};font-weight:700">${esc(p.plate_no)}</td><td style="${TD_S}">${esc(p.file_no)}</td>
        <td style="${TD_S};text-align:right">${p.units}</td><td style="${TD_S};text-align:right">${fmt(KG(p.admt))}</td></tr>`;
    }
    body += `</tbody></table>`;
  }

  body += notes([
    `Siparişler sırayla vagonlara bölünür (${esc(capLabel)}). Bir siparişin son vagonu dolmazsa kalan yer sıradaki siparişe verilir (ortak vagon, gri satır).`,
    'Farklı ürünler aynı vagona konmaz. Vagon no\'su belli olan (Planlandı) yükler plandan düşülmüştür.',
    `ADMT, ürünün unit başına ortalamasıyla tahmin edilmiştir; gerçek değer yükleme sonrası girilir. 1 unit = ${BALES_PER_UNIT} balya.`,
    '"Vagon No" kolonu yükleme sırasında elle doldurulmak içindir.',
  ]);
  showDoc(`Vagon Planı — ${warehouseName}`, body, settings, win);
}

// ── 3) Sipariş yükleme dökümü ─────────────────────────────────────────────────
export interface OrderStatementInput {
  progress: OrderProgress;
  plates: StockPlate[];
  productName: string;
  warehouseName: string;
  companyName: string;
  /** Belge başlığı için firma bilgisi (logo, adres) */
  settings?: PlanSettings | null;
  stockTotal: Qty;
  shortage: number;
}

/** Döküm toplamı yalnızca bir durumun satırları (Yüklenen KPI'si ile aynı tutar) */
export function totals(rows: StockPlate[], status: StockPlate['load_status']) {
  const r = rows.filter(x => x.load_status === status);
  return {
    count: r.length,
    units: r.reduce((a, x) => a + x.units, 0),
    bales: r.reduce((a, x) => a + balesOf(x.units, x.bales), 0),
    gross: r.reduce((a, x) => a + x.gross_weight_kg, 0),
    admt: r.reduce((a, x) => a + x.admt, 0),
  };
}

export const stockState = (i: OrderStatementInput) =>
  i.progress.remaining.admt === 0 ? 'Tamamlandı' : i.shortage > 0 ? `Stok eksik: ${fmt(KG(i.shortage))} kg` : 'Stok yeterli';

export function printOrderStatement(i: OrderStatementInput, win?: Window | null) {
  const p = i.progress;
  const rows = [...i.plates].sort(byDate);
  const loaded = totals(rows, 'loaded');
  const pending = totals(rows, 'pending');
  const settings = i.settings ?? { company_name: i.companyName, logo_url: '', address_line1: '', address_line2: '', email: '' };
  const state = stockState(i);

  let body = docHeader(settings, 'YÜKLEME DÖKÜMÜ', [
    ['SİPARİŞ', `<strong>${esc(p.order.file_no)}</strong>`], ['MÜŞTERİ', esc(p.order.customer_name)],
    ['ÜRÜN', esc(i.productName)], ['DEPO', esc(i.warehouseName)],
  ]);
  body += sec('ÖZET') + kpiBox([
    ['TALEP', `${fmt(KG(p.demand.admt))} kg`, `≈ ${fmt(p.demand.units)} unit`],
    ['YÜKLENEN', `${fmt(KG(p.loaded.admt))} kg`, `${fmt(p.loaded.units)} unit · ${loaded.count} vagon/plaka`],
    ['BEKLEMEDE', `${fmt(KG(p.pending.admt))} kg`, `${fmt(p.pending.units)} unit`],
    ['KALAN', `${fmt(KG(p.remaining.admt))} kg`, `≈ ${fmt(p.remaining.units)} unit · ${esc(state)}`],
  ]);

  body += `${sec('YÜKLEMELER')}
  <table style="width:100%;border-collapse:collapse">
    <thead><tr style="border-bottom:1px solid #000">
      <th style="${TH_S};width:5%">#</th><th style="${TH_S};width:11%">TARİH</th><th style="${TH_S}">VAGON / PLAKA</th>
      <th style="${TH_S};text-align:right">UNIT</th><th style="${TH_S};text-align:right">BALYA</th>
      <th style="${TH_S};text-align:right">BRÜT KG</th><th style="${TH_S};text-align:right">ADMT KG</th><th style="${TH_S}">DURUM</th>
    </tr></thead><tbody>`;
  if (rows.length === 0) body += `<tr><td colspan="8" style="${TD_S};color:#555">Henüz yükleme yok.</td></tr>`;
  rows.forEach((r, n) => {
    const own = r.file_id !== p.order.id ? `<div style="font-size:8.5px;color:#555">${esc(r.file_no)}</div>` : '';
    const bg = r.load_status === 'loaded' ? '' : 'background:#f3f3f3;';
    body += `<tr style="${bg}border-bottom:1px solid #ddd;break-inside:avoid">
      <td style="${TD_S};color:#555">${n + 1}</td><td style="${TD_S}">${trDate(r.loaded_date) || '—'}</td>
      <td style="${TD_S};font-weight:700">${esc(r.plate_no)}${own}</td>
      <td style="${TD_S};text-align:right">${r.units}</td><td style="${TD_S};text-align:right">${balesOf(r.units, r.bales)}</td>
      <td style="${TD_S};text-align:right">${fmt(Math.round(r.gross_weight_kg))}</td><td style="${TD_S};text-align:right">${fmt(KG(r.admt))}</td>
      <td style="${TD_S};font-weight:700;font-size:9px">${esc(statusLabel(r.load_status).toLocaleUpperCase('tr'))}</td></tr>`;
  });
  const foot = (label: string, t: ReturnType<typeof totals>) => `<tr>
    <td colspan="3" style="${TD_S};font-weight:700">${label} <span style="font-weight:400;color:#555">(${t.count} satır)</span></td>
    <td style="${TD_S};text-align:right;font-weight:700">${t.units}</td><td style="${TD_S};text-align:right;font-weight:700">${t.bales}</td>
    <td style="${TD_S};text-align:right;font-weight:700">${fmt(Math.round(t.gross))}</td><td style="${TD_S};text-align:right;font-weight:700">${fmt(KG(t.admt))}</td><td></td></tr>`;
  body += `</tbody><tfoot style="border-top:1px solid #888">${foot('TOPLAM YÜKLENEN', loaded)}${pending.count ? foot('BEKLEMEDE', pending) : ''}</tfoot></table>`;
  body += notes([
    'Kalan = talep − yüklenen. Beklemedeki yük kalanı düşürmez; vagona yüklenince "Yüklendi" olur.',
    '1.000 kg altındaki fark 0 sayılır.',
    `Depodaki toplam stok (${esc(i.productName)}): ${fmt(i.stockTotal.units)} unit · ${fmt(KG(i.stockTotal.admt))} kg.`,
  ]);
  showDoc(`Yükleme Dökümü — ${p.order.file_no}`, body, settings, win);
}

export async function exportOrderStatementExcel(i: OrderStatementInput) {
  const m = await import('./stockExcel');
  await m.exportOrderStatementExcel(i);
}
