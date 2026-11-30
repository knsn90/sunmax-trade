import { describe, it, expect, vi, beforeEach } from 'vitest';
import type ExcelJS from 'exceljs';
import { buildProductView, type StockPlate, type ReceiptLike, type OrderLike } from './stock';
import { printWagonPlan, printOrderStatement, type StockReportView } from './stockReports';
import { buildStockWorkbook, buildOrderStatementWorkbook } from './stockExcel';

const W = 'w';
const receipts = [{ warehouse_id: W, product_id: 'P', units: 100, bales: null, gross_weight_kg: 201000, admt: 200, part_name: 'Part 1', receipt_date: '2026-10-01' }] satisfies (ReceiptLike & { part_name: string; receipt_date: string })[];
const orders: OrderLike[] = [
  { id: 'a', file_no: 'PB-1', customer_name: 'Hesan <A&B>', tonnage_mt: 60, warehouse_id: W, product_id: 'P' },
  { id: 'b', file_no: 'PB-2', customer_name: 'Pish Bin', tonnage_mt: 40, warehouse_id: W, product_id: 'P' },
];
const plates: StockPlate[] = [
  { id: 'x', plate_no: '3378 001', warehouse_id: W, load_status: 'loaded', loaded_date: '2026-11-02', units: 24, bales: null, gross_weight_kg: 48200, admt: 48, file_id: 'a', file_no: 'PB-1', order_id: 'a', product_id: 'P' },
  { id: 'y', plate_no: '34 AB 12', warehouse_id: W, load_status: 'pending', loaded_date: null, units: 5, bales: 40, gross_weight_kg: 10050, admt: 10, file_id: 'a', file_no: 'PB-1', order_id: 'a', product_id: 'P' },
];

function view(): StockReportView {
  const pv = buildProductView(W, 'P', receipts, plates, orders);
  return {
    selected: { id: 'P', name: 'UPM Euca' },
    products: [{ id: 'P', name: 'UPM Euca', pv }],
    summary: pv.summary, progress: pv.progress, alloc: pv.alloc,
    wagonGroups: [{ product: 'UPM Euca', wagons: pv.wagons }],
    plates, receipts, totalNeed: pv.totalNeed, totalNeedUnits: pv.totalNeedUnits,
    productName: () => 'UPM Euca',
  };
}

let written = '';
beforeEach(() => {
  written = '';
  vi.stubGlobal('window', { open: () => ({ document: { write: (h: string) => { written = h; }, close: () => {} } }) });
});

/** Sayfadaki satırları değer dizisi olarak (1 tabanlı kolonlar → 0 tabanlı) */
const rowsOf = (ws: ExcelJS.Worksheet) => {
  const out: unknown[][] = [];
  ws.eachRow(r => out.push((r.values as unknown[]).slice(1)));
  return out;
};

describe('stok raporları', () => {
  it('stok Excel: 4 biçimli sayfa, kg cinsinden', () => {
    const wb = buildStockWorkbook(view(), 'Çağlayan', 'Sunplus');
    expect(wb.worksheets.map(w => w.name)).toEqual(['Stok', 'Siparişler', 'Vagon Planı', 'Yüklemeler']);
    const stok = wb.getWorksheet('Stok')!;
    expect(stok.getCell('A1').value).toBe('Stok Durumu');
    expect((stok.getCell('A1').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FF1E3A8A');
    const rows = rowsOf(stok);
    expect(rows.find(r => r[0] === 'Gelen')).toEqual(['Gelen', 100, 800, 201000, 200000]);
    expect(rows.find(r => String(r[0]).startsWith('Toplam stok'))?.[1]).toBe(76); // 100 − 24
    const ord = rowsOf(wb.getWorksheet('Siparişler')!);
    const pb1 = ord.find(r => r[0] === 'PB-1')!;
    expect(pb1[1]).toBe('Hesan <A&B>');
    expect(pb1[7]).toBe(48200);  // yüklenen brüt
    expect(pb1[11]).toBe(12000); // kalan 60 − 48 t
    const loads = rowsOf(wb.getWorksheet('Yüklemeler')!);
    expect(loads.find(r => r[1] === '3378 001')?.[2]).toBe('Hesan <A&B>');
    expect(loads.find(r => r[0] === 'Yüklenen')?.[8]).toBe(48000);
  });

  it('sipariş dökümü Excel: yüklenen toplamı yalnızca Yüklendi satırları', () => {
    const pv = buildProductView(W, 'P', receipts, plates, orders);
    const wb = buildOrderStatementWorkbook({ progress: pv.progress[0], plates, productName: 'UPM Euca', warehouseName: 'Çağlayan', companyName: 'X', stockTotal: pv.summary.total, shortage: 0 });
    const rows = rowsOf(wb.worksheets[0]);
    const total = rows.find(r => r[1] === 'Toplam yüklenen')!;
    expect(total[4]).toBe(24);
    expect(total[5]).toBe(192);
    expect(total[7]).toBe(48000);
    expect(rows.find(r => r[1] === 'Beklemede' && r[2] === '1 satır')?.[7]).toBe(10000);
  });

  it('Excel dosyası yazılabilir (geçerli xlsx)', async () => {
    const buf = await buildStockWorkbook(view(), 'Çağlayan').xlsx.writeBuffer();
    expect(buf.byteLength).toBeGreaterThan(5000);
  });

  it('yazdırma HTML: metin kaçışlı, vagon ve döküm içeriği', () => {
    printWagonPlan(view(), 'Çağlayan', { company_name: 'Sunplus', logo_url: '', address_line1: '', address_line2: '', email: '' });
    expect(written).toContain('VAGON PLANI');
    expect(written).toContain('SİPARİŞLERE GÖRE');
    expect(written).toContain('Print / PDF'); // uygulamanın belge çerçevesi
    expect(written).toContain('Hesan &lt;A&amp;B&gt;');
    expect(written).not.toContain('Hesan <A&B>');
    const pv = buildProductView(W, 'P', receipts, plates, orders);
    printOrderStatement({ progress: pv.progress[0], plates, productName: 'UPM Euca', warehouseName: 'Çağlayan', companyName: 'Sunplus', stockTotal: pv.summary.total, shortage: 0 });
    expect(written).toContain('Yükleme Dökümü');
    expect(written).toContain('3378 001');
    expect(written).toContain('Beklemede');
  });
});
