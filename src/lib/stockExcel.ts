/**
 * Stok raporlarının biçimli Excel çıktısı (exceljs). Yalnızca Excel alınırken yüklenir.
 * Görünüm: lacivert başlık bandı, açık gri tablo başlığı, zebra satırlar, binlik ayraçlı
 * sayılar, kalın toplam satırları, durum renkleri (Yüklendi yeşil, Beklemede amber).
 */
import ExcelJS from 'exceljs';
import { balesOf, BALES_PER_UNIT, DEFAULT_WAGON_CAPACITY, capacityText, type Qty, type StockPlate } from './stock';
import {
  byDate, noteText, totals, stockState, statusLabel,
  type StockReportView, type OrderStatementInput,
} from './stockReports';

const KG = (t: number) => Math.round(t * 1000);
const trDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);

// ── Renkler (uygulama: lacivert ana vurgu, yeşil/amber durum) ──
const NAVY = 'FF1E3A8A';
const C = {
  headFill: 'FFF3F4F6', zebra: 'FFF9FAFB', totalFill: 'FFE5E7EB', keyFill: 'FFDBEAFE', shared: 'FFF3F4F6',
  border: 'FFE5E7EB', text: 'FF111827', muted: 'FF6B7280',
  green: 'FF15803D', amber: 'FFB45309', red: 'FFB91C1C', violet: 'FF6D28D9', gray: 'FF6B7280',
};
const NUM = '#,##0';
const FONT = 'Arial';

type Cell = string | number | null;
type Align = 'left' | 'right' | 'center';
interface Col { header: string; width: number; align?: Align; num?: boolean }

const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = (argb = C.border): Partial<ExcelJS.Border> => ({ style: 'thin', color: { argb } });

function newSheet(wb: ExcelJS.Workbook, name: string, cols: number[], landscape = false) {
  const ws = wb.addWorksheet(name, {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
  });
  ws.columns = cols.map(width => ({ width }));
  return ws;
}

/** Başlık bandı: 1. satır lacivert bant + beyaz başlık, 2. satır gri alt bilgi. Sonraki boş satır numarasını döner. */
function titleBlock(ws: ExcelJS.Worksheet, ncols: number, title: string, sub: string, company: string): number {
  ws.mergeCells(1, 1, 1, ncols);
  const t = ws.getCell(1, 1);
  t.value = title;
  t.font = { name: FONT, size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  t.fill = fill(NAVY);
  t.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 30;
  ws.mergeCells(2, 1, 2, ncols);
  const s = ws.getCell(2, 1);
  s.value = [company, sub, `Rapor tarihi: ${trDate(today())}`].filter(Boolean).join('   ·   ');
  s.font = { name: FONT, size: 9, color: { argb: C.muted } };
  s.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(2).height = 18;
  return 4;
}

/** Bölüm başlığı (küçük, kalın, lacivert) */
function section(ws: ExcelJS.Worksheet, row: number, text: string): number {
  const c = ws.getCell(row, 1);
  c.value = text.toLocaleUpperCase('tr');
  c.font = { name: FONT, size: 9, bold: true, color: { argb: NAVY } };
  ws.getRow(row).height = 18;
  return row + 1;
}

interface TableOpts {
  /** Satır bazında stil: dolgu, kalın, belirli kolon rengi */
  rowStyle?: (i: number) => { fill?: string; bold?: boolean; colors?: Record<number, string>; italic?: boolean } | undefined;
  totals?: { values: Cell[]; label?: string }[];
  autoFilter?: boolean;
  freeze?: boolean;
}

/** Tablo: başlık satırı + veri satırları + toplam satırları. Sonraki boş satır numarasını döner. */
function table(ws: ExcelJS.Worksheet, start: number, cols: Col[], rows: Cell[][], o: TableOpts = {}): number {
  const head = ws.getRow(start);
  cols.forEach((c, k) => {
    const cell = head.getCell(k + 1);
    cell.value = c.header;
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: C.text } };
    cell.fill = fill(C.headFill);
    cell.alignment = { vertical: 'middle', horizontal: c.align ?? (c.num ? 'right' : 'left'), wrapText: true };
    cell.border = { top: thin('FF9CA3AF'), bottom: thin('FF9CA3AF') };
  });
  head.height = 30;

  rows.forEach((r, i) => {
    const row = ws.getRow(start + 1 + i);
    const st = o.rowStyle?.(i);
    cols.forEach((c, k) => {
      const cell = row.getCell(k + 1);
      cell.value = r[k] ?? null;
      cell.font = { name: FONT, size: 10, bold: !!st?.bold, italic: !!st?.italic, color: { argb: st?.colors?.[k] ?? C.text } };
      cell.alignment = { vertical: 'middle', horizontal: c.align ?? (c.num ? 'right' : 'left') };
      if (c.num) cell.numFmt = NUM;
      cell.border = { bottom: thin() };
      const bg = st?.fill ?? (i % 2 === 1 ? C.zebra : undefined);
      if (bg) cell.fill = fill(bg);
    });
    row.height = 18;
  });

  let next = start + 1 + rows.length;
  for (const t of o.totals ?? []) {
    const row = ws.getRow(next);
    cols.forEach((c, k) => {
      const cell = row.getCell(k + 1);
      cell.value = t.values[k] ?? null;
      cell.font = { name: FONT, size: 10, bold: true, color: { argb: C.text } };
      cell.fill = fill(C.totalFill);
      cell.alignment = { vertical: 'middle', horizontal: c.align ?? (c.num ? 'right' : 'left') };
      if (c.num) cell.numFmt = NUM;
      cell.border = { top: thin('FF6B7280'), bottom: thin('FF6B7280') };
    });
    row.height = 20;
    next++;
  }

  if (o.autoFilter && rows.length > 0) ws.autoFilter = { from: { row: start, column: 1 }, to: { row: start + rows.length, column: cols.length } };
  if (o.freeze) ws.views = [{ state: 'frozen', ySplit: start, showGridLines: false }];
  return next + 1;
}

