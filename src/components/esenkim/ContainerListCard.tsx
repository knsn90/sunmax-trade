/**
 * Esenkim (export_container profili) — Konteyner & Sevkiyat kartı.
 * SUNPLUS'ın VehicleListCard'ının yerine YALNIZ bu profilde gösterilir; o dosyaya dokunulmaz.
 *
 * Veri: mevcut transport_plans / transport_plates tabloları (çift kayıt yok).
 *  plate_no = konteyner no, reels = kap (big bag), net/tare/gross kg, admt = net MT (ambalaj listesi uyumu).
 * Üstte sevkiyat bilgileri (booking, sefer, ETD, gemiye yükleme, aktarma, ekipman, taşıyıcı).
 */
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TradeFile } from '@/types/database';
import { useTransportPlan, useUpsertPlan, useUpdatePlate, useDeletePlate } from '@/hooks/useTransportPlan';
import { useUpdateOrderInfo, tradeFileKeys } from '@/hooks/useTradeFiles';
import { useSettings, useBankAccounts } from '@/hooks/useSettings';
import { refreshExportDocs, setExportDocsDate } from '@/services/esenkimExportService';
import { transportService, type TransportPlate } from '@/services/transportService';
import { OrderInfoRow } from '@/components/trade-files/OrderInfoRow';
import { checkContainerNo, formatContainerNo, normalizeContainerNo, summarizeEquipment } from '@/lib/esenkim/containerNo';
import { fN, fDate } from '@/lib/formatters';
import { parseNumber } from '@/lib/esenkim/parseNumber';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { Add01Icon, Cancel01Icon, ContainerIcon, Tick02Icon, Alert02Icon } from '@hugeicons/core-free-icons';
import { toast } from 'sonner';

const CONTAINER_TYPES = ["20' DV", "40' DV", "40' HC", "45' HC"];
const DEFAULT_TYPE = "40' HC";

/** "25.175", "25,175", "25175,5", "25,175.5" hepsi doğru okunur */
const num = (v: string): number | null => {
  const n = parseNumber(v);
  return n != null && n >= 0 ? n : null;
};

/** Blur'da kaydeden hücre */
function Cell({ value, onCommit, numeric, placeholder, className, disabled }: {
  value: string | number | null | undefined;
  onCommit: (v: string) => void;
  numeric?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const base = value == null || (numeric && Number(value) === 0) ? '' : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? base}
      disabled={disabled}
      placeholder={placeholder}
      inputMode={numeric ? 'decimal' : undefined}
      onFocus={e => { setDraft(base); e.currentTarget.select(); }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { const d = draft; setDraft(null); if (d != null && d.trim() !== base.trim()) onCommit(d); }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); } }}
      className={cn(
        'w-full min-w-0 bg-gray-50 hover:bg-gray-100 focus:bg-white rounded-md px-2 h-7 text-[12px] font-semibold text-gray-900 outline-none focus:ring-1 focus:ring-gray-300 placeholder:text-gray-300 placeholder:font-normal disabled:opacity-60',
        numeric && 'text-right',
        className,
      )}
    />
  );
}

function ContainerBadge({ value }: { value: string }) {
  const r = checkContainerNo(value);
  if (r.status === 'valid') return <span title="ISO 6346 kontrol hanesi doğru"><HugeiconsIcon icon={Tick02Icon} size={12} className="text-green-600" /></span>;
  if (r.status === 'invalid') return <span title={`Kontrol hanesi tutmuyor — olması gereken: ${r.expected}`}><HugeiconsIcon icon={Alert02Icon} size={12} className="text-amber-500" /></span>;
  if (r.status === 'format') return <span title="Konteyner no biçimi ISO 6346'ya uymuyor (4 harf + 7 rakam)"><HugeiconsIcon icon={Alert02Icon} size={12} className="text-amber-500" /></span>;
  return null;
}

/** Brüt girilmemişse net + dara */
const grossOf = (r: Pick<TransportPlate, 'gross_weight_kg' | 'net_weight_kg' | 'tare_kg'>) =>
  Number(r.gross_weight_kg) || ((Number(r.net_weight_kg) || 0) + (Number(r.tare_kg) || 0));

