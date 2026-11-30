/**
 * Stok — depo bazında gelen / yüklenen / beklemede / kalan, sipariş durumu, yüklemeler,
 * stok girişleri ve vagon planı. Kurallar: src/lib/stock.ts
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import { Add01Icon, ArrowUp01Icon, ArrowDown01Icon, Delete02Icon, PackageIcon, TrainIcon, FileExportIcon, PrinterIcon, WarehouseIcon, DashboardSquare01Icon, DeliveryTruck01Icon, PackageReceiveIcon } from '@hugeicons/core-free-icons';
import { cn } from '@/lib/utils';
import { fN, fDate } from '@/lib/formatters';
import { PRIMARY_ACTION } from '@/lib/colors';
import { LoadingSpinner } from '@/components/ui/shared';
import { MonoDatePicker } from '@/components/ui/MonoDatePicker';
import { useAuth } from '@/hooks/useAuth';
import { canWrite } from '@/lib/permissions';
import { useProducts } from '@/hooks/useEntities';
import { useSettings } from '@/hooks/useSettings';
import { toast } from 'sonner';
import { exportStockExcel, printWagonPlan } from '@/lib/stockReports';
import { Sufficient } from '@/components/stock/Sufficient';
import { useStockData, useCreateWarehouse, useCreateReceipt, useDeleteReceipt, useSetWarehouseActive, useSetWarehouseCapacity, useSetWarehouseSequence } from '@/hooks/useStock';
import type { StockData, Warehouse } from '@/services/stockService';
import {
  summarizeWarehouse, buildProductView, productsInWarehouse, balesOf, zeroIfSmall,
  LOAD_STATUS_META, BALES_PER_UNIT, normPlate, capacityOf, capacityText, moveInSequence, type WagonCapacity, type Qty, type ProductView, type Wagon,
} from '@/lib/stock';

type Tab = 'summary' | 'loads' | 'receipts' | 'wagons';
const TABS: { key: Tab; label: string; icon: typeof PackageIcon }[] = [
  { key: 'summary', label: 'Özet', icon: DashboardSquare01Icon },
  { key: 'loads', label: 'Yüklemeler', icon: DeliveryTruck01Icon },
  { key: 'receipts', label: 'Stok Girişleri', icon: PackageReceiveIcon },
  { key: 'wagons', label: 'Vagon Planı', icon: TrainIcon },
];

const kg = (t: number) => fN(t * 1000, 0);
// Uygulamanın diğer sayfalarıyla aynı görsel dil (TradeFiles, Contacts, Settings…)
const TH = 'px-4 py-3.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A8A8E] whitespace-nowrap';
const CARD = 'bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)]';
const SEG = 'flex gap-1 bg-[#EAE7E0] p-1 rounded-full overflow-x-auto scrollbar-none w-fit max-w-full';
const segBtn = (active: boolean) => cn('shrink-0 px-3.5 h-7 rounded-full text-[11px] font-semibold transition-all whitespace-nowrap',
  active ? 'bg-white text-[#0A0A0A] shadow-sm' : 'text-[#8A8A8E] hover:text-[#0A0A0A]');
const BTN = 'h-10 px-4 rounded-full bg-white border border-gray-200 text-gray-700 text-[13px] font-semibold transition-colors whitespace-nowrap hover:bg-gray-50 flex items-center gap-1.5';
const BTN_PRIMARY = 'h-10 px-5 rounded-full text-white text-[13px] font-semibold whitespace-nowrap shadow-[0_8px_24px_rgba(0,0,0,0.04)] hover:opacity-90 transition-opacity flex items-center gap-1.5 disabled:opacity-40';
const ROW = 'border-b border-[#F4F2EE]';
const TD = 'px-4 py-3 text-[12px] text-gray-600 whitespace-nowrap';

export interface ProductEntry { id: string; name: string; pv: ProductView }

/**
 * Seçili depo + ürünün türetilmiş verisi. Stok depo + ürün bazında hesaplanır (farklı marka/tür
 * stokları karışmaz). productId = 'all' → tüm ürünler: özet ürün ürün listelenir, toplamlar toplanır.
 */
