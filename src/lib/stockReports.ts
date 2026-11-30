/**
 * Stok raporları:
 *  1) Stok durumu Excel (Stok / Siparişler / Vagon Planı / Yüklemeler sayfaları)
 *  2) Vagon planı yazdır / PDF
 *  3) Sipariş yükleme dökümü (yazdır / PDF + Excel)
 * Hesaplar src/lib/stock.ts'ten gelir; burada yalnızca biçimlendirme yapılır.
 * Ağırlıklar raporlarda kg (veritabanında ADMT ton).
 */
import type { WorkSheet } from 'xlsx';
import {
  balesOf, LOAD_STATUS_META, UNITS_PER_WAGON, BALES_PER_UNIT,
  type Qty, type WarehouseSummary, type OrderProgress, type Sufficiency, type Wagon, type StockPlate,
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
}

const KG = (t: number) => Math.round(t * 1000);
const today = () => new Date().toISOString().slice(0, 10);
const trDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
const fmt = (n: number, d = 0) => n.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);
const statusLabel = (s: StockPlate['load_status']) => LOAD_STATUS_META[s]?.label ?? s;

// xlsx yalnızca rapor alınırken yüklenir (ana paketi büyütmesin)
const loadXlsx = () => import('xlsx');
type Xlsx = Awaited<ReturnType<typeof loadXlsx>>;

function sheet(XLSX: Xlsx, rows: (string | number | null)[][], widths: number[]): WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = widths.map(wch => ({ wch }));
  return ws;
}

const qtyRow = (label: string, q: Qty) => [label, q.units, q.bales, Math.round(q.gross), KG(q.admt)];