/** Etiket : değer satırları (özet kutusu) */
function kv(ws: ExcelJS.Worksheet, start: number, pairs: [string, Cell, string?][], valueCol = 2): number {
  pairs.forEach(([label, value, color], i) => {
    const row = ws.getRow(start + i);
    const l = row.getCell(1);
    l.value = label;
    l.font = { name: FONT, size: 10, color: { argb: C.muted } };
    const v = row.getCell(valueCol);
    v.value = value;
    v.font = { name: FONT, size: 11, bold: true, color: { argb: color ?? C.text } };
    v.alignment = { horizontal: typeof value === 'number' ? 'right' : 'left' };
    if (typeof value === 'number') v.numFmt = NUM;
    [l, v].forEach(c => { c.border = { bottom: { style: 'hair', color: { argb: C.border } } }; });
    row.height = 18;
  });
  return start + pairs.length + 1;
}

const statusColor = (s: StockPlate['load_status']) => (s === 'loaded' ? C.green : s === 'pending' ? C.amber : C.gray);
const qtyCells = (q: Qty): Cell[] => [q.units, q.bales, Math.round(q.gross), KG(q.admt)];

async function download(wb: ExcelJS.Workbook, name: string) {
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── 1) Stok durumu ────────────────────────────────────────────────────────────
export function buildStockWorkbook(view: StockReportView, warehouseName: string, companyName = ''): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = companyName || 'Stok';
  wb.created = new Date();
  const scope = view.selected?.name ?? 'Tüm ürünler';
  const sub = `${warehouseName} · ${scope}`;
  const s = view.summary;
  const diff = s.total.admt - view.totalNeed;

  // Stok
  {
    const ws = newSheet(wb, 'Stok', [36, 22, 12, 12, 15, 15, 15]);
    let r = titleBlock(ws, 7, 'Stok Durumu', sub, companyName);
    r = section(ws, r, `Depo özeti · 1 unit = ${BALES_PER_UNIT} balya · vagon: ${capacityText(view.capacity ?? DEFAULT_WAGON_CAPACITY)}`);
    const summaryRows: Cell[][] = [
      ['Gelen', ...qtyCells(s.incoming)],
      ['Yüklenen', ...qtyCells(s.loaded)],
      ['Beklemede', ...qtyCells(s.pending)],
      ['Depoda kalan', ...qtyCells(s.remaining)],
      ['Toplam stok (kalan + beklemede)', ...qtyCells(s.total)],
      ['Siparişlerin kalanı', view.totalNeedUnits, null, null, KG(view.totalNeed)],
      ['Fark (stok − kalan)', s.total.units - view.totalNeedUnits, null, null, KG(diff)],
    ];
    r = table(ws, r, [
      { header: 'Kalem', width: 36 }, { header: 'Unit', width: 22, num: true }, { header: 'Balya', width: 12, num: true },
      { header: 'Brüt (kg)', width: 12, num: true }, { header: 'ADMT (kg)', width: 15, num: true },
    ], summaryRows, {
      rowStyle: i => i === 4 ? { fill: C.keyFill, bold: true }
        : i === 6 ? { bold: true, colors: { 1: diff >= 0 ? C.green : C.red, 4: diff >= 0 ? C.green : C.red } }
        : i === 3 ? { bold: true } : undefined,
    });

    r = section(ws, r, 'Stok girişleri');
    const rec = view.receipts;
    r = table(ws, r, [
      { header: 'Part', width: 36 }, { header: 'Ürün', width: 22 }, { header: 'Tarih', width: 12, align: 'center' },
      { header: 'Unit', width: 12, num: true }, { header: 'Balya', width: 15, num: true }, { header: 'Brüt (kg)', width: 15, num: true }, { header: 'ADMT (kg)', width: 15, num: true },
    ], rec.map(x => [x.part_name, view.productName(x.product_id), trDate(x.receipt_date), x.units, balesOf(x.units, x.bales), Math.round(x.gross_weight_kg), KG(x.admt)]), {
      totals: [{ values: ['Toplam', `${rec.length} giriş`, null, s.incoming.units, s.incoming.bales, Math.round(s.incoming.gross), KG(s.incoming.admt)] }],
    });

    if (!view.selected && view.products.length > 1) {
      r = section(ws, r, 'Ürün bazında');
      table(ws, r, [
        { header: 'Ürün', width: 36 }, { header: 'Gelen unit', width: 22, num: true }, { header: 'Yüklenen unit', width: 12, num: true },
        { header: 'Beklemede unit', width: 12, num: true }, { header: 'Kalan unit', width: 15, num: true }, { header: 'Toplam stok (kg)', width: 15, num: true },
      ], view.products.map(p => { const q = p.pv.summary; return [p.name, q.incoming.units, q.loaded.units, q.pending.units, q.remaining.units, KG(q.total.admt)]; }));
    }
  }

  // Siparişler
  {
    const cols: Col[] = [
      { header: 'Sipariş', width: 26 }, { header: 'Müşteri', width: 24 }, { header: 'Ürün', width: 22 },
      { header: 'Talep\nunit', width: 9, num: true }, { header: 'Talep\n(kg)', width: 12, num: true },
      { header: 'Yüklenen\nunit', width: 10, num: true }, { header: 'Yüklenen\n(kg)', width: 12, num: true }, { header: 'Yüklenen\nbrüt (kg)', width: 12, num: true },
      { header: 'Beklemede\nunit', width: 11, num: true }, { header: 'Beklemede\n(kg)', width: 12, num: true },
      { header: 'Kalan\nunit', width: 9, num: true }, { header: 'Kalan\n(kg)', width: 12, num: true }, { header: 'Stok durumu', width: 18 },
    ];
    const ws = newSheet(wb, 'Siparişler', cols.map(c => c.width), true);
    let r = titleBlock(ws, cols.length, 'Siparişler — Yüklenen / Kalan', sub, companyName);
    r = kv(ws, r, [
      ['Toplam kalan talep ADMT (kg)', KG(view.totalNeed)],
      ['Toplam stoğumuz ADMT (kg)', KG(s.total.admt)],
      ['Fark (stok − talep)', KG(diff), diff >= 0 ? C.green : C.red],
    ], 3);
    const states = view.progress.map(p => {
      const sh = view.alloc.get(p.order.id)?.shortage ?? 0;
      return p.remaining.admt === 0 ? { t: 'Tamamlandı', c: C.gray } : sh > 0 ? { t: `Eksik ${KG(sh).toLocaleString('tr-TR')} kg`, c: C.amber } : { t: 'Yeterli', c: C.green };
    });
    const P = view.progress;
    const sum = (f: (p: typeof P[number]) => number) => P.reduce((a, p) => a + f(p), 0);
    table(ws, r, cols, P.map((p, i) => [
      p.order.file_no, p.order.customer_name, view.productName(p.order.product_id), p.demand.units, KG(p.demand.admt),
      p.loaded.units, KG(p.loaded.admt), Math.round(p.loaded.gross), p.pending.units, KG(p.pending.admt),
      p.remaining.units, KG(p.remaining.admt), states[i].t,
    ]), {
      rowStyle: i => ({ colors: { 12: states[i].c, 10: P[i].remaining.units ? C.text : C.gray, 11: P[i].remaining.admt ? C.text : C.gray }, fill: i % 2 ? C.zebra : undefined }),
      totals: [{ values: ['Toplam', `${P.length} sipariş`, null, sum(p => p.demand.units), KG(sum(p => p.demand.admt)),
        sum(p => p.loaded.units), KG(sum(p => p.loaded.admt)), Math.round(sum(p => p.loaded.gross)), sum(p => p.pending.units), KG(sum(p => p.pending.admt)),
        sum(p => p.remaining.units), KG(sum(p => p.remaining.admt)), null] }],
      freeze: true,
    });
  }

  // Vagon Planı
  {
    const cols: Col[] = [
      { header: 'Ürün', width: 22 }, { header: 'Vagon #', width: 9, align: 'center' }, { header: 'Sipariş', width: 24 },
      { header: 'Müşteri', width: 24 }, { header: 'Unit', width: 8, num: true }, { header: 'ADMT (kg)\ntahmini', width: 13, num: true },
      { header: 'Doluluk', width: 10, align: 'center' }, { header: 'Vagon No\n(elle)', width: 18 }, { header: 'Not', width: 30 },
    ];
    const ws = newSheet(wb, 'Vagon Planı', cols.map(c => c.width), true);
    const all = view.wagonGroups.flatMap(g => g.wagons);
    let r = titleBlock(ws, cols.length, 'Vagon Planı', sub, companyName);
    r = kv(ws, r, [
      ['Gereken vagon', all.length],
      ['Ortak vagon', all.filter(w => w.shared).length],
      ['Yüklenecek unit', all.reduce((a, w) => a + w.units, 0)],
      ['Vagon kapasitesi', capacityText(view.capacity ?? DEFAULT_WAGON_CAPACITY)],
    ], 3);
    const rows: Cell[][] = [];
    const meta: { shared: boolean; part: boolean; first: boolean }[] = [];
    for (const g of view.wagonGroups) {
      for (const w of g.wagons) {
        w.slices.forEach((sl, j) => {
          rows.push([g.product, j === 0 ? w.no : null, sl.file_no, sl.customer_name, sl.units, KG(sl.admt), j === 0 ? `${w.units}/${w.capacity}` : null, null, noteText(w, j)]);
          meta.push({ shared: w.shared, part: w.units < w.capacity, first: j === 0 });
        });
      }
    }
    const end = table(ws, r, cols, rows, {
      rowStyle: i => ({
        fill: meta[i].shared ? C.shared : undefined,
        colors: { 1: NAVY, 8: meta[i].shared ? C.violet : C.amber, 6: meta[i].part && !meta[i].shared ? C.amber : C.text },
      }),
      totals: [{ values: ['Toplam', `${all.length} vagon`, null, null, all.reduce((a, w) => a + w.units, 0), KG(all.reduce((a, w) => a + w.slices.reduce((b, x) => b + x.admt, 0), 0)), null, null, `${all.filter(w => w.shared).length} ortak vagon`] }],
      freeze: true,
    });
    // Vagon # kalın; elle doldurulacak kolon noktalı alt çizgi
    rows.forEach((_, i) => {
      const row = ws.getRow(r + 1 + i);
      row.getCell(2).font = { name: FONT, size: 11, bold: true, color: { argb: NAVY } };
      row.getCell(8).border = { bottom: { style: 'dotted', color: { argb: 'FF9CA3AF' } } };
    });
    ws.getCell(end, 1).value = 'Ortak vagon (gri satırlar): bir siparişin son vagonu dolmayınca kalan yer sıradaki siparişe verilir. ADMT, ürünün unit başına ortalamasıyla tahmin edilmiştir.';
    ws.getCell(end, 1).font = { name: FONT, size: 8, italic: true, color: { argb: C.muted } };
  }

  // Yüklemeler
  {
    const cols: Col[] = [
      { header: 'Tarih', width: 11, align: 'center' }, { header: 'Vagon / Plaka', width: 18 }, { header: 'Alıcı', width: 24 },
      { header: 'Sipariş', width: 24 }, { header: 'Ürün', width: 22 }, { header: 'Unit', width: 8, num: true }, { header: 'Balya', width: 8, num: true },
      { header: 'Brüt (kg)', width: 12, num: true }, { header: 'ADMT (kg)', width: 12, num: true }, { header: 'Durum', width: 12 },
    ];
    const ws = newSheet(wb, 'Yüklemeler', cols.map(c => c.width), true);
    const r = titleBlock(ws, cols.length, 'Yüklemeler', sub, companyName);
    const customer = new Map(view.progress.map(p => [p.order.id, p.order.customer_name]));
    const plates = [...view.plates].sort(byDate);
    const lt = totals(plates, 'loaded');
    const pt = totals(plates, 'pending');
    table(ws, r, cols, plates.map(p => [
      trDate(p.loaded_date), p.plate_no, customer.get(p.order_id) ?? '', p.file_no, view.productName(p.product_id),
      p.units, balesOf(p.units, p.bales), Math.round(p.gross_weight_kg), KG(p.admt), statusLabel(p.load_status),
    ]), {
      rowStyle: i => ({ colors: { 9: statusColor(plates[i].load_status) }, bold: false, fill: i % 2 ? C.zebra : undefined }),
      totals: [
        { values: ['Yüklenen', `${lt.count} satır`, null, null, null, lt.units, lt.bales, Math.round(lt.gross), KG(lt.admt), null] },
        ...(pt.count ? [{ values: ['Beklemede', `${pt.count} satır`, null, null, null, pt.units, pt.bales, Math.round(pt.gross), KG(pt.admt), null] as Cell[] }] : []),
      ],
      freeze: true,
    });
  }

  return wb;
}

