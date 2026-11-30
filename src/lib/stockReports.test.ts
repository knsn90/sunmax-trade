import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as XLSX from 'xlsx';
import { buildProductView, type StockPlate, type ReceiptLike, type OrderLike } from './stock';
import { exportStockExcel, exportOrderStatementExcel, printWagonPlan, printOrderStatement, type StockReportView } from './stockReports';

vi.mock('xlsx', async (orig) => {
  const real = await orig<typeof import('xlsx')>();
  return { ...real, writeFile: vi.fn() };
});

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
  vi.mocked(XLSX.writeFile).mockClear();
  vi.stubGlobal('window', { open: () => ({ document: { write: (h: string) => { written = h; }, close: () => {} } }) });
});

describe('stok raporları', () => {
  it('stok Excel: 4 sayfa, kg cinsinden', async () => {
    await exportStockExcel(view(), 'Çağlayan');
    const [wb, name] = vi.mocked(XLSX.writeFile).mock.calls[0] as [XLSX.WorkBook, string];
    expect(wb.SheetNames).toEqual(['Stok', 'Siparişler', 'Vagon Planı', 'Yüklemeler']);
    expect(name).toMatch(/^stok-Çağlayan-UPM-Euca-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const stok = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets.Stok, { header: 1 });
    expect(stok.find(r => r[0] === 'Gelen')).toEqual(['Gelen', 100, 800, 201000, 200000]);
    // toplam = kalan + beklemede = 100 − 24
    expect(stok.find(r => String(r[0]).startsWith('Toplam stok'))?.[1]).toBe(76);
    const ord = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Siparişler'], { header: 1 });
    const pb1 = ord.find(r => r[0] === 'PB-1')!;
    expect(pb1[1]).toBe('Hesan <A&B>');
    expect(pb1[7]).toBe(48200);  // yüklenen brüt
    expect(pb1[11]).toBe(12000); // kalan 60 − 48 t
    const loads = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets['Yüklemeler'], { header: 1 });
    expect(loads[1][2]).toBe('Hesan <A&B>');
  });

  it('sipariş dökümü Excel: satırlar ve toplam', async () => {
    const pv = buildProductView(W, 'P', receipts, plates, orders);
    await exportOrderStatementExcel({ progress: pv.progress[0], plates, productName: 'UPM Euca', warehouseName: 'Çağlayan', companyName: 'X', stockTotal: pv.summary.total, shortage: 0 });
    const [wb] = vi.mocked(XLSX.writeFile).mock.calls[0];
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    // Toplam yalnızca Yüklendi satırları (Yüklenen KPI'si ile aynı); beklemede ayrı satır
    const total = rows.find(r => r[0] === 'Toplam yüklenen')!;
    expect(total[4]).toBe(24);
    expect(total[5]).toBe(192);
    expect(total[7]).toBe(48000);
    expect(rows.find(r => r[0] === 'Beklemede' && r[2] === '1 satır')?.[7]).toBe(10000);
  });

  it('yazdırma HTML: metin kaçışlı, vagon ve döküm içeriği', () => {
    printWagonPlan(view(), 'Çağlayan', 'Sunplus');
    expect(written).toContain('Vagon Planı');
    expect(written).toContain('Hesan &lt;A&amp;B&gt;');
    expect(written).not.toContain('Hesan <A&B>');
    const pv = buildProductView(W, 'P', receipts, plates, orders);
    printOrderStatement({ progress: pv.progress[0], plates, productName: 'UPM Euca', warehouseName: 'Çağlayan', companyName: 'Sunplus', stockTotal: pv.summary.total, shortage: 0 });
    expect(written).toContain('Yükleme Dökümü');
    expect(written).toContain('3378 001');
    expect(written).toContain('Beklemede');
  });
});
