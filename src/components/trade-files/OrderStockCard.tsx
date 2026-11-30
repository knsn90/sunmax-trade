/**
 * Sipariş detayı — Stok kartı: siparişin deposu, talep / yüklenen / beklemede / kalan
 * ve depodaki stoğun bu siparişe yetip yetmediği. Kurallar: src/lib/stock.ts
 * Depo kolonu ayrı sorguyla okunur; migration yoksa kart görünmez (sipariş detayı etkilenmez).
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import { WarehouseIcon, PrinterIcon, FileExportIcon } from '@hugeicons/core-free-icons';
import { fN } from '@/lib/formatters';
import { useOrderWarehouseId, useStockData, useWarehouses, useSetOrderWarehouse } from '@/hooks/useStock';
import { buildProductView, capacityOf } from '@/lib/stock';
import { useSettings } from '@/hooks/useSettings';
import { toast } from 'sonner';
import type { OrderStatementInput } from '@/lib/stockReports';
import { Sufficient } from '@/components/stock/Sufficient';

const kg = (t: number) => fN(t * 1000, 0);

export function OrderStockCard({ fileId, writable }: { fileId: string; writable: boolean }) {
  const { data: warehouseId, isError, isLoading } = useOrderWarehouseId(fileId);
  const { data: warehouses = [] } = useWarehouses();
  const { data } = useStockData(!!warehouseId);
  const setWh = useSetOrderWarehouse();

  const { data: settings } = useSettings();

  // Stok depo + ürün bazında: sipariş yalnızca kendi ürününün stoğuyla karşılaştırılır
  const view = useMemo(() => {
    if (!data || !warehouseId) return null;
    const order = data.orders.find(o => o.id === fileId);
    if (!order) return null;
    const wh = data.warehouses.find(w => w.id === warehouseId);
    const pv = buildProductView(warehouseId, order.product_id, data.receipts, data.plates, data.orders, capacityOf(wh), wh?.order_sequence);
    const mine = pv.progress.find(p => p.order.id === fileId);
    return { summary: pv.summary, mine, suff: pv.alloc.get(fileId), order, plates: data.plates.filter(p => p.order_id === fileId) };
  }, [data, warehouseId, fileId]);

  const report = (): OrderStatementInput | null => view?.mine ? {
    progress: view.mine,
    plates: view.plates,
    productName: view.order.product_name,
    warehouseName: warehouses.find(w => w.id === warehouseId)?.name ?? '',
    companyName: settings?.company_name ?? '',
    settings,
    stockTotal: view.summary.total,
    shortage: view.suff?.shortage ?? 0,
  } : null;

  if (isError || isLoading) return null;
  if (!warehouseId && (!writable || !warehouses.some(w => w.is_active))) return null;

  const m = view?.mine;
  const rows: { label: string; value: string; strong?: boolean }[] = m ? [
    { label: 'Talep', value: `${fN(m.demand.units, 0)} unit · ${kg(m.demand.admt)} kg` },
    { label: 'Yüklenen', value: `${fN(m.loaded.units, 0)} unit · ${kg(m.loaded.admt)} kg` },
    ...(m.pending.units > 0 ? [{ label: 'Beklemede', value: `${fN(m.pending.units, 0)} unit · ${kg(m.pending.admt)} kg` }] : []),
    { label: 'Kalan', value: `${fN(m.remaining.units, 0)} unit · ${kg(m.remaining.admt)} kg`, strong: true },
    { label: `Depoda toplam stok${view!.order.product_name ? ` (${view!.order.product_name})` : ''}`, value: `${fN(view!.summary.total.units, 0)} unit · ${kg(view!.summary.total.admt)} kg` },
  ] : [];

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={WarehouseIcon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Stok</span>
        </div>
        <div className="flex items-center gap-2">
          {writable ? (
            <select
              value={warehouseId ?? ''}
              disabled={setWh.isPending}
              onChange={e => setWh.mutate({ fileId, warehouseId: e.target.value || null })}
              className="h-8 rounded-lg bg-gray-100 hover:bg-gray-200 px-2 text-[12px] font-semibold text-gray-700 outline-none"
            >
              <option value="">Depo yok (stok takibi kapalı)</option>
              {warehouses.filter(w => w.is_active || w.id === warehouseId).map(w => <option key={w.id} value={w.id}>{w.name}{!w.is_active ? ' (kapalı)' : ''}</option>)}
            </select>
          ) : (
            <span className="text-[12px] font-semibold text-gray-700">{warehouses.find(w => w.id === warehouseId)?.name}</span>
          )}
          {warehouseId && <Link to="/stock" className="text-[11px] font-semibold text-gray-400 hover:text-gray-600">Stok →</Link>}
        </div>
      </div>
      {warehouseId && m && (
        <div className="px-6 py-2">
          {rows.map(r => (
            <div key={r.label} className="flex justify-between items-center py-2 border-b border-dashed border-gray-100 last:border-0">
              <span className="text-[12px] text-gray-500">{r.label}</span>
              <span className={r.strong ? 'text-[13px] font-extrabold text-gray-900' : 'text-[13px] font-bold text-gray-900'}>{r.value}</span>
            </div>
          ))}
          <div className="flex justify-between items-center py-2">
            <span className="text-[12px] text-gray-500">Stok yeterli mi?</span>
            <Sufficient remaining={m.remaining.admt} shortage={view?.suff?.shortage ?? 0} />
          </div>
          <div className="flex justify-end gap-2 pt-1 pb-2">
            <button onClick={() => { const r = report(); if (!r) return;
              // Pencere tıklama anında açılır; rapor kodu sonra yüklenir (Safari açılır pencere engeli)
              const win = window.open('', '_blank', 'width=1100,height=860');
              import('@/lib/stockReports').then(m => m.printOrderStatement(r, win))
                .catch(() => { win?.close(); toast.error('Döküm hazırlanamadı'); }); }}
              className="h-8 px-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-[11px] font-semibold text-gray-700 flex items-center gap-1.5">
              <HugeiconsIcon icon={PrinterIcon} size={13} /> Yükleme dökümü PDF
            </button>
            <button onClick={() => { const r = report(); if (!r) return;
              import('@/lib/stockReports').then(m => m.exportOrderStatementExcel(r))
                .catch(() => toast.error('Excel hazırlanamadı')); }}
              className="h-8 px-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-[11px] font-semibold text-gray-700 flex items-center gap-1.5">
              <HugeiconsIcon icon={FileExportIcon} size={13} /> Excel
            </button>
          </div>
        </div>
      )}
      {!warehouseId && (
        <p className="px-6 py-3 text-[12px] text-gray-400">Bu sipariş bir depodan karşılanıyorsa depoyu seçin; yüklenen ve kalan stoktan takip edilir.</p>
      )}
    </div>
  );
}