export async function exportStockExcel(view: StockReportView, warehouseName: string, companyName = '') {
  const wb = buildStockWorkbook(view, warehouseName, companyName);
  await download(wb, `stok-${slug(warehouseName)}-${slug(view.selected?.name ?? 'Tüm ürünler')}-${today()}.xlsx`);
}

// ── 3) Sipariş yükleme dökümü ─────────────────────────────────────────────────
export function buildOrderStatementWorkbook(i: OrderStatementInput): ExcelJS.Workbook {
  const p = i.progress;
  const wb = new ExcelJS.Workbook();
  wb.creator = i.companyName || 'Stok';
  wb.created = new Date();
  const cols: Col[] = [
    { header: '#', width: 6, align: 'center' }, { header: 'Tarih', width: 11, align: 'center' }, { header: 'Vagon / Plaka', width: 20 },
    { header: 'Dosya', width: 26 }, { header: 'Unit', width: 9, num: true }, { header: 'Balya', width: 9, num: true },
    { header: 'Brüt (kg)', width: 13, num: true }, { header: 'ADMT (kg)', width: 13, num: true }, { header: 'Durum', width: 12 },
  ];
  const ws = newSheet(wb, 'Yükleme Dökümü', cols.map(c => c.width));
  let r = titleBlock(ws, cols.length, `Yükleme Dökümü — ${p.order.file_no}`, `${p.order.customer_name} · ${i.productName} · ${i.warehouseName}`, i.companyName);

  // Özet: etiket B:D birleşik, Unit E, ADMT H
  r = section(ws, r, 'Özet');
  const state = stockState(i);
  const stateColor = p.remaining.admt === 0 ? C.gray : i.shortage > 0 ? C.amber : C.green;
  const sumRows: [string, number | string, number | null, boolean][] = [
    ['Talep', p.demand.units, KG(p.demand.admt), false],
    ['Yüklenen', p.loaded.units, KG(p.loaded.admt), false],
    ['Beklemede', p.pending.units, KG(p.pending.admt), false],
    ['Kalan', p.remaining.units, KG(p.remaining.admt), true],
    ['Stok durumu', state, null, true],
  ];
  const hdr = ws.getRow(r);
  ([[2, 'Kalem'], [5, 'Unit'], [8, 'ADMT (kg)']] as const).forEach(([c, t]) => {
    const cell = hdr.getCell(c); cell.value = t;
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: C.text } };
    cell.alignment = { horizontal: c === 2 ? 'left' : 'right' };
  });
  for (let c = 2; c <= 8; c++) { const cell = hdr.getCell(c); cell.fill = fill(C.headFill); cell.border = { top: thin('FF9CA3AF'), bottom: thin('FF9CA3AF') }; }
  ws.mergeCells(r, 2, r, 4);
  hdr.height = 20;
  sumRows.forEach(([label, u, a, strong], k) => {
    const row = ws.getRow(r + 1 + k);
    ws.mergeCells(r + 1 + k, 2, r + 1 + k, 4);
    const isState = typeof u === 'string';
    if (isState) ws.mergeCells(r + 1 + k, 5, r + 1 + k, 8);
    row.getCell(2).value = label;
    row.getCell(5).value = u;
    if (!isState) row.getCell(8).value = a;
    for (let c = 2; c <= 8; c++) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 10, bold: strong, color: { argb: isState && c >= 5 ? stateColor : C.text } };
      cell.alignment = { horizontal: c === 2 ? 'left' : isState ? 'right' : 'right', vertical: 'middle' };
      if (!isState && (c === 5 || c === 8)) cell.numFmt = NUM;
      cell.border = { bottom: thin() };
      if (label === 'Kalan') cell.fill = fill(C.keyFill);
    }
    row.height = 18;
  });
  r += sumRows.length + 2;

  r = section(ws, r, 'Yüklemeler');
  const rows = [...i.plates].sort(byDate);
  const lt = totals(rows, 'loaded');
  const pt = totals(rows, 'pending');
  r = table(ws, r, cols, rows.map((x, n) => [n + 1, trDate(x.loaded_date), x.plate_no, x.file_no, x.units, balesOf(x.units, x.bales), Math.round(x.gross_weight_kg), KG(x.admt), statusLabel(x.load_status)]), {
    rowStyle: k => ({ colors: { 8: statusColor(rows[k].load_status), 0: C.muted }, fill: k % 2 ? C.zebra : undefined }),
    totals: [
      { values: [null, 'Toplam yüklenen', `${lt.count} satır`, null, lt.units, lt.bales, Math.round(lt.gross), KG(lt.admt), null] },
      ...(pt.count ? [{ values: [null, 'Beklemede', `${pt.count} satır`, null, pt.units, pt.bales, Math.round(pt.gross), KG(pt.admt), null] as Cell[] }] : []),
    ],
  });
  ws.getCell(r, 1).value = `Kalan = talep − yüklenen (beklemede kalanı düşürmez); 1.000 kg altı fark 0 sayılır. Depodaki toplam stok: ${i.stockTotal.units} unit · ${KG(i.stockTotal.admt).toLocaleString('tr-TR')} kg.`;
  ws.getCell(r, 1).font = { name: FONT, size: 8, italic: true, color: { argb: C.muted } };
  return wb;
}

export async function exportOrderStatementExcel(i: OrderStatementInput) {
  await download(buildOrderStatementWorkbook(i), `yukleme-dokumu-${slug(i.progress.order.file_no)}-${today()}.xlsx`);
}