// ── 1) Stok durumu Excel ──────────────────────────────────────────────────────
export async function exportStockExcel(view: StockReportView, warehouseName: string) {
  const XLSX = await loadXlsx();
  const scopeName = view.selected?.name ?? 'Tüm ürünler';
  const wb = XLSX.utils.book_new();

  // Stok
  const s = view.summary;
  const stock: (string | number | null)[][] = [
    [`${warehouseName} — ${scopeName}`],
    [`Rapor tarihi: ${trDate(today())} · 1 unit = ${BALES_PER_UNIT} balya · 1 vagon = ${UNITS_PER_WAGON} unit`],
    [],
    ['', 'Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)'],
    qtyRow('Gelen', s.incoming),
    qtyRow('Yüklenen', s.loaded),
    qtyRow('Beklemede', s.pending),
    qtyRow('Depoda kalan', s.remaining),
    qtyRow('Toplam stok (kalan + beklemede)', s.total),
    ['Siparişlerin kalanı', view.totalNeedUnits, null, null, KG(view.totalNeed)],
    ['Fark (stok − kalan)', s.total.units - view.totalNeedUnits, null, null, KG(s.total.admt - view.totalNeed)],
    [],
    ['Stok girişleri'],
    ['Part', 'Ürün', 'Tarih', 'Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)'],
    ...view.receipts.map(r => [r.part_name, view.productName(r.product_id), trDate(r.receipt_date), r.units, balesOf(r.units, r.bales), Math.round(r.gross_weight_kg), KG(r.admt)]),
  ];
  if (!view.selected && view.products.length > 1) {
    stock.push([], ['Ürün bazında'], ['Ürün', 'Gelen unit', 'Yüklenen unit', 'Beklemede unit', 'Kalan unit', 'Toplam stok (kg)']);
    for (const p of view.products) {
      const q = p.pv.summary;
      stock.push([p.name, q.incoming.units, q.loaded.units, q.pending.units, q.remaining.units, KG(q.total.admt)]);
    }
  }
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, stock, [34, 22, 12, 12, 12, 14, 14]), 'Stok');

  // Siparişler
  const orders: (string | number | null)[][] = [
    ['Toplam kalan talep ADMT (kg)', KG(view.totalNeed)],
    ['Toplam stoğumuz ADMT (kg)', KG(s.total.admt)],
    ['Fark (stok − talep)', KG(s.total.admt - view.totalNeed)],
    [],
    ['Sipariş', 'Müşteri', 'Ürün', 'Talep unit', 'Talep (kg)', 'Yüklenen unit', 'Yüklenen (kg)', 'Yüklenen brüt (kg)', 'Beklemede unit', 'Beklemede (kg)', 'Kalan unit', 'Kalan (kg)', 'Stok durumu'],
    ...view.progress.map(p => {
      const sh = view.alloc.get(p.order.id)?.shortage ?? 0;
      const state = p.remaining.admt === 0 ? 'Tamamlandı' : sh > 0 ? `Eksik ${fmt(KG(sh))} kg` : 'Yeterli';
      return [p.order.file_no, p.order.customer_name, view.productName(p.order.product_id), p.demand.units, KG(p.demand.admt),
        p.loaded.units, KG(p.loaded.admt), Math.round(p.loaded.gross), p.pending.units, KG(p.pending.admt), p.remaining.units, KG(p.remaining.admt), state];
    }),
  ];
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, orders, [30, 26, 26, 10, 12, 12, 13, 15, 13, 13, 10, 12, 18]), 'Siparişler');

  // Vagon planı
  const wagons: (string | number | null)[][] = [['Ürün', 'Vagon #', 'Sipariş', 'Müşteri', 'Unit', 'ADMT (kg, tahmini)', 'Vagon No', 'Not']];
  for (const g of view.wagonGroups) {
    for (const w of g.wagons) {
      w.slices.forEach((sl, j) => wagons.push([g.product, w.no, sl.file_no, sl.customer_name, sl.units, KG(sl.admt), null, noteText(w, j)]));
    }
  }
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, wagons, [26, 9, 26, 26, 8, 18, 16, 30]), 'Vagon Planı');

  // Yüklemeler
  const customer = new Map(view.progress.map(p => [p.order.id, p.order.customer_name]));
  const loads: (string | number | null)[][] = [
    ['Tarih', 'Vagon / Plaka', 'Alıcı', 'Sipariş', 'Ürün', 'Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)', 'Durum'],
    ...[...view.plates].sort(byDate).map(p => [trDate(p.loaded_date), p.plate_no, customer.get(p.order_id) ?? '', p.file_no, view.productName(p.product_id), p.units, balesOf(p.units, p.bales), Math.round(p.gross_weight_kg), KG(p.admt), statusLabel(p.load_status)]),
  ];
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, loads, [11, 18, 24, 26, 26, 8, 8, 12, 12, 12]), 'Yüklemeler');

  XLSX.writeFile(wb, `stok-${slug(warehouseName)}-${slug(scopeName)}-${today()}.xlsx`);
}

const byDate = (a: StockPlate, b: StockPlate) =>
  (a.loaded_date ?? '9999').localeCompare(b.loaded_date ?? '9999') || a.plate_no.localeCompare(b.plate_no);

function noteText(w: Wagon, j: number) {
  if (w.shared) return `Ortak vagon (${j + 1}/${w.slices.length}) · toplam ${w.units} unit`;
  if (w.units < UNITS_PER_WAGON) return `Eksik dolu (${w.units}/${UNITS_PER_WAGON})`;
  return '';
}

// ── Yazdırma iskeleti ─────────────────────────────────────────────────────────
/** Yazdırma penceresi; tıklama anında senkron açılmalı (Safari açılır pencere engeli) */
export const openPrintWindow = () => window.open('', '_blank', 'width=1010,height=860');