export function ContainerListCard({ file, writable }: { file: TradeFile; writable: boolean }) {
  const qc = useQueryClient();
  const { data: plan } = useTransportPlan(file.id);
  const upsertPlan = useUpsertPlan(file.id);
  const updatePlate = useUpdatePlate(file.id);
  const deletePlate = useDeletePlate(file.id);
  const updateInfo = useUpdateOrderInfo();

  const empty = { container: '', seal: '', type: DEFAULT_TYPE, truck: '', packages: '', net: '', tare: '' };
  const [draft, setDraft] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { data: settings } = useSettings();
  const { data: banks } = useBankAccounts();

  // Esenkim ihracat belgeleri (export_meta taşıyan) — taslaklar karttan yenilenebilir
  const exportDocs = [
    ...(file.invoices ?? []).filter(i => i.invoice_type === 'commercial'),
    ...(file.packing_lists ?? []),
  ];
  const draftDocs = exportDocs.filter(d => d.doc_status !== 'approved');
  const draftInv = (file.invoices ?? []).find(i => i.invoice_type === 'commercial' && i.doc_status !== 'approved');
  const draftPl = (file.packing_lists ?? []).find(p => p.doc_status !== 'approved');
  const docDate = draftInv?.invoice_date ?? draftPl?.pl_date ?? null;
  const [savingDate, setSavingDate] = useState(false);

  async function changeDocDate(date: string) {
    if (!date || date === docDate) return;
    setSavingDate(true);
    try {
      const done = await setExportDocsDate(file, date);
      await qc.invalidateQueries({ queryKey: tradeFileKeys.all });
      toast.success(`Belge tarihi ${fDate(date)}: ${done.join(' · ')}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingDate(false);
    }
  }

  async function refreshDocs() {
    setRefreshing(true);
    try {
      const r = await refreshExportDocs({ file, settings, banks: banks ?? [], plates: plan?.transport_plates ?? [], rates: undefined });
      await Promise.all([
        qc.invalidateQueries({ queryKey: tradeFileKeys.all }),
        qc.invalidateQueries({ queryKey: ['invoices'] }),
        qc.invalidateQueries({ queryKey: ['packing-lists'] }),
      ]);
      if (r.updated.length) toast.success(`Güncellendi: ${r.updated.join(' · ')}`);
      r.problems.forEach(p => toast.error(p, { duration: 10000 }));
      if (!r.updated.length && !r.problems.length) toast.info(r.skipped.join(' · ') || 'Güncellenecek taslak yok');
    } finally {
      setRefreshing(false);
    }
  }
  const firstInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  /** Görünür olan (masaüstü tablo / mobil form) yeni konteyner alanı */
  const newInputEl = () => (firstInputRef.current?.offsetParent ? firstInputRef.current : mobileInputRef.current);

  const rows: TransportPlate[] = (plan?.transport_plates ?? [])
    .filter(p => p.plate_status !== 'cancelled')
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  const tot = rows.reduce((t, r) => ({
    packages: t.packages + (Number(r.reels) || 0),
    net: t.net + (Number(r.net_weight_kg) || 0),
    tare: t.tare + (Number(r.tare_kg) || 0),
    gross: t.gross + grossOf(r),
  }), { packages: 0, net: 0, tare: 0, gross: 0 });

  const equipmentSuggestion = summarizeEquipment(rows.map(r => r.container_type));

  // Taslak PL / CI konteyner listesinin gerisinde mi? (kap, brüt, net miktar)
  const stale = rows.length > 0 && (
    (draftPl && (Math.round(Number(draftPl.total_reels) || 0) !== tot.packages || Math.abs((Number(draftPl.total_gross_kg) || 0) - tot.gross) > 1)) ||
    (draftInv && Math.abs((Number(draftInv.quantity_admt) || 0) - tot.net / 1000) > 0.0005)
  );

  function removeRow(r: TransportPlate) {
    deletePlate.mutate(r.id, {
      onSuccess: () => toast(`${r.plate_no} silindi`, {
        duration: 8000,
        action: { label: 'Geri al', onClick: () => restoreRow(r) },
      }),
    });
  }
  async function restoreRow(r: TransportPlate) {
    if (!plan) return;
    try {
      await transportService.addPlates(plan.id, [{
        plate_no: r.plate_no, seal_no: r.seal_no ?? null, container_type: r.container_type ?? null, truck_plate: r.truck_plate ?? null,
        reels: Number(r.reels) || 0, net_weight_kg: r.net_weight_kg ?? null, tare_kg: r.tare_kg ?? null,
        gross_weight_kg: Number(r.gross_weight_kg) || undefined, admt: Number(r.admt) || 0,
      }], r.sort_order ?? 0);
      await qc.invalidateQueries({ queryKey: ['transport_plan', file.id] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  /** Net değişince ambalaj listesi uyumu için admt (= net MT) ve brüt de güncellenir */
  function patch(r: TransportPlate, values: Partial<TransportPlate>) {
    const next = { ...r, ...values };
    const extra: Partial<TransportPlate> = {};
    if ('net_weight_kg' in values) extra.admt = Math.round(((Number(next.net_weight_kg) || 0) / 1000) * 1000) / 1000;
    if ('net_weight_kg' in values || 'tare_kg' in values) {
      const auto = (Number(next.net_weight_kg) || 0) + (Number(next.tare_kg) || 0);
      const prevAuto = (Number(r.net_weight_kg) || 0) + (Number(r.tare_kg) || 0);
      // Brüt elle farklı girilmediyse net+dara'yı izler
      if (!Number(r.gross_weight_kg) || Number(r.gross_weight_kg) === prevAuto) extra.gross_weight_kg = auto;
    }
    updatePlate.mutate({ id: r.id, values: { ...values, ...extra } });
  }

  async function addRow() {
    const container = normalizeContainerNo(draft.container);
    if (!container) return;
    if (rows.some(r => normalizeContainerNo(r.plate_no) === container)) { toast.info('Bu konteyner zaten listede'); return; }
    const chk = checkContainerNo(container);
    if (chk.status === 'invalid') toast.warning(`${formatContainerNo(container)}: kontrol hanesi tutmuyor (olması gereken ${chk.expected}). Yine de eklendi.`);
    setSaving(true);
    try {
      const target = plan ?? await upsertPlan.mutateAsync({});
      const start = Math.max(-1, ...(target.transport_plates ?? []).map(p => p.sort_order ?? 0)) + 1;
      const net = num(draft.net) ?? 0;
      const tare = num(draft.tare) ?? 0;
      await transportService.addPlates(target.id, [{
        plate_no: formatContainerNo(container),
        seal_no: draft.seal.trim() || null,
        container_type: draft.type || null,
        truck_plate: draft.truck.trim().toUpperCase() || null,
        reels: Math.round(num(draft.packages) ?? 0),
        net_weight_kg: net || null,
        tare_kg: tare || null,
        gross_weight_kg: net + tare,
        admt: Math.round((net / 1000) * 1000) / 1000,
      }], start);
      await qc.invalidateQueries({ queryKey: ['transport_plan', file.id] });
      // Tip ve kap sayısı çoğu zaman tüm konteynerlerde aynı: sonraki satıra taşınır
      setDraft({ ...empty, type: draft.type, packages: draft.packages });
      newInputEl()?.focus();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const th = 'text-[9px] font-bold uppercase tracking-wider text-gray-400 px-1.5 py-1.5';
  const newInput = 'w-full min-w-0 bg-white rounded-md px-2 h-7 text-[12px] font-semibold text-gray-900 outline-none ring-1 ring-gray-200 focus:ring-gray-400 placeholder:text-gray-300 placeholder:font-normal';

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={ContainerIcon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Konteyner & Sevkiyat</span>
          {rows.length > 0 && <span className="text-[11px] text-gray-300">· {rows.length} konteyner</span>}
        </div>
        {writable && (
          <div className="flex items-center gap-1.5">
          {draftDocs.length > 0 && (
            <button
              type="button"
              disabled={refreshing}
              onClick={refreshDocs}
              title="Taslak Commercial Invoice / Packing List'i bu karttaki güncel bilgilerle yeniler (onaylı belgelere dokunmaz)"
              className={cn(
                'h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5',
                stale ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100' : 'bg-gray-100 hover:bg-gray-200 text-gray-700',
              )}
            >
              {stale && !refreshing && <HugeiconsIcon icon={Alert02Icon} size={13} />}
              {refreshing ? 'Güncelleniyor…' : stale ? 'Belgeler eski — Güncelle' : 'Belgeleri Güncelle'}
            </button>
          )}
          <button
            type="button"
            onClick={() => { const el = newInputEl(); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.focus(); }}
            className="h-8 px-3.5 rounded-lg text-white text-[12px] font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity"
            style={{ background: PRIMARY_ACTION }}
          >
            <HugeiconsIcon icon={Add01Icon} size={13} /> Konteyner Ekle
          </button>
          </div>
        )}
      </div>

      {/* Sevkiyat bilgileri — fatura / ambalaj listesine otomatik gelir */}
      <div className="px-6 py-2 grid grid-cols-1 md:grid-cols-2 md:gap-x-8">
        <OrderInfoRow file={file} field="carrier_name" writable={writable} />
        <OrderInfoRow file={file} field="booking_no" writable={writable} />
        <OrderInfoRow file={file} field="voyage_no" writable={writable} />
        <OrderInfoRow file={file} field="etd" writable={writable} />
        <OrderInfoRow file={file} field="shipped_on_board_date" writable={writable} />
        <OrderInfoRow file={file} field="transshipment" writable={writable} />
        <OrderInfoRow file={file} field="final_delivery" writable={writable} />
        <div className="relative">
          <OrderInfoRow file={file} field="equipment" writable={writable} />
          {writable && equipmentSuggestion && equipmentSuggestion !== (file.equipment ?? '') && (
            <button
              type="button"
              disabled={updateInfo.isPending}
              onClick={() => updateInfo.mutate({ id: file.id, patch: { equipment: equipmentSuggestion } })}
              className="absolute right-0 -bottom-0.5 translate-y-full text-[10px] font-semibold text-gray-400 hover:text-gray-700 px-1"
              title="Konteyner listesinden hesaplandı"
            >
              Öneri: {equipmentSuggestion} — uygula
            </button>
          )}
        </div>
      </div>

      {/* Belge bilgileri — Commercial Invoice / Packing List'e otomatik gelir */}
      <div className="px-6 pt-1">
        <div className="text-[10px] font-bold uppercase tracking-widest text-gray-400 pt-2">Belge Bilgileri</div>
      </div>
      <div className="px-6 pb-1 grid grid-cols-1 md:grid-cols-2 md:gap-x-8">
        <OrderInfoRow file={file} field="goods_description" writable={writable} />
        <OrderInfoRow file={file} field="packing_description" writable={writable} />
        <OrderInfoRow file={file} field="country_of_origin" writable={writable} />
        <OrderInfoRow file={file} field="insurance_terms" writable={writable} />
        <OrderInfoRow file={file} field="partial_shipment" writable={writable} />
        <OrderInfoRow file={file} field="place_of_payment" writable={writable} />
        <OrderInfoRow file={file} field="buyer_commercial_id" writable={writable} />
        {exportDocs.length > 0 && (
          <div className="flex items-center justify-between gap-3 py-2 border-b border-dashed border-[#ECECEC] min-h-[40px]">
            <span className="text-[12px] text-gray-500 shrink-0" title="Commercial Invoice ve Packing List aynı tarihi taşır">Belge Tarihi (CI + PL)</span>
            {writable && draftDocs.length > 0 ? (
              <input
                type="date"
                value={docDate ?? ''}
                disabled={savingDate}
                onChange={e => changeDocDate(e.target.value)}
                aria-label="Belge tarihi"
                className="text-right text-[13px] font-bold text-gray-900 rounded-md px-1.5 py-0.5 -mr-1.5 bg-transparent outline-none cursor-pointer hover:bg-gray-100 disabled:opacity-50"
              />
            ) : (
              <span className="text-[13px] font-bold text-gray-900">
                {docDate ? fDate(docDate) : fDate((file.invoices ?? []).find(i => i.invoice_type === 'commercial')?.invoice_date ?? '')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Konteyner tablosu (masaüstü) */}
      <div className="px-6 pt-3 pb-4">
        <div className="hidden md:block overflow-x-auto rounded-lg border border-[#F0EEEA]">
          <table className="w-full min-w-[820px] text-[12px]">
            <thead>
              <tr className="bg-gray-50/70">
                <th className={cn(th, 'w-7 text-left')}>#</th>
                <th className={cn(th, 'text-left w-[150px]')}>Konteyner No</th>
                <th className={cn(th, 'text-left w-[96px]')}>Mühür</th>
                <th className={cn(th, 'text-left w-[88px]')}>Tip</th>
                <th className={cn(th, 'text-left w-[120px]')}>Çekici Plaka</th>
                <th className={cn(th, 'text-right w-[64px]')}>Kap</th>
                <th className={cn(th, 'text-right w-[92px]')}>Net (KG)</th>
                <th className={cn(th, 'text-right w-[76px]')}>Dara (KG)</th>
                <th className={cn(th, 'text-right w-[92px]')}>Brüt (KG)</th>
                <th className="w-7" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="border-t border-[#F4F2EE]">
                  <td className="px-1.5 text-[11px] text-gray-400">{i + 1}</td>
                  <td className="px-1 py-1">
                    <div className="flex items-center gap-1">
                      {writable
                        ? <Cell value={r.plate_no} onCommit={v => { const n = normalizeContainerNo(v); if (n) patch(r, { plate_no: formatContainerNo(n) }); }} className="font-mono" />
                        : <span className="font-mono font-semibold text-gray-900 px-1">{r.plate_no}</span>}
                      <ContainerBadge value={r.plate_no} />
                    </div>
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell value={r.seal_no} onCommit={v => patch(r, { seal_no: v.trim() || null })} />
                      : <span className="px-1">{r.seal_no || '—'}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? (
                      <select
                        value={r.container_type ?? ''}
                        onChange={e => patch(r, { container_type: e.target.value || null })}
                        className="w-full bg-gray-50 hover:bg-gray-100 rounded-md px-1.5 h-7 text-[12px] font-semibold text-gray-900 outline-none"
                      >
                        <option value="">—</option>
                        {CONTAINER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    ) : <span className="px-1">{r.container_type || '—'}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell value={r.truck_plate} placeholder="33 NK 799" onCommit={v => patch(r, { truck_plate: v.trim().toUpperCase() || null })} />
                      : <span className="px-1">{r.truck_plate || '—'}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell numeric value={r.reels} onCommit={v => patch(r, { reels: Math.round(num(v) ?? 0) })} />
                      : <span className="block text-right px-1">{fN(r.reels ?? 0, 0)}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell numeric value={r.net_weight_kg} onCommit={v => patch(r, { net_weight_kg: num(v) })} />
                      : <span className="block text-right px-1">{fN(r.net_weight_kg ?? 0, 0)}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell numeric value={r.tare_kg} onCommit={v => patch(r, { tare_kg: num(v) })} />
                      : <span className="block text-right px-1">{fN(r.tare_kg ?? 0, 0)}</span>}
                  </td>
                  <td className="px-1 py-1">
                    {writable ? <Cell numeric value={grossOf(r)} onCommit={v => patch(r, { gross_weight_kg: num(v) ?? 0 })} />
                      : <span className="block text-right px-1">{fN(grossOf(r), 0)}</span>}
                  </td>
                  <td className="px-1 text-center">
                    {writable && (
                      <button type="button" onClick={() => removeRow(r)} aria-label={`${r.plate_no} satırını sil`} className="text-gray-300 hover:text-red-500 transition-colors" title="Satırı sil (geri alınabilir)">
                        <HugeiconsIcon icon={Cancel01Icon} size={12} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}

              {writable && (
                <tr className="border-t border-dashed border-[#E8E6E0] bg-gray-50/40">
                  <td className="px-1.5 text-gray-300"><HugeiconsIcon icon={Add01Icon} size={11} /></td>
                  <td className="px-1 py-1">
                    <input ref={firstInputRef} value={draft.container} disabled={saving} placeholder="TEMU880566-6"
                      onChange={e => setDraft(d => ({ ...d, container: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') addRow(); }}
                      className={cn(newInput, 'font-mono')} />
                  </td>
                  <td className="px-1 py-1">
                    <input value={draft.seal} disabled={saving} placeholder="807225"
                      onChange={e => setDraft(d => ({ ...d, seal: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') addRow(); }} className={newInput} />
                  </td>
                  <td className="px-1 py-1">
                    <select value={draft.type} disabled={saving} onChange={e => setDraft(d => ({ ...d, type: e.target.value }))}
                      className="w-full bg-white rounded-md px-1.5 h-7 text-[12px] font-semibold text-gray-900 outline-none ring-1 ring-gray-200">
                      {CONTAINER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <input value={draft.truck} disabled={saving} placeholder="33 NK 799"
                      onChange={e => setDraft(d => ({ ...d, truck: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') addRow(); }} className={newInput} />
                  </td>
                  {(['packages', 'net', 'tare'] as const).map(k => (
                    <td key={k} className="px-1 py-1">
                      <input value={draft[k]} disabled={saving} inputMode="decimal" placeholder="0"
                        onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') addRow(); }}
                        className={cn(newInput, 'text-right')} />
                    </td>
                  ))}
                  <td className="px-1 py-1 text-right text-[11px] text-gray-400">
                    {fN((num(draft.net) ?? 0) + (num(draft.tare) ?? 0), 0)}
                  </td>
                  <td className="px-1 text-center">
                    <button type="button" onClick={addRow} disabled={saving || !draft.container.trim()}
                      className="h-7 w-7 rounded-md text-white flex items-center justify-center disabled:opacity-30"
                      style={{ background: PRIMARY_ACTION }} title="Konteyneri ekle (Enter)">
                      <HugeiconsIcon icon={Add01Icon} size={13} />
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="border-t border-[#E8E6E0] bg-gray-50/70 font-bold text-gray-900">
                  <td />
                  <td colSpan={4} className="px-2 py-1.5 text-[11px] text-gray-500">TOPLAM · {equipmentSuggestion || `${rows.length} konteyner`}</td>
                  <td className="px-2 py-1.5 text-right">{fN(tot.packages, 0)}</td>
                  <td className="px-2 py-1.5 text-right">{fN(tot.net, 0)}</td>
                  <td className="px-2 py-1.5 text-right">{fN(tot.tare, 0)}</td>
                  <td className="px-2 py-1.5 text-right">{fN(tot.gross, 0)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {/* Konteyner kartları (mobil) — yatay kaydırma yok, dokunmaya uygun alanlar */}
        <div className="md:hidden space-y-2.5">
          {rows.map((r, i) => {
            const f = (label: string, node: React.ReactNode) => (
              <label className="block space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">{label}</span>
                {node}
              </label>
            );
            const mc = 'h-10 text-[14px]';
            return (
              <div key={r.id} className="rounded-xl border border-[#F0EEEA] p-3">
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-[11px] text-gray-400 w-4">{i + 1}</span>
                  <div className="flex-1 min-w-0 flex items-center gap-1.5">
                    {writable
                      ? <Cell value={r.plate_no} onCommit={v => { const n = normalizeContainerNo(v); if (n) patch(r, { plate_no: formatContainerNo(n) }); }} className={cn('font-mono', mc)} />
                      : <span className="font-mono font-bold text-[14px] text-gray-900">{r.plate_no}</span>}
                    <ContainerBadge value={r.plate_no} />
                  </div>
                  {writable && (
                    <button type="button" onClick={() => removeRow(r)} aria-label={`${r.plate_no} satırını sil`}
                      className="w-10 h-10 rounded-lg flex items-center justify-center text-gray-300 active:bg-red-50 active:text-red-500">
                      <HugeiconsIcon icon={Cancel01Icon} size={16} />
                    </button>
                  )}
                </div>
                {writable ? (
                  <div className="grid grid-cols-2 gap-2">
                    {f('Mühür', <Cell value={r.seal_no} className={mc} onCommit={v => patch(r, { seal_no: v.trim() || null })} />)}
                    {f('Tip', (
                      <select value={r.container_type ?? ''} onChange={e => patch(r, { container_type: e.target.value || null })}
                        className="w-full bg-gray-50 rounded-md px-2 h-10 text-[14px] font-semibold text-gray-900 outline-none">
                        <option value="">—</option>
                        {CONTAINER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    ))}
                    {f('Çekici plaka', <Cell value={r.truck_plate} className={mc} placeholder="33 NK 799" onCommit={v => patch(r, { truck_plate: v.trim().toUpperCase() || null })} />)}
                    {f('Kap', <Cell numeric value={r.reels} className={mc} onCommit={v => patch(r, { reels: Math.round(num(v) ?? 0) })} />)}
                    {f('Net kg', <Cell numeric value={r.net_weight_kg} className={mc} onCommit={v => patch(r, { net_weight_kg: num(v) })} />)}
                    {f('Dara kg', <Cell numeric value={r.tare_kg} className={mc} onCommit={v => patch(r, { tare_kg: num(v) })} />)}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-gray-600">
                    <span>Mühür: <b className="text-gray-900">{r.seal_no || '—'}</b></span>
                    <span>Tip: <b className="text-gray-900">{r.container_type || '—'}</b></span>
                    <span>Plaka: <b className="text-gray-900">{r.truck_plate || '—'}</b></span>
                    <span>Kap: <b className="text-gray-900">{fN(r.reels ?? 0, 0)}</b></span>
                    <span>Net: <b className="text-gray-900">{fN(r.net_weight_kg ?? 0, 0)} kg</b></span>
                    <span>Dara: <b className="text-gray-900">{fN(r.tare_kg ?? 0, 0)} kg</b></span>
                  </div>
                )}
                <div className="mt-2 text-right text-[12px] text-gray-500">Brüt <b className="text-gray-900">{fN(grossOf(r), 0)} kg</b></div>
              </div>
            );
          })}

          {writable && (
            <div className="rounded-xl border border-dashed border-[#E8E6E0] bg-gray-50/40 p-3 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Yeni konteyner</div>
              <input ref={mobileInputRef} value={draft.container} disabled={saving} placeholder="Konteyner no — TEMU880566-6"
                onChange={e => setDraft(d => ({ ...d, container: e.target.value }))}
                className={cn(newInput, 'h-10 text-[14px] font-mono')} />
              <div className="grid grid-cols-2 gap-2">
                <input value={draft.seal} disabled={saving} placeholder="Mühür" onChange={e => setDraft(d => ({ ...d, seal: e.target.value }))} className={cn(newInput, 'h-10 text-[14px]')} />
                <select value={draft.type} disabled={saving} onChange={e => setDraft(d => ({ ...d, type: e.target.value }))}
                  className="w-full bg-white rounded-md px-2 h-10 text-[14px] font-semibold text-gray-900 outline-none ring-1 ring-gray-200">
                  {CONTAINER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <input value={draft.truck} disabled={saving} placeholder="Çekici plaka" onChange={e => setDraft(d => ({ ...d, truck: e.target.value }))} className={cn(newInput, 'h-10 text-[14px]')} />
                <input value={draft.packages} disabled={saving} inputMode="decimal" placeholder="Kap" onChange={e => setDraft(d => ({ ...d, packages: e.target.value }))} className={cn(newInput, 'h-10 text-[14px] text-right')} />
                <input value={draft.net} disabled={saving} inputMode="decimal" placeholder="Net kg" onChange={e => setDraft(d => ({ ...d, net: e.target.value }))} className={cn(newInput, 'h-10 text-[14px] text-right')} />
                <input value={draft.tare} disabled={saving} inputMode="decimal" placeholder="Dara kg" onChange={e => setDraft(d => ({ ...d, tare: e.target.value }))} className={cn(newInput, 'h-10 text-[14px] text-right')} />
              </div>
              <button type="button" onClick={addRow} disabled={saving || !draft.container.trim()}
                className="w-full h-10 rounded-lg text-white text-[13px] font-semibold disabled:opacity-40 flex items-center justify-center gap-1.5"
                style={{ background: PRIMARY_ACTION }}>
                <HugeiconsIcon icon={Add01Icon} size={14} /> Konteyneri ekle
              </button>
            </div>
          )}

          {rows.length > 0 && (
            <div className="rounded-xl bg-gray-50 px-3 py-2 text-[12px] text-gray-600 flex flex-wrap gap-x-4 gap-y-1">
              <span className="font-bold text-gray-900">{equipmentSuggestion || `${rows.length} konteyner`}</span>
              <span>Kap <b className="text-gray-900">{fN(tot.packages, 0)}</b></span>
              <span>Net <b className="text-gray-900">{fN(tot.net, 0)}</b></span>
              <span>Brüt <b className="text-gray-900">{fN(tot.gross, 0)}</b></span>
            </div>
          )}
        </div>
        {rows.length === 0 && !writable && <p className="text-[12px] text-gray-400 pt-2">Konteyner girilmemiş.</p>}
      </div>
    </div>
  );
}