function useWarehouseView(data: StockData | undefined, warehouseId: string | null, productId: string) {
  return useMemo(() => {
    if (!data || !warehouseId) return null;
    const wh = data.warehouses.find(w => w.id === warehouseId);
    const capacity = capacityOf(wh);
    const sequence = wh?.order_sequence ?? [];
    const names = new Map<string, string>();
    data.receipts.forEach(r => r.product?.name && names.set(r.product_id, r.product.name));
    data.orders.forEach(o => o.product_name && names.set(o.product_id, o.product_name));
    const products: ProductEntry[] = productsInWarehouse(warehouseId, data.receipts, data.plates, data.orders)
      .map(id => ({ id, name: names.get(id) ?? 'Ürün', pv: buildProductView(warehouseId, id, data.receipts, data.plates, data.orders, capacity, sequence) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));

    const sel = productId === 'all' ? null : products.find(p => p.id === productId) ?? null;
    const scope = sel ? [sel] : products;
    const inScope = (pid: string) => scope.some(p => p.id === pid);

    const summary = sel ? sel.pv.summary : summarizeWarehouse(warehouseId, data.receipts, data.plates);
    const progress = scope.flatMap(p => p.pv.progress);
    const alloc = new Map(scope.flatMap(p => [...p.pv.alloc]));
    const wagonGroups = scope.map(p => ({ product: p.name, wagons: p.pv.wagons })).filter(g => g.wagons.length > 0);
    const plates = data.plates
      .filter(p => p.warehouse_id === warehouseId && inScope(p.product_id))
      .sort((a, b) => (b.loaded_date ?? '').localeCompare(a.loaded_date ?? '') || a.file_no.localeCompare(b.file_no));
    const receipts = data.receipts.filter(r => r.warehouse_id === warehouseId && inScope(r.product_id));
    const totalNeed = scope.reduce((t, p) => t + p.pv.totalNeed, 0);
    const totalNeedUnits = scope.reduce((t, p) => t + p.pv.totalNeedUnits, 0);
    const productName = (pid: string) => names.get(pid) ?? '';
    return { products, selected: sel, summary, progress, alloc, wagonGroups, plates, receipts, totalNeed, totalNeedUnits, productName, capacity };
  }, [data, warehouseId, productId]);
}

export function StockPage() {
  const { data, isLoading, error } = useStockData();
  const { profile } = useAuth();
  const writable = canWrite(profile?.role);
  const [tab, setTab] = useState<Tab>('summary');
  const [whPick, setWhPick] = useState<string | null>(null);
  const [productPick, setProductPick] = useState<string | null>(null);
  const warehouseId = whPick ?? (data?.warehouses.find(w => w.is_active) ?? data?.warehouses[0])?.id ?? null;
  const warehouse = data?.warehouses.find(w => w.id === warehouseId) ?? null;
  // Varsayılan: depoda tek ürün varsa o, birden fazlaysa ilki; "Tümü" ayrıca seçilebilir
  const firstProduct = useWarehouseView(data, warehouseId, 'all')?.products[0]?.id ?? 'all';
  const productId = productPick ?? firstProduct;
  const view = useWarehouseView(data, warehouseId, productId);
  const warehouseName = data?.warehouses.find(w => w.id === warehouseId)?.name ?? '';
  const { data: settings } = useSettings();

  if (isLoading) return <LoadingSpinner />;
  if (error) {
    return (
      <div className={cn(CARD, 'p-6 text-[13px] text-gray-600')}>
        Stok verisi okunamadı: <span className="font-mono text-[11px] text-red-600">{(error as Error).message}</span>
        <p className="text-[11px] text-gray-400 mt-2">Veritabanında 085_stock_tracking migration'ı çalıştırılmış olmalı.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28 md:pb-10">
      {/* Başlık — diğer sayfalarla aynı: ikon kutusu + başlık, sağda aksiyonlar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-white border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] flex items-center justify-center shrink-0">
            <HugeiconsIcon icon={WarehouseIcon} size={20} className="text-[#8A8A8E]" />
          </div>
          <div>
            <h1 className="text-[22px] font-bold text-[#0A0A0A] tracking-[-0.02em] leading-tight">Stok</h1>
            <p className="text-[13px] text-[#8A8A8E] mt-0.5">
              Depo bazında gelen, yüklenen ve kalan · 1 unit = {BALES_PER_UNIT} balya · vagon: {capacityText(view?.capacity ?? capacityOf(warehouse))}
            </p>
          </div>
        </div>
        {view && (
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => exportStockExcel(view, warehouseName, settings?.company_name ?? '').catch(() => toast.error('Excel hazırlanamadı'))}
              className={BTN}>
              <HugeiconsIcon icon={FileExportIcon} size={14} /> Excel'e aktar
            </button>
            <button onClick={() => printWagonPlan(view, warehouseName, settings)}
              className={BTN}>
              <HugeiconsIcon icon={PrinterIcon} size={14} /> Vagon planı PDF
            </button>
          </div>
        )}
      </div>

      {/* Depo + ürün seçimi */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <WarehousePicker data={data} value={warehouseId} onChange={id => { setWhPick(id); setProductPick(null); }} writable={writable} />
        {view && view.products.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A8A8E]">Ürün</span>
            <div className={SEG}>
              {[...view.products.map(p => ({ id: p.id, name: p.name })), ...(view.products.length > 1 ? [{ id: 'all', name: 'Tümü' }] : [])].map(p => (
                <button key={p.id} onClick={() => setProductPick(p.id)} className={segBtn(p.id === productId)}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {!warehouseId ? (
        <div className={CARD}><Empty title="Henüz depo yok" sub="Yukarıdan bir depo ekleyerek başlayın." /></div>
      ) : (
        <>
          {warehouse && data && <WarehouseStatus warehouse={warehouse} data={data} writable={writable} />}

          {/* Sayfa sekmeleri — Ayarlar / Kişiler sayfalarındaki ikonlu pil sekmeler */}
          <div role="tablist" className="flex gap-1 bg-[#EAE7E0] p-1 rounded-full overflow-x-auto scrollbar-none w-fit max-w-full">
            {TABS.map(t => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                className={cn('shrink-0 flex items-center gap-1.5 px-3 sm:px-4 h-8 rounded-full text-[12px] font-semibold transition-all whitespace-nowrap',
                  tab === t.key ? 'bg-white text-[#0A0A0A] shadow-sm' : 'text-[#8A8A8E] hover:text-[#0A0A0A]')}>
                <HugeiconsIcon icon={t.icon} size={14} className="hidden sm:block" />
                {t.label}
              </button>
            ))}
          </div>

          {view && warehouse && tab === 'summary' && <SummaryTab view={view} warehouse={warehouse} writable={writable} />}
          {view && tab === 'loads' && <LoadsTab view={view} />}
          {view && tab === 'receipts' && <ReceiptsTab key={productId} view={view} warehouseId={warehouseId} writable={writable} />}
          {view && tab === 'wagons' && warehouse && <WagonsTab view={view} warehouse={warehouse} writable={writable} />}
        </>
      )}
    </div>
  );
}

export type StockView = NonNullable<ReturnType<typeof useWarehouseView>>;
type View = StockView;

// ── Depo durumu (kapat / yeniden aç) ─────────────────────────────────────────
function WarehouseStatus({ warehouse, data, writable }: { warehouse: Warehouse; data: StockData; writable: boolean }) {
  const setActive = useSetWarehouseActive();
  const left = summarizeWarehouse(warehouse.id, data.receipts, data.plates).total;
  const openOrders = productsInWarehouse(warehouse.id, data.receipts, data.plates, data.orders)
    .flatMap(pid => buildProductView(warehouse.id, pid, data.receipts, data.plates, data.orders, capacityOf(warehouse), warehouse.order_sequence).progress)
    .filter(p => p.remaining.admt > 0).length;

  function close() {
    const warn = [
      left.units > 0 || zeroIfSmall(left.admt) > 0 ? `Depoda hâlâ ${fN(left.units, 0)} unit · ${kg(left.admt)} kg stok görünüyor.` : '',
      openOrders > 0 ? `${openOrders} siparişin kalanı var.` : '',
    ].filter(Boolean).join(' ');
    const ok = window.confirm(`"${warehouse.name}" kapatılsın mı?\n\n${warn ? warn + '\n\n' : ''}Kayıtlar silinmez; depo "Kapalı depolar" altında görünür ve istendiğinde yeniden açılabilir.`);
    if (ok) setActive.mutate({ id: warehouse.id, isActive: false }, { onSuccess: () => toast.success('Depo kapatıldı') });
  }

  if (warehouse.is_active) {
    if (!writable) return null;
    const empty = left.units <= 0 && zeroIfSmall(left.admt) <= 0 && openOrders === 0;
    // Stok ve açık sipariş bittiğinde kapatma önerisi öne çıkar
    return empty ? (
      <div className="rounded-[20px] px-5 py-3 text-[12px] flex flex-wrap items-center justify-between gap-3 bg-white border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)]">
        <span className="text-gray-600"><b className="text-gray-900">Bu depoda stok ve açık sipariş kalmadı.</b> Listeyi sade tutmak için depoyu kapatabilirsiniz; kayıtlar ve raporlar kalır.</span>
        <button onClick={close} disabled={setActive.isPending}
          className="h-9 px-4 rounded-full text-white text-[12px] font-semibold hover:opacity-90 transition-opacity" style={{ background: PRIMARY_ACTION }}>
          Depoyu kapat
        </button>
      </div>
    ) : null;
  }

  return (
    <div className="rounded-[20px] px-5 py-3 text-[12px] flex flex-wrap items-center justify-between gap-3 bg-[#EAE7E0] text-gray-600">
      <span><b className="text-gray-900">Bu depo kapalı.</b> Kayıtlar ve raporlar görüntülenebilir; yeni siparişler bu depoya bağlanamaz.</span>
      {writable && (
        <button onClick={() => setActive.mutate({ id: warehouse.id, isActive: true }, { onSuccess: () => toast.success('Depo yeniden açıldı') })}
          disabled={setActive.isPending}
          className="h-9 px-4 rounded-full bg-white border border-gray-200 text-gray-700 text-[12px] font-semibold transition-colors hover:bg-gray-50">
          Yeniden aç
        </button>
      )}
    </div>
  );
}

// ── Depo seçimi / ekleme ──────────────────────────────────────────────────────
function WarehousePicker({ data, value, onChange, writable }: {
  data: StockData | undefined; value: string | null; onChange: (id: string) => void; writable: boolean;
}) {
  const create = useCreateWarehouse();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const all = data?.warehouses ?? [];
  const closed = all.filter(w => !w.is_active);
  // Kapalı depolar varsayılan gizli; seçili depo kapalıysa liste açık gelir
  const [showClosed, setShowClosed] = useState(false);
  const closedOpen = showClosed || closed.some(w => w.id === value);
  const whs = all.filter(w => w.is_active || closedOpen);

  async function save() {
    if (!name.trim()) return;
    const w = await create.mutateAsync(name);
    onChange(w.id);
    setName(''); setAdding(false);
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {whs.length > 0 && (
        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A8A8E]">Depo</span>
      )}
      {whs.length > 0 && (
        <div className={SEG}>
          {whs.map(w => (
            <button key={w.id} onClick={() => onChange(w.id)}
              className={cn(segBtn(w.id === value),
                !w.is_active && 'italic text-gray-500')}>
              {w.name}{!w.is_active && ' · kapalı'}
            </button>
          ))}
        </div>
      )}
      {closed.length > 0 && !closed.some(w => w.id === value) && (
        <button onClick={() => setShowClosed(v => !v)}
          className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-2 py-1 rounded-lg hover:bg-gray-50">
          {showClosed ? 'Kapalıları gizle' : `Kapalı depolar (${closed.length})`}
        </button>
      )}
      {writable && (adding ? (
        <div className="flex items-center gap-2 bg-white rounded-full px-4 h-10 border border-[#ECECEC]">
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Depo adı"
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setAdding(false); }}
            className="w-48 text-[13px] outline-none bg-transparent placeholder:text-gray-400" />
          <button onClick={save} disabled={create.isPending} className="text-[11px] font-semibold" style={{ color: PRIMARY_ACTION }}>Kaydet</button>
          <button onClick={() => setAdding(false)} className="text-[11px] font-semibold text-gray-400 hover:text-gray-600">İptal</button>
        </div>
      ) : (
        <button onClick={() => setAdding(true)}
          className={BTN_PRIMARY}
          style={{ background: PRIMARY_ACTION }}>
          <HugeiconsIcon icon={Add01Icon} size={14} /> Depo
        </button>
      ))}
    </div>
  );
}

// ── Özet ──────────────────────────────────────────────────────────────────────
function Kpi({ label, q, tone }: { label: string; q: Qty; tone?: string }) {
  const zero = q.units <= 0 && zeroIfSmall(q.admt) <= 0;
  return (
    <div className={cn(CARD, 'px-4 md:px-5 py-4')}>
      <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold mb-1">{label}</div>
      <div className={cn('text-lg md:text-xl font-black', zero ? 'text-gray-400' : tone ?? 'text-gray-900')}>
        {kg(q.admt)} <span className="text-[11px] font-semibold text-gray-500 whitespace-nowrap">kg ADMT</span>
      </div>
      <div className="text-[11px] text-gray-500 mt-0.5">{fN(q.units, 0)} unit · {fN(q.bales, 0)} balya</div>
    </div>
  );
}

/** Tümü modunda ürün ürün stok tablosu — her ürün kendi talebiyle karşılaştırılır */
function ProductOverview({ view }: { view: View }) {
  return (
    <div className={cn(CARD, 'overflow-hidden')}>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className={ROW}>
              {['Ürün', 'Gelen (kg)', 'Yüklenen (kg)', 'Beklemede (kg)', 'Depoda kalan (kg)', 'Toplam stok (kg)', 'Kalan talep (kg)', 'Fark (kg)'].map((h, i) => (
                <th key={h} className={cn(TH, i === 0 ? 'text-left' : 'text-right')}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.products.map((p, i) => {
              const s = p.pv.summary;
              const diff = zeroIfSmall(s.total.admt - p.pv.totalNeed);
              return (
                <tr key={p.id} className={cn(ROW, i % 2 === 1 && 'bg-gray-50/40')}>
                  <td className="px-4 py-3 text-[13px] font-semibold text-gray-900 whitespace-nowrap">{p.name}</td>
                  <td className={cn(TD, 'text-right')}>{kg(s.incoming.admt)}</td>
                  <td className={cn(TD, 'text-right')}>{kg(s.loaded.admt)}</td>
                  <td className={cn(TD, 'text-right')}>{kg(s.pending.admt)}</td>
                  <td className={cn(TD, 'text-right')}>{kg(s.remaining.admt)}</td>
                  <td className={cn(TD, 'text-right font-bold text-gray-900')}>{kg(s.total.admt)}</td>
                  <td className={cn(TD, 'text-right')}>{kg(p.pv.totalNeed)}</td>
                  <td className={cn(TD, 'text-right font-bold', diff < 0 ? 'text-amber-700' : diff > 0 ? 'text-green-700' : 'text-gray-900')}>{kg(diff)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SummaryTab({ view, warehouse, writable }: { view: View; warehouse: Warehouse; writable: boolean }) {
  const navigate = useNavigate();
  const setSeq = useSetWarehouseSequence();
  const { summary: s, alloc, totalNeed, totalNeedUnits } = view;
  const [orderFilter, setOrderFilter] = useState<'open' | 'done' | 'all'>('open');
  const isOpen = (p: View['progress'][number]) => p.remaining.admt > 0;
  const counts = { open: view.progress.filter(isOpen).length, done: view.progress.filter(p => !isOpen(p)).length, all: view.progress.length };
  const progress = view.progress.filter(p => orderFilter === 'all' || (orderFilter === 'open') === isOpen(p));
  const diff = zeroIfSmall(s.total.admt - totalNeed);
  const hasPending = s.pending.units > 0 || zeroIfSmall(s.pending.admt) > 0;
  // Dağıtım sırası: yalnız tek ürün + açık siparişlerde elle değiştirilir (stok ve vagon planı bu sırayla)
  const canReorder = writable && !!view.selected && orderFilter === 'open' && progress.length > 1;
  const move = (id: string, dir: -1 | 1) => setSeq.mutate({
    id: warehouse.id,
    sequence: moveInSequence(progress.map(p => p.order.id), id, dir, warehouse.order_sequence ?? []),
  });
  const mover = (id: string, i: number) => (
    <div className="flex flex-col" onClick={e => e.stopPropagation()}>
      {([[-1, ArrowUp01Icon, 'Yukarı taşı'], [1, ArrowDown01Icon, 'Aşağı taşı']] as const).map(([dir, icon, label]) => (
        <button key={dir} type="button" onClick={() => move(id, dir)} title={label} aria-label={`${label}: ${i + 1}. sıra`}
          disabled={setSeq.isPending || (dir === -1 ? i === 0 : i === progress.length - 1)}
          className="w-7 h-5 flex items-center justify-center rounded-md text-gray-400 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-25 disabled:hover:bg-transparent transition-colors">
          <HugeiconsIcon icon={icon} size={14} />
        </button>
      ))}
    </div>
  );
  const tot = progress.reduce((a, p) => ({
    dU: a.dU + p.demand.units, dA: a.dA + p.demand.admt, lU: a.lU + p.loaded.units, lA: a.lA + p.loaded.admt,
    pU: a.pU + p.pending.units, rU: a.rU + p.remaining.units, rA: a.rA + p.remaining.admt,
  }), { dU: 0, dA: 0, lU: 0, lA: 0, pU: 0, rU: 0, rA: 0 });

  return (
    <div className="space-y-4">
      {/* Beklemede yük yoksa toplam stok = depoda kalan → tek kart */}
      <div className={cn('grid grid-cols-2 gap-3', hasPending ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
        <Kpi label="Gelen" q={s.incoming} />
        <Kpi label="Yüklenen" q={s.loaded} />
        <Kpi label="Beklemede" q={s.pending} tone="text-amber-700" />
        {hasPending ? <Kpi label="Depoda kalan" q={s.remaining} /> : <Kpi label="Toplam stok" q={s.total} tone="text-[#1e3a8a]" />}
        {hasPending && <Kpi label="Toplam stok" q={s.total} tone="text-[#1e3a8a]" />}
      </div>

      {!view.selected && view.products.length > 1 && <ProductOverview view={view} />}

      {view.selected && (
      <div className={cn('rounded-[20px] px-5 py-3 text-[12px] flex flex-wrap gap-x-6 gap-y-1 items-center border',
        diff < 0 ? 'bg-amber-50 border-amber-100 text-amber-800' : 'bg-white border-[#ECECEC] text-gray-600 shadow-[0_8px_24px_rgba(0,0,0,0.04)]')}>
        <span>Toplam kalan talep: <b className="text-gray-900">{kg(totalNeed)} kg</b> ({fN(totalNeedUnits, 0)} unit)</span>
        <span>Toplam stok: <b className="text-gray-900">{kg(s.total.admt)} kg</b> ({fN(s.total.units, 0)} unit)</span>
        <span>Fark (stok − talep): <b className={diff < 0 ? 'text-amber-700' : diff > 0 ? 'text-green-700' : 'text-gray-900'}>{kg(diff)} kg</b></span>
      </div>
      )}

      <div className={SEG}>
        {([['open', 'Açık'], ['done', 'Tamamlanan'], ['all', 'Tümü']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setOrderFilter(k)}
            className={cn(segBtn(orderFilter === k))}>
            {label} <span className="text-gray-500 font-normal">{counts[k]}</span>
          </button>
        ))}
      </div>

      {/* MOBİL: sipariş kartları — kalan ve stok durumu ilk bakışta */}
      <div className={cn(CARD, 'md:hidden overflow-hidden divide-y divide-[#F4F2EE]')}>
        {progress.length === 0 && (counts.all === 0
          ? <Empty title="Bu depoya bağlı sipariş yok" sub="Sipariş detayındaki Stok kartından depo seçin." />
          : <Empty title={orderFilter === 'open' ? 'Açık sipariş yok' : 'Tamamlanan sipariş yok'} sub={orderFilter === 'open' ? "Biten siparişler 'Tamamlanan' sekmesinde." : 'Kalanı sıfırlanan siparişler burada listelenir.'} />)}
        {progress.map((p, i) => {
          const a = alloc.get(p.order.id);
          const pct = p.demand.admt > 0 ? Math.min(100, (p.loaded.admt / p.demand.admt) * 100) : 0;
          return (
            <div key={p.order.id} className="flex items-stretch">
            {canReorder && (
              <div className="flex flex-col items-center justify-center gap-0.5 pl-2">
                <span className="text-[10px] font-bold text-gray-400">{i + 1}</span>
                {mover(p.order.id, i)}
              </div>
            )}
            <button onClick={() => navigate(`/files/${p.order.id}`)}
              className="flex-1 min-w-0 text-left px-4 py-3.5 active:bg-gray-50 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-gray-900 truncate">{p.order.customer_name}</div>
                  <div className="text-[11px] font-mono text-gray-500">{p.order.file_no}{!view.selected && ` · ${view.productName(p.order.product_id)}`}</div>
                </div>
                <div className="shrink-0 pt-0.5"><Sufficient remaining={p.remaining.admt} shortage={a?.shortage ?? 0} /></div>
              </div>
              <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                <div className="h-full rounded-full bg-green-500" style={{ width: `${pct}%` }} />
              </div>
              <div className="flex items-end justify-between gap-3 text-[11px] text-gray-500">
                <span>Yüklenen {fN(p.loaded.units, 0)} / {fN(p.demand.units, 0)} unit
                  {p.pending.units > 0 && <span className="text-amber-700 font-semibold"> · {fN(p.pending.units, 0)} beklemede</span>}
                </span>
                <span className="text-right">Kalan <b className="text-[13px] text-gray-900">{kg(p.remaining.admt)} kg</b> · {fN(p.remaining.units, 0)} unit</span>
              </div>
            </button>
            </div>
          );
        })}
        {progress.length > 0 && (
          <div className="px-4 py-3 bg-gray-50/70 flex justify-between text-[12px] font-bold text-gray-900">
            <span>Toplam kalan</span>
            <span>{kg(tot.rA)} kg · {fN(tot.rU, 0)} unit</span>
          </div>
        )}
      </div>

      <div className={cn(CARD, 'hidden md:block overflow-hidden')}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className={ROW}>
                {canReorder && <th className={cn(TH, 'text-left w-16')}>Sıra</th>}
                <th className={cn(TH, 'text-left')}>Sipariş</th>
                <th className={cn(TH, 'text-right')}>Talep unit</th>
                <th className={cn(TH, 'text-right')}>Talep ADMT (kg)</th>
                <th className={cn(TH, 'text-right')}>Yüklenen unit</th>
                <th className={cn(TH, 'text-right')}>Yüklenen ADMT (kg)</th>
                <th className={cn(TH, 'text-right')}>Beklemede unit</th>
                <th className={cn(TH, 'text-right')}>Kalan unit</th>
                <th className={cn(TH, 'text-right')}>Kalan ADMT (kg)</th>
                <th className={cn(TH, 'text-left')}>Stok</th>
              </tr>
            </thead>
            <tbody>
              {progress.length === 0 && (
                <tr><td colSpan={canReorder ? 10 : 9}>{counts.all === 0
                  ? <Empty title="Bu depoya bağlı sipariş yok" sub="Sipariş detayındaki Stok kartından depo seçin." />
                  : orderFilter === 'open'
                    ? <Empty title="Açık sipariş yok" sub="Tüm siparişler yüklendi — biten siparişler 'Tamamlanan' sekmesinde." />
                    : <Empty title="Tamamlanan sipariş yok" sub="Kalanı sıfırlanan siparişler burada listelenir." />}
                </td></tr>
              )}
              {progress.map((p, i) => {
                const a = alloc.get(p.order.id);
                return (
                  <tr key={p.order.id} onClick={() => navigate(`/files/${p.order.id}`)}
                    className={cn(ROW, 'hover:bg-gray-50/60 cursor-pointer transition-colors', i % 2 === 1 && 'bg-gray-50/40')}>
                    {canReorder && (
                      <td className="pl-4 pr-1 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="w-4 text-[11px] font-bold text-gray-400 text-right">{i + 1}</span>
                          {mover(p.order.id, i)}
                        </div>
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="text-[13px] font-semibold text-gray-900">{p.order.customer_name}</div>
                      <div className="text-[10px] font-mono text-gray-400">{p.order.file_no}{!view.selected && ` · ${view.productName(p.order.product_id)}`}</div>
                    </td>
                    <td className={cn(TD, 'text-right')}>{fN(p.demand.units, 0)}</td>
                    <td className={cn(TD, 'text-right')}>{kg(p.demand.admt)}</td>
                    <td className={cn(TD, 'text-right')}>{fN(p.loaded.units, 0)}</td>
                    <td className={cn(TD, 'text-right')}>{kg(p.loaded.admt)}</td>
                    <td className={cn(TD, 'text-right', p.pending.units > 0 && 'text-amber-700 font-semibold')}>{p.pending.units ? fN(p.pending.units, 0) : '—'}</td>
                    <td className={cn(TD, 'text-right font-bold text-gray-900')}>{fN(p.remaining.units, 0)}</td>
                    <td className={cn(TD, 'text-right font-bold text-gray-900')}>{kg(p.remaining.admt)}</td>
                    <td className={TD}><Sufficient remaining={p.remaining.admt} shortage={a?.shortage ?? 0} /></td>
                  </tr>
                );
              })}
            </tbody>
            {progress.length > 0 && (
              <tfoot>
                <tr className="bg-gray-50/70 text-[12px] font-bold text-gray-900">
                  {canReorder && <td />}
                  <td className="px-4 py-3">Toplam</td>
                  <td className="px-4 py-3 text-right">{fN(tot.dU, 0)}</td>
                  <td className="px-4 py-3 text-right">{kg(tot.dA)}</td>
                  <td className="px-4 py-3 text-right">{fN(tot.lU, 0)}</td>
                  <td className="px-4 py-3 text-right">{kg(tot.lA)}</td>
                  <td className="px-4 py-3 text-right">{fN(tot.pU, 0)}</td>
                  <td className="px-4 py-3 text-right">{fN(tot.rU, 0)}</td>
                  <td className="px-4 py-3 text-right">{kg(tot.rA)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-500">
        {canReorder ? 'Stok ve vagon planı yukarıdaki sırayla dağıtılır; oklarla sırayı değiştirebilirsiniz. ' : view.selected && orderFilter === 'open' ? 'Stok ve vagon planı bu sırayla dağıtılır. ' : ''}
        Kalan unit, depodaki stoğun unit başına ortalama ağırlığıyla hesaplanır; talep stokla eşleşince toplamı stoktaki unit'e eşitlenir. Beklemede yük kalanı düşürmez; 1.000 kg altı kalan 0 sayılır.
      </p>
    </div>
  );
}

// ── Yüklemeler ────────────────────────────────────────────────────────────────
function LoadsTab({ view }: { view: View }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'all' | 'planned' | 'pending' | 'loaded'>('all');
  const rows = view.plates.filter(p => status === 'all' || p.load_status === status);
  // Aynı vagon no'su birden fazla siparişte → ortak vagon
  const orderCount = new Map<string, Set<string>>();
  for (const p of view.plates) {
    const k = normPlate(p.plate_no);
    orderCount.set(k, (orderCount.get(k) ?? new Set()).add(p.order_id));
  }
  const isShared = (plate: string) => (orderCount.get(normPlate(plate))?.size ?? 0) > 1;
  // Hiçbir satırda tarih yoksa boş kolon gösterilmez
  const hasDate = rows.some(p => p.loaded_date);
  const heads = [...(hasDate ? ['Tarih'] : []), 'Vagon / Plaka', 'Sipariş', 'Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)', 'Durum'];
  return (
    <div className="space-y-3">
      <div className={SEG}>
        {(['all', 'loaded', 'pending', 'planned'] as const).map(k => (
          <button key={k} onClick={() => setStatus(k)}
            className={cn(segBtn(status === k))}>
            {k === 'all' ? 'Tümü' : LOAD_STATUS_META[k].label}
          </button>
        ))}
      </div>
      <div className={cn(CARD, 'overflow-hidden')}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className={ROW}>
                {heads.map(h => (
                  <th key={h} className={cn(TH, ['Unit', 'Balya', 'Brüt (kg)', 'ADMT (kg)'].includes(h) ? 'text-right' : 'text-left')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={heads.length}><Empty title="Yükleme yok" sub="Sipariş detayındaki vagon/plaka listesinden eklenir." /></td></tr>}
              {rows.map((p, i) => {
                const m = LOAD_STATUS_META[p.load_status];
                return (
                  <tr key={p.id} onClick={() => navigate(`/files/${p.file_id}`)}
                    className={cn(ROW, 'hover:bg-gray-50/60 cursor-pointer transition-colors', i % 2 === 1 && 'bg-gray-50/40')}>
                    {hasDate && <td className={TD}>{p.loaded_date ? fDate(p.loaded_date) : '—'}</td>}
                    <td className="px-4 py-3 text-[12px] font-semibold text-gray-900 whitespace-nowrap">
                      {p.plate_no}
                      {isShared(p.plate_no) && <span className="ml-2 text-[10px] font-semibold text-violet-700">ortak vagon</span>}
                    </td>
                    <td className="px-4 py-3 text-[11px] font-mono text-gray-500 whitespace-nowrap">{p.file_no}</td>
                    <td className={cn(TD, 'text-right')}>{fN(p.units, 0)}</td>
                    <td className={cn(TD, 'text-right')}>{fN(balesOf(p.units, p.bales), 0)}</td>
                    <td className={cn(TD, 'text-right')}>{fN(p.gross_weight_kg, 0)}</td>
                    <td className={cn(TD, 'text-right')}>{kg(p.admt)}</td>
                    <td className={TD}>
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', m.dot)} />
                        <span className={cn('text-[10px] font-semibold', m.text)}>{m.label}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Stok girişleri ────────────────────────────────────────────────────────────
/** "1.975.120" / "47807,31" / "47807.31" → sayı (birden fazla nokta = binlik ayırıcı) */
const num = (v: string) => {
  let t = v.trim().replace(/\s/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if ((t.match(/\./g) ?? []).length > 1) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

function ReceiptsTab({ view, warehouseId, writable }: { view: View; warehouseId: string; writable: boolean }) {
  const { data: products = [] } = useProducts();
  const create = useCreateReceipt();
  const del = useDeleteReceipt();
  const empty = { product_id: view.selected?.id ?? '', part_name: '', receipt_date: '', units: '', bales: '', gross: '', admt: '' };
  const [f, setF] = useState(empty);
  const [formOpen, setFormOpen] = useState(view.receipts.length === 0);
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(s => ({ ...s, [k]: e.target.value }));

  async function save() {
    if (!f.product_id) return;
    await create.mutateAsync({
      warehouse_id: warehouseId, product_id: f.product_id, part_name: f.part_name.trim(),
      receipt_date: f.receipt_date || null, units: Math.round(num(f.units)),
      bales: f.bales.trim() ? Math.round(num(f.bales)) : null,
      gross_weight_kg: num(f.gross), admt: num(f.admt) / 1000, notes: '',
    });
    setF(empty);
    setFormOpen(false);
    toast.success('Stok girişi kaydedildi');
  }

  const inp = 'h-10 bg-white rounded-xl px-3 text-[13px] border border-[#ECECEC] outline-none focus:border-gray-300 placeholder:text-[#A8A8AD]';
  const s = view.summary.incoming;
  const hasDate = view.receipts.some(r => r.receipt_date);
  const heads = ['Part', 'Ürün', ...(hasDate ? ['Tarih'] : []), 'Unit', 'Balya', 'Brüt (kg)', 'Net ADMT (kg)', ''];
  const field = (label: string, el: React.ReactNode, cls?: string) => (
    <label className={cn('flex flex-col gap-1', cls)}>
      <span className="text-[11px] font-medium text-gray-500">{label}</span>
      {el}
    </label>
  );

  return (
    <div className="space-y-4">
      {writable && !formOpen && (
        <div className="flex justify-end">
          <button onClick={() => setFormOpen(true)}
            className={BTN_PRIMARY}
            style={{ background: PRIMARY_ACTION }}>
            <HugeiconsIcon icon={Add01Icon} size={14} /> Yeni giriş
          </button>
        </div>
      )}
      {writable && formOpen && (
        <div className={cn(CARD, 'p-5')}>
          <div className="text-[11px] font-bold uppercase tracking-widest text-gray-500 mb-3">Yeni giriş (gelen parti)</div>
          <div className="grid grid-cols-2 md:grid-cols-8 gap-x-2 gap-y-3">
            {field('Ürün', (
              <select value={f.product_id} onChange={set('product_id')} className={inp}>
                <option value="">Ürün seçin…</option>
                {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ), 'col-span-2')}
            {field('Part adı', <input value={f.part_name} onChange={set('part_name')} placeholder="Part 5" className={inp} />)}
            {field('Geliş tarihi', (
              <MonoDatePicker value={f.receipt_date} onChange={v => setF(s => ({ ...s, receipt_date: v }))} placeholder="Tarih seçin" accent={PRIMARY_ACTION}
                className={cn(inp, 'w-full flex items-center justify-between overflow-hidden hover:bg-gray-50 transition-colors')} />
            ))}
            {field('Unit', <input value={f.units} onChange={set('units')} placeholder="0" inputMode="numeric" className={cn(inp, 'text-right')} />)}
            {field('Balya', <input value={f.bales} onChange={set('bales')} placeholder={String(num(f.units) * BALES_PER_UNIT || 'unit × 8')} inputMode="numeric" className={cn(inp, 'text-right')} />)}
            {field('Brüt (kg)', <input value={f.gross} onChange={set('gross')} placeholder="0" inputMode="decimal" className={cn(inp, 'text-right')} />)}
            {field('Net ADMT (kg)', <input value={f.admt} onChange={set('admt')} placeholder="0" inputMode="decimal" className={cn(inp, 'text-right')} />)}
          </div>
          <div className="flex justify-end items-center gap-2 mt-3">
            {view.receipts.length > 0 && (
              <button onClick={() => { setF(empty); setFormOpen(false); }}
                className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-2 py-1 rounded-lg hover:bg-gray-50">
                İptal
              </button>
            )}
            <button onClick={save} disabled={!f.product_id || create.isPending}
              className={BTN_PRIMARY}
              style={{ background: PRIMARY_ACTION }}>
              Kaydet
            </button>
          </div>
        </div>
      )}

      <div className={cn(CARD, 'overflow-hidden')}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className={ROW}>
                {heads.map((h, i) => (
                  <th key={i} className={cn(TH, ['Unit', 'Balya', 'Brüt (kg)', 'Net ADMT (kg)'].includes(h) ? 'text-right' : 'text-left')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.receipts.length === 0 && <tr><td colSpan={heads.length}><Empty title="Stok girişi yok" sub="Gelen partileri yukarıdan ekleyin." /></td></tr>}
              {view.receipts.map((r, i) => (
                <tr key={r.id} className={cn(ROW, i % 2 === 1 && 'bg-gray-50/40')}>
                  <td className="px-4 py-3 text-[13px] font-semibold text-gray-900 whitespace-nowrap">{r.part_name || '—'}</td>
                  <td className={TD}>{r.product?.name ?? '—'}</td>
                  {hasDate && <td className={TD}>{r.receipt_date ? fDate(r.receipt_date) : '—'}</td>}
                  <td className={cn(TD, 'text-right')}>{fN(r.units, 0)}</td>
                  <td className={cn(TD, 'text-right')}>{fN(balesOf(r.units, r.bales), 0)}</td>
                  <td className={cn(TD, 'text-right')}>{fN(r.gross_weight_kg, 0)}</td>
                  <td className={cn(TD, 'text-right')}>{kg(r.admt)}</td>
                  <td className="px-2 text-right">
                    {writable && (
                      <button onClick={() => { if (confirm(`"${r.part_name || 'Giriş'}" silinsin mi?`)) del.mutate(r.id); }}
                        className="text-[11px] text-gray-400 hover:text-red-500 transition-colors p-2 rounded-lg hover:bg-red-50" title="Sil" aria-label="Sil">
                        <HugeiconsIcon icon={Delete02Icon} size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {view.receipts.length > 0 && (
              <tfoot>
                <tr className="bg-gray-50/70 text-[12px] font-bold text-gray-900">
                  <td className="px-4 py-3" colSpan={hasDate ? 3 : 2}>Toplam</td>
                  <td className="px-4 py-3 text-right">{fN(s.units, 0)}</td>
                  <td className="px-4 py-3 text-right">{fN(s.bales, 0)}</td>
                  <td className="px-4 py-3 text-right">{fN(s.gross, 0)}</td>
                  <td className="px-4 py-3 text-right">{kg(s.admt)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Vagon planı ───────────────────────────────────────────────────────────────
function WagonsTab({ view, warehouse, writable }: { view: View; warehouse: Warehouse; writable: boolean }) {
  const planned = view.plates.filter(p => p.load_status === 'planned');

  return (
    <div className="space-y-4">
      <CapacityCard key={warehouse.id} warehouse={warehouse} capacity={view.capacity} writable={writable} />
      <p className="text-[12px] text-gray-500">
        Kalan siparişler ürün ürün, sırayla vagonlara bölünür ({capacityText(view.capacity)}). Bir siparişin son vagonu dolmazsa aynı üründeki
        sonraki siparişle paylaşılır (ortak vagon); farklı ürünler aynı vagona konmaz. Vagon no'su girilmiş "Planlandı" satırlar ayrıca listelenir ve plandan düşülür.
      </p>

      {planned.length > 0 && (
        <div className={cn(CARD, 'overflow-hidden')}>
          <div className="px-5 py-3.5 border-b border-[#F4F2EE] bg-[#FAF9F6]">
            <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Vagon no'su belli (Planlandı)</span>
          </div>
          <div className="divide-y divide-gray-50">
            {planned.map(p => (
              <div key={p.id} className="flex items-center justify-between px-5 py-2.5 text-[12px]">
                <span className="font-semibold text-gray-900">{p.plate_no}</span>
                <span className="text-[10px] font-mono text-gray-400">{p.file_no}</span>
                <span className="text-gray-600">{fN(p.units, 0)} unit · {kg(p.admt)} kg</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {view.wagonGroups.length === 0 && (
        <div className={CARD}><Empty title="Planlanacak kalan yok" sub="Tüm siparişler yüklenmiş veya vagonları belli." icon={TrainIcon} /></div>
      )}
      {view.wagonGroups.map(g => <WagonTable key={g.product} title={view.wagonGroups.length > 1 || !view.selected ? g.product : undefined} wagons={g.wagons} />)}
    </div>
  );
}

/**
 * Aynı siparişin ardışık, tam dolu, tek siparişli ve aynı kapasiteli vagonları tek satırda toplanır
 * (ör. "1–4 · 4 vagon × 24 unit", "5–12 · 8 vagon × 20 unit").
 */
type WagonRow = { kind: 'run'; from: number; to: number; slice: Wagon['slices'][number]; count: number; capacity: number; admt: number } | { kind: 'wagon'; w: Wagon };
function groupWagons(wagons: Wagon[]): WagonRow[] {
  const out: WagonRow[] = [];
  for (const w of wagons) {
    const simple = !w.shared && w.slices.length === 1 && w.units === w.capacity;
    const last = out[out.length - 1];
    if (simple && last?.kind === 'run' && last.slice.order_id === w.slices[0].order_id && last.to === w.no - 1 && last.capacity === w.capacity) {
      last.to = w.no; last.count++; last.admt += w.slices[0].admt;
    } else if (simple) {
      out.push({ kind: 'run', from: w.no, to: w.no, slice: w.slices[0], count: 1, capacity: w.capacity, admt: w.slices[0].admt });
    } else out.push({ kind: 'wagon', w });
  }
  return out;
}

function WagonTable({ title, wagons }: { title?: string; wagons: Wagon[] }) {
  const units = wagons.reduce((s, w) => s + w.units, 0);
  const admt = wagons.reduce((s, w) => s + w.slices.reduce((a, x) => a + x.admt, 0), 0);
  return (
    <div className={cn(CARD, 'overflow-hidden')}>
      {title && (
        <div className="px-5 py-3.5 border-b border-[#F4F2EE] bg-[#FAF9F6]">
          <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{title}</span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className={ROW}>
              <th className={cn(TH, 'text-left w-16')}>Vagon #</th>
              <th className={cn(TH, 'text-left')}>Müşteri / Sipariş</th>
              <th className={cn(TH, 'text-right')}>Unit</th>
              <th className={cn(TH, 'text-right')}>ADMT (kg, tahmini)</th>
              <th className={cn(TH, 'text-left')}>Not</th>
            </tr>
          </thead>
          <tbody>
            {groupWagons(wagons).map(r => r.kind === 'run' ? (
              <tr key={`run-${r.from}`} className={ROW}>
                <td className="px-4 py-3 text-[13px] font-black text-gray-900 align-top whitespace-nowrap">{r.from === r.to ? r.from : `${r.from}–${r.to}`}</td>
                <td className="px-4 py-3">
                  <div className="text-[13px] font-semibold text-gray-900">{r.slice.customer_name}</div>
                  <div className="text-[11px] font-mono text-gray-500">{r.slice.file_no}</div>
                </td>
                <td className={cn(TD, 'text-right font-semibold text-gray-900')}>{r.count * r.capacity}</td>
                <td className={cn(TD, 'text-right')}>{kg(r.admt)}</td>
                <td className={TD}><span className="text-[11px] text-gray-500">{r.count > 1 ? `${r.count} vagon × ${r.capacity} unit` : `${r.capacity}'lük vagon`}</span></td>
              </tr>
            ) : (() => { const w = r.w; return w.slices.map((s, j) => (
              <tr key={`${w.no}-${j}`} className={cn(ROW, w.shared && 'bg-violet-50/40')}>
                {j === 0 && (
                  <td rowSpan={w.slices.length} className="px-4 py-3 text-[13px] font-black text-gray-900 align-top">{w.no}</td>
                )}
                <td className="px-4 py-3">
                  <div className="text-[13px] font-semibold text-gray-900">{s.customer_name}</div>
                  <div className="text-[11px] font-mono text-gray-500">{s.file_no}</div>
                </td>
                <td className={cn(TD, 'text-right font-semibold text-gray-900')}>{s.units}</td>
                <td className={cn(TD, 'text-right')}>{kg(s.admt)}</td>
                <td className={TD}>{wagonNote(w, j)}</td>
              </tr>
            )); })())}
          </tbody>
          <tfoot>
            <tr className="bg-gray-50/70 text-[12px] font-bold text-gray-900">
              <td className="px-4 py-3">Toplam</td>
              <td className="px-4 py-3">{wagons.length} vagon · {wagons.filter(w => w.shared).length} ortak</td>
              <td className="px-4 py-3 text-right">{units}</td>
              <td className="px-4 py-3 text-right">{kg(admt)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/**
 * Depo vagon kapasitesi: sıralı vagon grupları + sonraki tüm vagonlar.
 * Vagon tipi değiştikçe gruplar eklenir, değiştirilir veya silinir (ör. "4 vagon × 24", sonrası 20).
 */
function CapacityCard({ warehouse, capacity, writable }: { warehouse: Warehouse; capacity: WagonCapacity; writable: boolean }) {
  const save = useSetWarehouseCapacity();
  type Row = { count: string; units: string };
  const toRows = (c: WagonCapacity): Row[] => c.groups.map(g => ({ count: String(g.count), units: String(g.units) }));
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => toRows(capacity));
  const [units, setUnits] = useState(String(capacity.units));
  const n = (v: string) => Math.max(0, Math.round(Number(v.replace(',', '.')) || 0));
  const groups = rows.map(r => ({ count: n(r.count), units: n(r.units) })).filter(g => g.count > 0 && g.units > 0);
  const valid = n(units) >= 1 && rows.every(r => (n(r.count) > 0) === (n(r.units) > 0) || (!r.count.trim() && !r.units.trim()));
  const inp = 'w-16 h-9 bg-white rounded-xl px-2 text-[13px] text-right font-semibold border border-[#ECECEC] outline-none focus:border-gray-300';
  const setRow = (i: number, k: keyof Row) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setRows(rs => rs.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));

  function reset() { setRows(toRows(capacity)); setUnits(String(capacity.units)); setEditing(false); }
  function submit() {
    if (!valid) return;
    save.mutate({ id: warehouse.id, cap: { wagon_groups: groups, wagon_units: n(units) } },
      { onSuccess: () => { setEditing(false); toast.success('Vagon kapasitesi güncellendi'); } });
  }

  return (
    <div className={cn(CARD, 'px-5 py-4')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#EAE7E0] flex items-center justify-center shrink-0">
            <HugeiconsIcon icon={TrainIcon} size={16} className="text-[#8A8A8E]" />
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8A8A8E]">Vagon kapasitesi</div>
            {!editing && <div className="text-[13px] font-semibold text-gray-900">{capacityText(capacity)}</div>}
            {!editing && capacity.groups.length > 0 && (
              <div className="text-[11px] text-[#8A8A8E]">Plan önce gruplardaki vagonları doldurur. Bir gruptaki vagonlar Planlandı/Yüklendi girildikçe o grubun sayısını azaltın.</div>
            )}
          </div>
        </div>
        {writable && (editing ? (
          <div className="flex items-center gap-2">
            <button onClick={reset} className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-2 py-1 rounded-lg hover:bg-gray-50">İptal</button>
            <button onClick={submit} disabled={!valid || save.isPending} className={BTN_PRIMARY} style={{ background: PRIMARY_ACTION }}>Kaydet</button>
          </div>
        ) : (
          <button onClick={() => { setRows(toRows(capacity)); setUnits(String(capacity.units)); setEditing(true); }} className={BTN}>Değiştir</button>
        ))}
      </div>

      {editing && (
        <div className="mt-4 space-y-2 text-[12px] text-gray-600">
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-14 text-[11px] font-semibold text-[#8A8A8E]">{i + 1}. grup</span>
              <input value={r.count} onChange={setRow(i, 'count')} inputMode="numeric" className={inp} aria-label={`${i + 1}. grup vagon sayısı`} />
              <span>vagon ×</span>
              <input value={r.units} onChange={setRow(i, 'units')} inputMode="numeric" className={inp} aria-label={`${i + 1}. grup vagon kapasitesi`} />
              <span>unit</span>
              <button onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} title="Grubu sil" aria-label="Grubu sil"
                className="text-gray-400 hover:text-red-500 transition-colors p-2 rounded-lg hover:bg-red-50">
                <HugeiconsIcon icon={Delete02Icon} size={15} />
              </button>
            </div>
          ))}
          <button onClick={() => setRows(rs => [...rs, { count: '', units: '' }])}
            className="text-[12px] font-semibold flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-gray-50" style={{ color: PRIMARY_ACTION }}>
            <HugeiconsIcon icon={Add01Icon} size={13} /> Vagon grubu ekle
          </button>
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F4F2EE]">
            <span className="text-[12px] font-semibold text-gray-700">{rows.length > 0 ? 'Sonraki tüm vagonlar' : 'Her vagon'}</span>
            <input value={units} onChange={e => setUnits(e.target.value)} inputMode="numeric" className={inp} aria-label="Sonraki vagonların kapasitesi" />
            <span>unit</span>
          </div>
          {!valid && <div className="text-[11px] text-amber-700">Her grup için vagon sayısı ve unit girin; kapasite en az 1 olmalı.</div>}
        </div>
      )}
    </div>
  );
}

function wagonNote(w: Wagon, j: number) {
  if (w.shared) return <span className="text-[10px] font-semibold text-violet-700">Ortak vagon ({j + 1}/{w.slices.length}) · toplam {w.units} unit</span>;
  if (w.units < w.capacity) return <span className="text-[10px] font-semibold text-amber-700">Eksik dolu ({w.units}/{w.capacity})</span>;
  return null;
}

function Empty({ title, sub, icon = PackageIcon }: { title: string; sub: string; icon?: typeof PackageIcon }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-gray-400">
      <HugeiconsIcon icon={icon} size={32} className="mb-2 opacity-30" />
      <p className="text-sm font-medium text-gray-500">{title}</p>
      <p className="text-xs mt-1">{sub}</p>
    </div>
  );
}