function openPrint(title: string, body: string, pre?: Window | null) {
  const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #111827; font-size: 11px; margin: 0; padding: 20px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 18px; margin: 0; color: #1e3a8a; }
  .muted { color: #6b7280; }
  .sub { font-size: 11px; margin-top: 3px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #374151; margin: 18px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; border-bottom: 1px solid #d1d5db; padding: 5px 6px; }
  td { padding: 5px 6px; border-bottom: 1px solid #f0f0f0; vertical-align: top; }
  .r { text-align: right; } .b { font-weight: 700; }
  tfoot td { font-weight: 700; border-top: 1px solid #9ca3af; border-bottom: none; background: #f9fafb; }
  .shared td { background: #f5f3ff; }
  .tag { font-size: 9px; font-weight: 700; }
  .violet { color: #6d28d9; } .amber { color: #b45309; } .green { color: #15803d; } .gray { color: #6b7280; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .kpi { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; }
  .kpi .l { font-size: 8px; text-transform: uppercase; letter-spacing: .08em; color: #6b7280; font-weight: 700; }
  .kpi .v { font-size: 14px; font-weight: 800; margin-top: 2px; }
  .wagon-break { break-inside: avoid; }
  footer { margin-top: 18px; font-size: 9px; color: #9ca3af; }
  @media print { body { padding: 0; } .noprint { display: none; } }
</style></head><body>${body}
<script>window.onload = () => setTimeout(() => window.print(), 250);</script>
</body></html>`;
  const win = pre ?? openPrintWindow();
  if (!win) { alert('Açılır pencere engellendi — tarayıcıda bu site için açılır pencerelere izin verin.'); return; }
  win.document.write(html);
  win.document.close();
}

const head = (title: string, sub: string, company: string) =>
  `<header><div><h1>${esc(title)}</h1><div class="sub muted">${esc(sub)}</div></div>
   <div class="r"><div class="b">${esc(company)}</div><div class="muted">${trDate(today())}</div></div></header>`;

// ── 2) Vagon planı ────────────────────────────────────────────────────────────
export function printWagonPlan(view: StockReportView, warehouseName: string, companyName: string) {
  const s = view.summary;
  const planned = view.plates.filter(p => p.load_status === 'planned');
  let body = head('Vagon Planı', `${warehouseName} · ${view.selected?.name ?? 'Tüm ürünler'}`, companyName);
  body += `<div class="kpis">
    <div class="kpi"><div class="l">Toplam stok</div><div class="v">${fmt(s.total.units)} unit</div><div class="muted">${fmt(KG(s.total.admt))} kg</div></div>
    <div class="kpi"><div class="l">Siparişlerin kalanı</div><div class="v">${fmt(view.totalNeedUnits)} unit</div><div class="muted">${fmt(KG(view.totalNeed))} kg</div></div>
    <div class="kpi"><div class="l">Planlanan vagon</div><div class="v">${view.wagonGroups.reduce((t, g) => t + g.wagons.length, 0)}</div><div class="muted">${UNITS_PER_WAGON} unit / vagon</div></div>
    <div class="kpi"><div class="l">Ortak vagon</div><div class="v">${view.wagonGroups.reduce((t, g) => t + g.wagons.filter(w => w.shared).length, 0)}</div><div class="muted">iki sipariş aynı vagonda</div></div>
  </div>`;

  if (view.wagonGroups.length === 0) body += `<p class="muted" style="margin-top:16px">Planlanacak kalan yok.</p>`;
  for (const g of view.wagonGroups) {
    const units = g.wagons.reduce((t, w) => t + w.units, 0);
    const admt = g.wagons.reduce((t, w) => t + w.slices.reduce((a, x) => a + x.admt, 0), 0);
    body += `<h2>${esc(g.product)}</h2><table><thead><tr><th style="width:60px">Vagon #</th><th>Sipariş</th><th>Müşteri</th><th class="r">Unit</th><th class="r">ADMT (kg, tahmini)</th><th>Not</th></tr></thead><tbody>`;
    for (const w of g.wagons) {
      w.slices.forEach((sl, j) => {
        const note = noteText(w, j);
        body += `<tr class="wagon-break${w.shared ? ' shared' : ''}">${j === 0 ? `<td class="b" rowspan="${w.slices.length}">${w.no}</td>` : ''}
          <td>${esc(sl.file_no)}</td><td>${esc(sl.customer_name)}</td><td class="r b">${sl.units}</td><td class="r">${fmt(KG(sl.admt))}</td>
          <td class="tag ${w.shared ? 'violet' : 'amber'}">${esc(note)}</td></tr>`;
      });
    }
    body += `</tbody><tfoot><tr><td>Toplam</td><td colspan="2">${g.wagons.length} vagon · ${g.wagons.filter(w => w.shared).length} ortak</td><td class="r">${units}</td><td class="r">${fmt(KG(admt))}</td><td></td></tr></tfoot></table>`;
  }

  if (planned.length > 0) {
    body += `<h2>Vagon no'su belli (Planlandı)</h2><table><thead><tr><th>Vagon / Plaka</th><th>Sipariş</th><th class="r">Unit</th><th class="r">ADMT (kg)</th></tr></thead><tbody>`;
    for (const p of planned) body += `<tr><td class="b">${esc(p.plate_no)}</td><td>${esc(p.file_no)}</td><td class="r">${p.units}</td><td class="r">${fmt(KG(p.admt))}</td></tr>`;
    body += `</tbody></table>`;
  }
  body += `<footer>Kalan siparişler sırayla ${UNITS_PER_WAGON} unit'lik vagonlara bölünür; bir siparişin son vagonu dolmazsa sonraki siparişle paylaşılır. ADMT, ürünün unit başına ortalamasıyla tahmin edilmiştir.</footer>`;
  openPrint(`Vagon Planı — ${warehouseName}`, body);
}

// ── 3) Sipariş yükleme dökümü ─────────────────────────────────────────────────
export interface OrderStatementInput {
  progress: OrderProgress;
  plates: StockPlate[];
  productName: string;
  warehouseName: string;
  companyName: string;
  stockTotal: Qty;
  shortage: number;
}

/** Döküm toplamı yalnızca bir durumun satırları (Yüklenen KPI'si ile aynı tutar) */
function totals(rows: StockPlate[], status: StockPlate['load_status']) {
  const r = rows.filter(x => x.load_status === status);
  return {
    count: r.length,
    units: r.reduce((a, x) => a + x.units, 0),
    bales: r.reduce((a, x) => a + balesOf(x.units, x.bales), 0),
    gross: r.reduce((a, x) => a + x.gross_weight_kg, 0),
    admt: r.reduce((a, x) => a + x.admt, 0),
  };
}

const stockState = (i: OrderStatementInput) =>
  i.progress.remaining.admt === 0 ? 'Tamamlandı' : i.shortage > 0 ? `Stok eksik: ${fmt(KG(i.shortage))} kg` : 'Stok yeterli';

export function printOrderStatement(i: OrderStatementInput, win?: Window | null) {
  const p = i.progress;
  const rows = [...i.plates].sort(byDate);
  const loaded = totals(rows, 'loaded');
  const pending = totals(rows, 'pending');
  let body = head('Yükleme Dökümü', `${p.order.file_no} · ${p.order.customer_name} · ${i.productName} · ${i.warehouseName}`, i.companyName);
  body += `<div class="kpis">
    <div class="kpi"><div class="l">Talep</div><div class="v">${fmt(KG(p.demand.admt))} kg</div><div class="muted">≈ ${fmt(p.demand.units)} unit</div></div>
    <div class="kpi"><div class="l">Yüklenen</div><div class="v">${fmt(KG(p.loaded.admt))} kg</div><div class="muted">${fmt(p.loaded.units)} unit</div></div>
    <div class="kpi"><div class="l">Beklemede</div><div class="v">${fmt(KG(p.pending.admt))} kg</div><div class="muted">${fmt(p.pending.units)} unit</div></div>
    <div class="kpi"><div class="l">Kalan</div><div class="v">${fmt(KG(p.remaining.admt))} kg</div><div class="muted">≈ ${fmt(p.remaining.units)} unit · ${esc(stockState(i))}</div></div>
  </div>
  <h2>Yüklemeler</h2>
  <table><thead><tr><th>#</th><th>Tarih</th><th>Vagon / Plaka</th><th>Dosya</th><th class="r">Unit</th><th class="r">Balya</th><th class="r">Brüt (kg)</th><th class="r">ADMT (kg)</th><th>Durum</th></tr></thead><tbody>`;
  if (rows.length === 0) body += `<tr><td colspan="9" class="muted">Henüz yükleme yok.</td></tr>`;
  rows.forEach((r, n) => {
    const tone = r.load_status === 'loaded' ? 'green' : r.load_status === 'pending' ? 'amber' : 'gray';
    body += `<tr><td class="muted">${n + 1}</td><td>${trDate(r.loaded_date)}</td><td class="b">${esc(r.plate_no)}</td><td class="muted">${esc(r.file_no)}</td>
      <td class="r">${r.units}</td><td class="r">${balesOf(r.units, r.bales)}</td><td class="r">${fmt(Math.round(r.gross_weight_kg))}</td><td class="r">${fmt(KG(r.admt))}</td>
      <td class="tag ${tone}">${esc(statusLabel(r.load_status))}</td></tr>`;
  });
  const foot = (label: string, t: ReturnType<typeof totals>) =>
    `<tr><td colspan="4">${label} (${t.count} satır)</td><td class="r">${t.units}</td><td class="r">${t.bales}</td><td class="r">${fmt(Math.round(t.gross))}</td><td class="r">${fmt(KG(t.admt))}</td><td></td></tr>`;
  body += `</tbody><tfoot>${foot('Toplam yüklenen', loaded)}${pending.count ? foot('Beklemede', pending) : ''}</tfoot></table>
  <footer>Kalan = talep − yüklenen (beklemede kalanı düşürmez); 1.000 kg altı fark 0 sayılır. Depodaki toplam stok: ${fmt(i.stockTotal.units)} unit · ${fmt(KG(i.stockTotal.admt))} kg.</footer>`;
  openPrint(`Yükleme Dökümü — ${p.order.file_no}`, body, win);
}

export async function exportOrderStatementExcel(i: OrderStatementInput) {
  const XLSX = await loadXlsx();
  const p = i.progress;
  const rows = [...i.plates].sort(byDate);
  const aoa: (string | number | null)[][] = [
    [`Yükleme Dökümü — ${p.order.file_no}`],
    [`${p.order.customer_name} · ${i.productName} · ${i.warehouseName} · ${trDate(today())}`],
    [],
    ['', 'Unit', 'ADMT (kg)'],
    ['Talep', p.demand.units, KG(p.demand.admt)],
    ['Yüklenen', p.loaded.units, KG(p.loaded.admt)],
    ['Beklemede', p.pending.units, KG(p.pending.admt)],
    ['Kalan', p.remaining.units, KG(p.remaining.admt)],
    ['Stok durumu', stockState(i)],
    [],
    ['#', 'Tarih', 'Vagon / Plaka', 'Dosya', 'Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)', 'Durum'],
    ...rows.map((r, n) => [n + 1, trDate(r.loaded_date), r.plate_no, r.file_no, r.units, balesOf(r.units, r.bales), Math.round(r.gross_weight_kg), KG(r.admt), statusLabel(r.load_status)]),
    ...(['loaded', 'pending'] as const).map(st => totals(rows, st)).filter((t, k) => k === 0 || t.count > 0).map((t, k) =>
      [k === 0 ? 'Toplam yüklenen' : 'Beklemede', null, `${t.count} satır`, null, t.units, t.bales, Math.round(t.gross), KG(t.admt), null]),
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(XLSX, aoa, [14, 11, 18, 26, 8, 8, 12, 12, 12]), 'Yükleme Dökümü');
  XLSX.writeFile(wb, `yukleme-dokumu-${slug(p.order.file_no)}-${today()}.xlsx`);
}
